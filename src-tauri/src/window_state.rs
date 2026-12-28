use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, LogicalSize, Manager, Monitor, WebviewWindow, WindowEvent};

use crate::error::AppResult;

const DEFAULT_SIZE_RATIO: f64 = 0.75;
const MAIN_MAX_INITIAL_WIDTH: f64 = 1280.0;
const MAIN_MAX_INITIAL_HEIGHT: f64 = 820.0;
const EDITOR_MAX_INITIAL_WIDTH: f64 = 1520.0;
const EDITOR_MAX_INITIAL_HEIGHT: f64 = 940.0;
const MIN_VISIBLE_OVERLAP: f64 = 48.0;
const SAVE_DEBOUNCE: Duration = Duration::from_millis(400);

static SAVE_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub width: f64,
    pub height: f64,
    /// Physical pixels on Windows and logical units elsewhere, which each platform uses for the
    /// desktop as a whole. The size is always logical.
    pub x: f64,
    pub y: f64,
}

/// The scale between logical units and the units of a position.
fn position_units(scale: f64) -> f64 {
    if cfg!(windows) { scale } else { 1.0 }
}

#[cfg(windows)]
fn screen_position(x: f64, y: f64) -> tauri::Position {
    tauri::PhysicalPosition::new(x, y).into()
}

#[cfg(not(windows))]
fn screen_position(x: f64, y: f64) -> tauri::Position {
    tauri::LogicalPosition::new(x, y).into()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowKind {
    Main,
    Editor,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowStateFile {
    #[serde(default)]
    main: Option<WindowGeometry>,
    #[serde(default)]
    editor: Option<WindowGeometry>,
}

impl WindowStateFile {
    fn get(&self, kind: WindowKind) -> Option<WindowGeometry> {
        match kind {
            WindowKind::Main => self.main,
            WindowKind::Editor => self.editor,
        }
    }

    fn get_mut(&mut self, kind: WindowKind) -> &mut Option<WindowGeometry> {
        match kind {
            WindowKind::Main => &mut self.main,
            WindowKind::Editor => &mut self.editor,
        }
    }
}

pub struct WindowStateStore {
    path: PathBuf,
    inner: Mutex<WindowStateFile>,
}

impl WindowStateStore {
    pub fn load(path: PathBuf) -> Self {
        let state = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| match serde_json::from_str(&raw) {
                Ok(state) => Some(state),
                Err(error) => {
                    log::warn!("Window state could not be parsed ({error}); using defaults.");
                    None
                }
            })
            .unwrap_or_default();
        Self {
            path,
            inner: Mutex::new(state),
        }
    }

    fn saved(&self, kind: WindowKind) -> Option<WindowGeometry> {
        self.inner.lock().get(kind)
    }

    fn set(&self, kind: WindowKind, geometry: WindowGeometry) -> AppResult<()> {
        let mut state = self.inner.lock();
        *state.get_mut(kind) = Some(geometry);
        let json = serde_json::to_string_pretty(&*state)?;
        crate::portable::replace_file(&self.path, json.as_bytes())?;
        Ok(())
    }
}

/// Geometry to use when opening a window: the saved one when it is still
/// reachable, otherwise 75% of the monitor size capped to a comfortable maximum, centered.
fn geometry_for(app: &AppHandle, kind: WindowKind) -> Option<WindowGeometry> {
    let saved = app
        .try_state::<WindowStateStore>()
        .and_then(|store| store.saved(kind))
        .filter(|geometry| is_reachable(app, geometry));
    saved.or_else(|| default_geometry(app, kind))
}

/// Applies the geometry to an already built window and starts persisting
/// later moves and resizes.
pub fn apply(window: &WebviewWindow, kind: WindowKind) -> AppResult<()> {
    if let Some(geometry) = geometry_for(window.app_handle(), kind) {
        // Moving to a monitor with another DPI can make Windows rescale the window.
        let position = screen_position(geometry.x, geometry.y);
        window.set_position(position)?;
        window.set_size(LogicalSize::new(geometry.width, geometry.height))?;
        window.set_position(position)?;
    }
    watch(window, kind);
    Ok(())
}

/// Persists the window size and position after the user moves or resizes it.
fn watch(window: &WebviewWindow, kind: WindowKind) {
    let app = window.app_handle().clone();
    let watched = window.clone();
    window.on_window_event(move |event| {
        if !matches!(event, WindowEvent::Resized(_) | WindowEvent::Moved(_)) {
            return;
        }
        if watched.is_minimized().unwrap_or(false) || watched.is_maximized().unwrap_or(false) {
            return;
        }
        let (Ok(size), Ok(position)) = (watched.inner_size(), watched.outer_position()) else {
            return;
        };
        let scale = watched.scale_factor().unwrap_or(1.0);
        let scale = if scale > 0.0 { scale } else { 1.0 };
        let size = size.to_logical::<f64>(scale);
        let position = position.to_logical::<f64>(scale / position_units(scale));
        if size.width < 100.0 || size.height < 100.0 {
            return;
        }
        schedule_save(
            app.clone(),
            kind,
            WindowGeometry {
                width: size.width,
                height: size.height,
                x: position.x,
                y: position.y,
            },
        );
    });
}

fn schedule_save(app: AppHandle, kind: WindowKind, geometry: WindowGeometry) {
    let generation = SAVE_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(SAVE_DEBOUNCE);
        // A newer move/resize event superseded this geometry.
        if SAVE_GENERATION.load(Ordering::SeqCst) != generation {
            return;
        }
        if let Some(store) = app.try_state::<WindowStateStore>()
            && let Err(error) = store.set(kind, geometry)
        {
            log::warn!("Failed to save {kind:?} window geometry: {error}");
        }
    });
}

fn default_geometry(app: &AppHandle, kind: WindowKind) -> Option<WindowGeometry> {
    let (x, y, width, height, units) = monitor_rect(app)?;
    let (window_width, window_height) = compute_initial_size(width, height, kind);
    Some(WindowGeometry {
        width: window_width,
        height: window_height,
        x: x + (width - window_width) / 2.0 * units,
        y: y + (height - window_height) / 2.0 * units,
    })
}

fn compute_initial_size(monitor_width: f64, monitor_height: f64, kind: WindowKind) -> (f64, f64) {
    let (max_width, max_height) = match kind {
        WindowKind::Main => (MAIN_MAX_INITIAL_WIDTH, MAIN_MAX_INITIAL_HEIGHT),
        WindowKind::Editor => (EDITOR_MAX_INITIAL_WIDTH, EDITOR_MAX_INITIAL_HEIGHT),
    };
    let width = (monitor_width * DEFAULT_SIZE_RATIO)
        .min(max_width)
        .round()
        .max(1.0);
    let height = (monitor_height * DEFAULT_SIZE_RATIO)
        .min(max_height)
        .round()
        .max(1.0);
    (width, height)
}

fn monitor_rect(app: &AppHandle) -> Option<(f64, f64, f64, f64, f64)> {
    let monitor = app
        .get_webview_window("main")
        .and_then(|window| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    Some(monitor_area(&monitor))
}

/// The position, the logical size, and the units of the position.
fn monitor_area(monitor: &Monitor) -> (f64, f64, f64, f64, f64) {
    let scale = monitor.scale_factor();
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let units = position_units(scale);
    let position = monitor.position();
    let size = monitor.size();
    (
        f64::from(position.x) * units / scale,
        f64::from(position.y) * units / scale,
        f64::from(size.width) / scale,
        f64::from(size.height) / scale,
        units,
    )
}

fn is_reachable(app: &AppHandle, geometry: &WindowGeometry) -> bool {
    if !geometry.width.is_finite()
        || !geometry.height.is_finite()
        || !geometry.x.is_finite()
        || !geometry.y.is_finite()
    {
        return false;
    }
    if geometry.width < 240.0 || geometry.height < 160.0 {
        return false;
    }
    let Ok(monitors) = app.available_monitors() else {
        return false;
    };
    monitors.iter().any(|monitor| {
        let (x, y, width, height, units) = monitor_area(monitor);
        // From the corner of the monitor, in logical units.
        let (left, top) = ((geometry.x - x) / units, (geometry.y - y) / units);
        let overlap_x = (left + geometry.width).min(width) - left.max(0.0);
        let overlap_y = (top + geometry.height).min(height) - top.max(0.0);
        overlap_x >= MIN_VISIBLE_OVERLAP && overlap_y >= MIN_VISIBLE_OVERLAP
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_size_caps_large_monitors() {
        assert_eq!(
            compute_initial_size(3840.0, 2160.0, WindowKind::Main),
            (1280.0, 820.0)
        );
        assert_eq!(
            compute_initial_size(3840.0, 2160.0, WindowKind::Editor),
            (1520.0, 940.0)
        );
    }

    #[test]
    fn initial_size_scales_down_on_small_monitors() {
        assert_eq!(
            compute_initial_size(1280.0, 720.0, WindowKind::Main),
            (960.0, 540.0)
        );
        assert_eq!(
            compute_initial_size(1280.0, 720.0, WindowKind::Editor),
            (960.0, 540.0)
        );
    }
}
