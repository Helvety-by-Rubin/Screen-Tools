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
    LiveDraw,
}

pub struct HotkeyService {
    inner: Arc<Mutex<HotkeyRuntime>>,
    #[cfg(windows)]
    _hook: windows_hook::WindowsHook,
}

struct HotkeyRuntime {
    capture: Option<ChordBinding>,
    live_draw: Option<ChordBinding>,
    capture_matcher: ChordMatcher,
    live_draw_matcher: ChordMatcher,
    listen_kind: Option<HotkeySessionKind>,
    listen_buffer: Vec<u32>,
    listen_modifiers: u32,
}

impl HotkeyRuntime {
    fn from_settings(settings: &AppSettings) -> Self {
        let mut runtime = Self {
            capture: None,
            live_draw: None,
            capture_matcher: ChordMatcher::default(),
            live_draw_matcher: ChordMatcher::default(),
            listen_kind: None,
            listen_buffer: Vec::new(),
            listen_modifiers: 0,
        };
        runtime.reload(settings);
        runtime
    }

    fn reload(&mut self, settings: &AppSettings) {
        self.capture_matcher.reset();
        self.live_draw_matcher.reset();
        if !settings.global_hotkey_listeners_enabled {
            self.capture = None;
            self.live_draw = None;
            return;
        }
        self.capture = if settings.capture_hotkey_enabled {
            Some(to_binding(&settings.screenshot_hotkey))
        } else {
            None
        };
        self.live_draw = if settings.live_draw_enabled {
            Some(to_binding(&settings.live_draw_hotkey))
        } else {
            None
        };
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

    pub fn begin_listen(&self, kind: HotkeySessionKind) {
        let mut runtime = self.inner.lock();
        runtime.listen_kind = Some(kind);
        runtime.listen_buffer.clear();
        runtime.listen_modifiers = 0;
        runtime.capture_matcher.reset();
        runtime.live_draw_matcher.reset();
    }

    pub fn cancel_listen(&self) {
        let mut runtime = self.inner.lock();
        runtime.listen_kind = None;
        runtime.listen_buffer.clear();
    }
}

/// Starts a session and shows a failure in the main window. Returns whether it started.
pub fn emit_session(app: &AppHandle, kind: HotkeySessionKind) -> bool {
    let (name, result) = match kind {
        HotkeySessionKind::Screenshot => (
            "the screenshot",
            crate::capture::start_screenshot_session(app.clone()),
        ),
        HotkeySessionKind::LiveDraw => (
            "Live Draw",
            crate::livedraw::start_live_draw_session(app.clone()),
        ),
    };
    if let Err(error) = &result {
        log::error!("{kind:?} session failed: {error}");
        SessionNotice::Error(format!("Could not start {name}: {error}")).show(app);
    }
    result.is_ok()
}
