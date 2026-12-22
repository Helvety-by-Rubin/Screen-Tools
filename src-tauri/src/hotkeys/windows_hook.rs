#![cfg(windows)]

use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Instant;

use parking_lot::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::{HMODULE, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetMessageW, HHOOK, KBDLLHOOKSTRUCT, MSG, PostThreadMessageW,
    SetTimer, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_KEYDOWN,
    WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN, WM_SYSKEYUP, WM_TIMER,
};

use super::chord::{VK_ESCAPE, is_modifier_key, modifiers_from_key_states};
use super::{HotkeyRuntime, HotkeySessionKind, emit_session};
use crate::error::{AppError, AppResult};
use crate::overlay::ActiveOverlay;

/// Windows silently removes a low-level hook that answers too slowly, for example under heavy
/// CPU load, and offers no way to detect it. Reinstalling on a timer bounds the outage.
const HOOK_REFRESH_INTERVAL_MS: u32 = 10_000;

struct HookShared {
    app: AppHandle,
    runtime: Arc<Mutex<HotkeyRuntime>>,
}

unsafe impl Send for HookShared {}
unsafe impl Sync for HookShared {}

static SHARED: Mutex<Option<Arc<HookShared>>> = Mutex::new(None);

pub struct WindowsHook {
    thread_id: u32,
    thread: Option<JoinHandle<()>>,
}

impl WindowsHook {
    pub fn install(app: AppHandle, runtime: Arc<Mutex<HotkeyRuntime>>) -> AppResult<Self> {
        let shared = Arc::new(HookShared { app, runtime });
        *SHARED.lock() = Some(Arc::clone(&shared));

        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<u32, String>>();
        let thread = thread::Builder::new()
            .name("helvety-hotkeys".into())
            .spawn(move || unsafe { hook_thread(ready_tx) })
            .map_err(|error| AppError::msg(format!("Hotkey thread failed: {error}")))?;

        let thread_id = ready_rx
            .recv()
            .map_err(|_| AppError::msg("Hotkey thread did not start."))?
            .map_err(AppError::msg)?;

        Ok(Self {
            thread_id,
            thread: Some(thread),
        })
    }
}

impl Drop for WindowsHook {
    fn drop(&mut self) {
        unsafe {
            let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        *SHARED.lock() = None;
    }
}

unsafe fn hook_thread(ready_tx: std::sync::mpsc::Sender<Result<u32, String>>) {
    let thread_id = unsafe { GetCurrentThreadId() };
    let module = match unsafe { GetModuleHandleW(None) } {
        Ok(handle) => handle,
        Err(error) => {
            let _ = ready_tx.send(Err(format!("GetModuleHandleW failed: {error}")));
            return;
        }
    };
    let mut hook = match unsafe { install_hook(module) } {
        Ok(hook) => hook,
        Err(error) => {
            let _ = ready_tx.send(Err(format!("SetWindowsHookExW failed: {error}")));
            return;
        }
    };
    let _ = ready_tx.send(Ok(thread_id));

    if unsafe { SetTimer(None, 0, HOOK_REFRESH_INTERVAL_MS, None) } == 0 {
        log::warn!("Hotkey recovery timer could not be started.");
    }

    let mut refresh_failed = false;
    let mut message = MSG::default();
    while unsafe { GetMessageW(&mut message, None, 0, 0) }.as_bool() {
        if message.message == WM_TIMER && message.hwnd.is_invalid() {
            // The new hook goes in first, so a failure leaves the current one in place. Hook
            // calls only arrive while this thread waits for messages, so no key is seen twice.
            match unsafe { install_hook(module) } {
                Ok(fresh) => {
                    let _ = unsafe { UnhookWindowsHookEx(hook) };
                    hook = fresh;
                    refresh_failed = false;
                }
                Err(error) => {
                    if !refresh_failed {
                        log::warn!("Hotkey hook could not be refreshed: {error}");
                    }
                    refresh_failed = true;
                }
            }
            continue;
        }
        let _ = unsafe { TranslateMessage(&message) };
        unsafe { DispatchMessageW(&message) };
    }
    let _ = unsafe { UnhookWindowsHookEx(hook) };
}

unsafe fn install_hook(module: HMODULE) -> windows::core::Result<HHOOK> {
    unsafe {
        SetWindowsHookExW(
            WH_KEYBOARD_LL,
            Some(low_level_keyboard_proc),
            Some(module.into()),
            0,
        )
    }
}

unsafe extern "system" fn low_level_keyboard_proc(
    code: i32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if code >= 0 {
        let hook_struct = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let virtual_key = hook_struct.vkCode;
        let message = wparam.0 as u32;
        if let Some(shared) = SHARED.lock().clone() {
            match handle_key(shared, message, virtual_key) {
                KeyAction::Eat => return LRESULT(1),
                KeyAction::Pass => {}
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

enum KeyAction {
    Eat,
    Pass,
}

fn handle_key(shared: Arc<HookShared>, message: u32, virtual_key: u32) -> KeyAction {
    let modifiers = current_modifiers();
    let now = Instant::now();
    let mut triggered = None;
    let mut eat = false;

    {
        let mut runtime = shared.runtime.lock();
        if runtime.listen_kind.is_some() {
            if message == WM_KEYUP || message == WM_SYSKEYUP {
                if virtual_key == VK_ESCAPE {
                    runtime.listen_kind = None;
                    runtime.listen_buffer.clear();
                    let _ = shared.app.emit("hotkey-listen-cancelled", ());
                } else if !is_modifier_key(virtual_key)
                    && runtime.listen_buffer.len() < crate::settings::MAX_HOTKEY_SEQUENCE_LENGTH
                {
                    if runtime.listen_buffer.is_empty() {
                        runtime.listen_modifiers = modifiers;
                    }
                    runtime.listen_buffer.push(virtual_key);
                    let display = display_chord(runtime.listen_modifiers, &runtime.listen_buffer);
                    let payload = crate::settings::HotkeySettings {
                        modifiers: runtime.listen_modifiers,
                        sequence: runtime.listen_buffer.clone(),
                        display,
                    };
                    let _ = shared.app.emit("hotkey-listen-step", payload.clone());
                    if runtime.listen_buffer.len() >= 3 {
                        runtime.listen_kind = None;
                        let _ = shared.app.emit("hotkey-listen-complete", payload);
                    }
                }
            }
            return KeyAction::Pass;
        }

        if message == WM_KEYDOWN || message == WM_SYSKEYDOWN {
            if virtual_key == VK_ESCAPE {
                if let Some(overlay) = shared.app.try_state::<ActiveOverlay>()
                    && overlay.cancel()
                {
                    eat = true;
                }
            } else {
                if let Some(binding) = runtime.capture.clone() {
                    runtime
                        .capture_matcher
                        .on_key_down(virtual_key, modifiers, &binding);
                }
                if let Some(binding) = runtime.live_draw.clone() {
                    runtime
                        .live_draw_matcher
                        .on_key_down(virtual_key, modifiers, &binding);
                }
            }
        } else if message == WM_KEYUP || message == WM_SYSKEYUP {
            let capture_done = runtime.capture.clone().is_some_and(|binding| {
                runtime
                    .capture_matcher
                    .on_key_up(virtual_key, modifiers, &binding, now)
            });
            let live_done = runtime.live_draw.clone().is_some_and(|binding| {
                runtime
                    .live_draw_matcher
                    .on_key_up(virtual_key, modifiers, &binding, now)
            });
            if capture_done {
                if let Some(overlay) = shared.app.try_state::<ActiveOverlay>()
                    && overlay.cancel_if_kind(HotkeySessionKind::Screenshot)
                {
                    return KeyAction::Pass;
                }
                triggered = Some(HotkeySessionKind::Screenshot);
            } else if live_done {
                if let Some(overlay) = shared.app.try_state::<ActiveOverlay>()
                    && overlay.cancel_if_kind(HotkeySessionKind::LiveDraw)
                {
                    return KeyAction::Pass;
                }
                triggered = Some(HotkeySessionKind::LiveDraw);
            }
        }
    }

    if let Some(kind) = triggered {
        let app = shared.app.clone();
        // Window creation dispatches to the main thread and waits on the event loop.
        // Spawning a worker thread avoids deadlocking WebView2 when the main window is open.
        let _ = thread::Builder::new()
            .name("helvety-hotkey-session".into())
            .spawn(move || emit_session(&app, kind));
    }

    if eat { KeyAction::Eat } else { KeyAction::Pass }
}

fn current_modifiers() -> u32 {
    modifiers_from_key_states(
        key_down(VK_CONTROL.0),
        key_down(VK_MENU.0),
        key_down(VK_SHIFT.0),
        key_down(VK_LWIN.0) || key_down(VK_RWIN.0),
    )
}

fn key_down(virtual_key: u16) -> bool {
    unsafe { GetAsyncKeyState(i32::from(virtual_key)) as u16 & 0x8000 != 0 }
}

fn display_chord(modifiers: u32, sequence: &[u32]) -> String {
    let mut parts = Vec::new();
    if modifiers & super::chord::MOD_CONTROL != 0 {
        parts.push("Ctrl".to_string());
    }
    if modifiers & super::chord::MOD_ALT != 0 {
        parts.push("Alt".to_string());
    }
    if modifiers & super::chord::MOD_SHIFT != 0 {
        parts.push("Shift".to_string());
    }
    if modifiers & super::chord::MOD_WIN != 0 {
        parts.push("Win".to_string());
    }
    for key in sequence {
        parts.push(vk_name(*key));
    }
    parts.join("+")
}

fn vk_name(virtual_key: u32) -> String {
    match virtual_key {
        0x08 => "Backspace".into(),
        0x09 => "Tab".into(),
        0x0D => "Enter".into(),
        0x1B => "Esc".into(),
        0x20 => "Space".into(),
        0x25 => "Left".into(),
        0x26 => "Up".into(),
        0x27 => "Right".into(),
        0x28 => "Down".into(),
        other if (0x30..=0x39).contains(&other) || (0x41..=0x5A).contains(&other) => {
            char::from_u32(other)
                .map(|ch| ch.to_string())
                .unwrap_or_else(|| format!("VK{other}"))
        }
        other => format!("VK{other}"),
    }
}
