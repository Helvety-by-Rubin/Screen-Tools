mod chord;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows_hook;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

use crate::error::AppResult;
use crate::notice::SessionNotice;
use crate::settings::{AppSettings, SettingsStore};
use chord::ChordBinding;
use chord::ChordMatcher;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HotkeySessionKind {
    Screenshot,
    ScreenVideo,
    LiveDraw,
    LiveCursor,
}

pub struct HotkeyService {
    inner: Arc<Mutex<HotkeyRuntime>>,
    #[cfg(windows)]
    _hook: windows_hook::WindowsHook,
}

struct HotkeyRuntime {
    hotkeys: Vec<SessionHotkey>,
    escape_stops_live_cursor: bool,
    listening: bool,
    listen_buffer: Vec<u32>,
    listen_modifiers: u32,
}

struct SessionHotkey {
    kind: HotkeySessionKind,
    binding: ChordBinding,
    matcher: ChordMatcher,
}

impl HotkeyRuntime {
    fn from_settings(settings: &AppSettings) -> Self {
        let mut runtime = Self {
            hotkeys: Vec::new(),
            escape_stops_live_cursor: false,
            listening: false,
            listen_buffer: Vec::new(),
            listen_modifiers: 0,
        };
        runtime.reload(settings);
        runtime
    }

    fn reload(&mut self, settings: &AppSettings) {
        self.escape_stops_live_cursor = settings.live_cursor_escape_enabled;
        self.hotkeys = [
            (
                HotkeySessionKind::Screenshot,
                settings.capture_hotkey_enabled,
                &settings.screenshot_hotkey,
            ),
            (
                HotkeySessionKind::ScreenVideo,
                settings.screen_video_enabled,
                &settings.screen_video_hotkey,
            ),
            (
                HotkeySessionKind::LiveDraw,
                settings.live_draw_enabled,
                &settings.live_draw_hotkey,
            ),
            (
                HotkeySessionKind::LiveCursor,
                settings.live_cursor_enabled,
                &settings.live_cursor_hotkey,
            ),
        ]
        .into_iter()
        .filter(|(_, enabled, _)| settings.global_hotkey_listeners_enabled && *enabled)
        .map(|(kind, _, hotkey)| SessionHotkey {
            kind,
            binding: to_binding(hotkey),
            matcher: ChordMatcher::default(),
        })
        .collect();
    }
}

fn to_binding(hotkey: &crate::settings::HotkeySettings) -> ChordBinding {
    ChordBinding {
        modifiers: hotkey.modifiers,
        sequence: hotkey.sequence.clone(),
        display: hotkey.display.clone(),
    }
}

impl HotkeyService {
    pub fn start(app: &AppHandle) -> AppResult<Self> {
        let settings = app.state::<SettingsStore>().get();
        let inner = Arc::new(Mutex::new(HotkeyRuntime::from_settings(&settings)));
        #[cfg(windows)]
        let hook = windows_hook::WindowsHook::install(app.clone(), Arc::clone(&inner))?;
        Ok(Self {
            inner,
            #[cfg(windows)]
            _hook: hook,
        })
    }

    pub fn reload(&self, settings: &AppSettings) {
        self.inner.lock().reload(settings);
    }

    pub fn begin_listen(&self) {
        let mut runtime = self.inner.lock();
        runtime.listening = true;
        runtime.listen_buffer.clear();
        runtime.listen_modifiers = 0;
        for hotkey in &mut runtime.hotkeys {
            hotkey.matcher.reset();
        }
    }

    pub fn cancel_listen(&self) {
        let mut runtime = self.inner.lock();
        runtime.listening = false;
        runtime.listen_buffer.clear();
    }
}

/// Starts a session, stops a recording, or turns Live Cursor on or off, and shows a failure in the main window.
/// Returns whether it worked.
pub fn emit_session(app: &AppHandle, kind: HotkeySessionKind) -> bool {
    let (name, result) = match kind {
        HotkeySessionKind::Screenshot => (
            "the screenshot",
            crate::capture::start_selection_session(app, kind),
        ),
        HotkeySessionKind::ScreenVideo => ("Screen Video", crate::screen_video::toggle(app)),
        HotkeySessionKind::LiveDraw => (
            "Live Draw",
            crate::livedraw::start_live_draw_session(app.clone()),
        ),
        HotkeySessionKind::LiveCursor => ("Live Cursor", crate::live_cursor::toggle(app)),
    };
    if let Err(error) = &result {
        log::error!("{kind:?} session failed: {error}");
        SessionNotice::Error(format!("Could not start {name}: {error}")).show(app);
    }
    result.is_ok()
}
