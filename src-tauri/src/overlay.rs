use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::capture::MonitorOverlay;
use crate::error::AppResult;
use crate::geometry::Rect;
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

    pub fn is_active(&self) -> bool {
        self.kind.lock().is_some()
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
    /// Whether the area is for a screenshot or a video.
    pub kind: HotkeySessionKind,
}

/// The countdown and the frame around the area of a recording.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecordingOverlayInit {
    /// Relative to the monitor.
    pub area: Rect,
    pub monitor: Rect,
    pub intensity: ScreenshotBorderIntensity,
    pub computer_audio: bool,
    pub microphone: bool,
}

/// Fits an overlay to monitor bounds, which are physical pixels on Windows and logical units
/// elsewhere. Moving to a monitor with another DPI makes Windows rescale the window, so the
/// size is set after the first move and the position is set again afterwards.
fn place_overlay(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> AppResult<()> {
    #[cfg(windows)]
    let (position, size) = (
        tauri::Position::from(tauri::PhysicalPosition::new(x, y)),
        tauri::Size::from(tauri::PhysicalSize::new(width, height)),
    );
    #[cfg(not(windows))]
    let (position, size) = (
        tauri::Position::from(tauri::LogicalPosition::new(x, y)),
        tauri::Size::from(tauri::LogicalSize::new(width, height)),
    );
    window.set_position(position)?;
    window.set_size(size)?;
    window.set_position(position)?;
    Ok(())
}

pub fn show_capture_overlays(app: &AppHandle, overlays: &[MonitorOverlay]) -> AppResult<()> {
    close_capture_overlays(app);
    for monitor in overlays {
        let scale = if monitor.scale_factor <= 0.0 {
            1.0
        } else {
            monitor.scale_factor
        };
        let window =
            WebviewWindowBuilder::new(app, &monitor.label, WebviewUrl::App("overlay.html".into()))
                .title("Screenshot")
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focused(true)
                .visible(false)
                .shadow(false)
                .build()?;
        place_overlay(
            &window,
            f64::from(monitor.x),
            f64::from(monitor.y),
            f64::from(monitor.width) / scale,
            f64::from(monitor.height) / scale,
        )?;
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.show();
        let _ = window.set_focus();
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
            .visible(false)
            .shadow(false)
            .build()?;
    place_overlay(&window, x, y, width, height.max(2.0) - 1.0)?;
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

const RECORDING_OVERLAY: &str = "recording";

/// Marks the area on its monitor. The window is not part of recordings and lets clicks through.
pub fn show_recording_overlay(app: &AppHandle, monitor: &Rect) -> AppResult<()> {
    let window = WebviewWindowBuilder::new(
        app,
        RECORDING_OVERLAY,
        WebviewUrl::App("recording.html".into()),
    )
    .title("Screen Video")
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .transparent(true)
    .content_protected(true)
    .resizable(false)
    .focused(false)
    .focusable(false)
    .visible(false)
    .shadow(false)
    .build()?;
    place_overlay(
        &window,
        f64::from(monitor.x),
        f64::from(monitor.y),
        f64::from(monitor.width),
        // One row less, so Windows does not treat it as a full-screen app.
        f64::from(monitor.height - 1),
    )?;
    window.set_ignore_cursor_events(true)?;
    window.show()?;
    Ok(())
}

/// Shows the seconds left before the recording starts, or with 0 that it is running.
pub fn show_recording_phase(app: &AppHandle, seconds_left: u32) {
    let _ = app.emit_to(RECORDING_OVERLAY, "recording-phase", seconds_left);
}

pub fn close_recording_overlay(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(RECORDING_OVERLAY) {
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
    .title("Editor — Screen Tools")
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
