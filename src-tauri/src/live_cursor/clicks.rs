//! Reports mouse buttons and the wheel in every app.

use std::sync::mpsc::Sender;
use std::thread::JoinHandle;

use parking_lot::Mutex;
use windows::Win32::Foundation::{HMODULE, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, HHOOK, MSG, MSLLHOOKSTRUCT, PostThreadMessageW, SetTimer,
    SetWindowsHookExW, UnhookWindowsHookEx, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP,
    WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEWHEEL, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_TIMER,
};

use super::worker::Message;

/// Windows silently removes a hook that answers too slowly; see `hotkeys/windows_hook.rs`.
const HOOK_REFRESH_INTERVAL_MS: u32 = 10_000;

static LISTENER: Mutex<Option<Sender<Message>>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Left,
    /// The wheel button.
    Middle,
    Right,
}

/// Runs on its own thread: Windows waits for the hook on every mouse move, so drawing must not
/// delay it.
pub struct ClickListener {
    thread_id: u32,
    thread: Option<JoinHandle<()>>,
}

impl ClickListener {
    pub fn start(sender: Sender<Message>) -> Option<Self> {
        *LISTENER.lock() = Some(sender);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let thread = std::thread::Builder::new()
            .name("helvety-live-cursor-clicks".into())
            .spawn(move || unsafe { hook_thread(&ready_tx) });
        let started = thread
            .map_err(|error| error.to_string())
            .and_then(|thread| match ready_rx.recv() {
                Ok(Ok(thread_id)) => Ok(Self {
                    thread_id,
                    thread: Some(thread),
                }),
                Ok(Err(error)) => Err(error.to_string()),
                Err(error) => Err(error.to_string()),
            });
        started
            .inspect_err(|error| log::warn!("Mouse effects are not available: {error}"))
            .ok()
    }
}

impl Drop for ClickListener {
    fn drop(&mut self) {
        unsafe {
            let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        *LISTENER.lock() = None;
    }
}

unsafe fn hook_thread(ready: &Sender<windows::core::Result<u32>>) {
    let installed = unsafe { GetModuleHandleW(None) }
        .and_then(|module| Ok((module, unsafe { install(module) }?)));
    let (module, mut hook) = match installed {
        Ok(installed) => installed,
        Err(error) => {
            let _ = ready.send(Err(error));
            return;
        }
    };
    unsafe { SetTimer(None, 0, HOOK_REFRESH_INTERVAL_MS, None) };
    let mut message = MSG::default();
    let _ = ready.send(Ok(unsafe { GetCurrentThreadId() }));
    while unsafe { GetMessageW(&mut message, None, 0, 0) }.as_bool() {
        if message.message == WM_TIMER
            && let Ok(fresh) = unsafe { install(module) }
        {
            let _ = unsafe { UnhookWindowsHookEx(hook) };
            hook = fresh;
        }
    }
    let _ = unsafe { UnhookWindowsHookEx(hook) };
}

unsafe fn install(module: HMODULE) -> windows::core::Result<HHOOK> {
    unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), Some(module.into()), 0) }
}

unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let event = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        let POINT { x, y } = event.pt;
        let press = |button| Some(Message::Press { button, x, y });
        let message = match wparam.0 as u32 {
            WM_LBUTTONDOWN => press(Button::Left),
            WM_MBUTTONDOWN => press(Button::Middle),
            WM_RBUTTONDOWN => press(Button::Right),
            WM_LBUTTONUP => Some(Message::Release(Button::Left)),
            WM_MBUTTONUP => Some(Message::Release(Button::Middle)),
            WM_RBUTTONUP => Some(Message::Release(Button::Right)),
            // The upper half holds the signed distance; positive is away from the user.
            WM_MOUSEWHEEL => match (event.mouseData >> 16) as i16 {
                0 => None,
                distance => Some(Message::Scroll {
                    up: distance > 0,
                    x,
                    y,
                }),
            },
            _ => None,
        };
        if let Some(message) = message
            && let Some(listener) = LISTENER.lock().as_ref()
        {
            let _ = listener.send(message);
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
