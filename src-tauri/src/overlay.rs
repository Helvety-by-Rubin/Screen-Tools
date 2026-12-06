use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::capture::MonitorOverlay;
use crate::error::AppResult;
use crate::hotkeys::HotkeySessionKind;
use crate::settings::ScreenshotBorderIntensity;
use crate::window_state::{self, WindowKind};

pub struct ActiveOverlay {
    kind: Mutex<Option<HotkeySessionKind>>,
    cancel: Mutex<bool>,
}

impl ActiveOverlay {
    pub fn new() -> Self {
        Self {
            kind: Mutex::new(None),
            cancel: Mutex::new(false),
        }
    }

    pub fn try_begin(&self, kind: HotkeySessionKind) -> bool {
        let mut current = self.kind.lock();
        if current.is_some() {
            return false;
        }
        *self.cancel.lock() = false;
        *current = Some(kind);
        true
    }

    pub fn end(&self) {
        *self.kind.lock() = None;
        *self.cancel.lock() = false;
    }

    pub fn cancel(&self) -> bool {
        if self.kind.lock().is_some() {
            *self.cancel.lock() = true;
            true
        } else {
            false
        }
    }

    pub fn cancel_if_kind(&self, kind: HotkeySessionKind) -> bool {
        if *self.kind.lock() == Some(kind) {
            *self.cancel.lock() = true;
            true
        } else {
            false
        }
    }

    pub fn take_cancel(&self) -> bool {
        let mut flag = self.cancel.lock();
        let value = *flag;
        *flag = false;
        value
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OverlayInitPayload {
    pub monitor: MonitorOverlay,
    pub show_instructions: bool,
    pub intensity: ScreenshotBorderIntensity,
}

pub fn show_capture_overlays(
    app: &AppHandle,
    overlays: &[MonitorOverlay],
    show_instructions: bool,
    intensity: ScreenshotBorderIntensity,
) -> AppResult<()> {
    close_capture_overlays(app);
    for monitor in overlays {
        let scale = if monitor.scale_factor <= 0.0 {
            1.0
        } else {
            monitor.scale_factor
        };
        let logical_width = f64::from(monitor.width) / scale;
        let logical_height = f64::from(monitor.height) / scale;
        let logical_x = f64::from(monitor.x) / scale;
        let logical_y = f64::from(monitor.y) / scale;
        let window =
            WebviewWindowBuilder::new(app, &monitor.label, WebviewUrl::App("overlay.html".into()))
                .title("Screenshot")
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focused(true)
                .visible(true)
                .inner_size(logical_width, logical_height)
                .position(logical_x, logical_y)
                .shadow(false)
                .build()?;
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.show();
        let _ = window.set_focus();
        let payload = OverlayInitPayload {
            monitor: monitor.clone(),
            show_instructions,
            intensity,
        };
        let _ = window.emit("overlay-init", payload);
    }
    Ok(())
}

pub fn close_capture_overlays(app: &AppHandle) {
    let labels: Vec<String> = app
        .webview_windows()
        .into_iter()
        .filter(|(label, _)| label.starts_with("overlay-"))
        .map(|(label, _)| label)
        .collect();
    for label in labels {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.destroy();
        }
    }
}

pub fn show_live_draw_overlay(
    app: &AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> AppResult<()> {
    if let Some(existing) = app.get_webview_window("livedraw") {
        let _ = existing.destroy();
    }
    let window =
        WebviewWindowBuilder::new(app, "livedraw", WebviewUrl::App("livedraw.html".into()))
            .title("Live Draw")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .transparent(true)
            .resizable(false)
            .focused(true)
            .visible(true)
            .inner_size(width, height.max(1.0) - 1.0)
            .position(x, y)
            .shadow(false)
            .build()?;
    let _ = window.set_ignore_cursor_events(false);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

pub fn close_live_draw(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("livedraw") {
        let _ = window.destroy();
    }
}

pub fn open_editor_window(app: &AppHandle, path: &str) -> AppResult<()> {
    let label = editor_label(path);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.set_focus();
        return Ok(());
    }
    let encoded = urlencoding_lite(path);
    let mut builder = WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("editor.html?path={encoded}").into()),
    )
    .title("Editor — Helvety Screen Tools")
    .min_inner_size(960.0, 620.0)
    .visible(false);
    if let Some(geometry) = window_state::geometry_for(app, WindowKind::Editor) {
        builder = builder
            .inner_size(geometry.width, geometry.height)
            .position(geometry.x, geometry.y);
    }
    let window = builder.build()?;
    let _ = window.show();
    let _ = window.set_focus();
    window_state::watch(&window, WindowKind::Editor);
    Ok(())
}

fn editor_label(path: &str) -> String {
    let hash = path.bytes().fold(0u64, |acc, byte| {
        acc.wrapping_mul(16777619) ^ u64::from(byte)
    });
    format!("editor-{hash:x}")
}

fn urlencoding_lite(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(char::from(byte));
            }
            other => encoded.push_str(&format!("%{other:02X}")),
        }
    }
    encoded
}
