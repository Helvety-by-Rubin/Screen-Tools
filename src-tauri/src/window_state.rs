use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Monitor, WebviewWindow, WindowEvent};

use crate::error::AppResult;

const DEFAULT_SIZE_RATIO: f64 = 0.75;
const MAIN_MAX_INITIAL_WIDTH: f64 = 1280.0;
const MAIN_MAX_INITIAL_HEIGHT: f64 = 820.0;
const EDITOR_MAX_INITIAL_WIDTH: f64 = 1520.0;
const EDITOR_MAX_INITIAL_HEIGHT: f64 = 940.0;
const COMPACT_WIDTH: f64 = 300.0;
const COMPACT_HEIGHT: f64 = 456.0;
const COMPACT_MIN_WIDTH: f64 = 240.0;
const COMPACT_MIN_HEIGHT: f64 = 240.0;
/// Between the compact form and the edges of the screen.
const COMPACT_MARGIN: f64 = 12.0;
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
    /// The main window while it shows only the last captures.
    Compact,
    Editor,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowStateFile {
    #[serde(default)]
    main: Option<WindowGeometry>,
    #[serde(default)]
    compact: Option<WindowGeometry>,
    #[serde(default)]
    editor: Option<WindowGeometry>,
    /// Whether the main window is in its compact form.
    #[serde(default)]
    is_compact: bool,
    /// Whether leaving the compact form maximizes the window again.
    #[serde(default)]
    was_maximized: bool,
}

impl WindowStateFile {
    fn get(&self, kind: WindowKind) -> Option<WindowGeometry> {
        match kind {
            WindowKind::Main => self.main,
            WindowKind::Compact => self.compact,
            WindowKind::Editor => self.editor,
        }
    }

    fn get_mut(&mut self, kind: WindowKind) -> &mut Option<WindowGeometry> {
        match kind {
            WindowKind::Main => &mut self.main,
            WindowKind::Compact => &mut self.compact,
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

    pub fn is_compact(&self) -> bool {
        self.inner.lock().is_compact
    }

    /// Puts the compact form back in its default place the next time it opens.
    pub fn forget_compact_place(&self) -> AppResult<()> {
        self.update(|state| state.compact = None)
    }

    fn set(&self, kind: WindowKind, geometry: WindowGeometry) -> AppResult<()> {
        self.update(|state| *state.get_mut(kind) = Some(geometry))
    }

    fn update(&self, change: impl FnOnce(&mut WindowStateFile)) -> AppResult<()> {
        let mut state = self.inner.lock();
        change(&mut state);
        let json = serde_json::to_string_pretty(&*state)?;
        crate::portable::replace_file(&self.path, json.as_bytes())?;
        Ok(())
    }
}

/// Geometry to use when opening a window: the saved one when it is still
/// reachable, otherwise the default one.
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
    let current = current_kind(window.app_handle(), kind);
    if current == WindowKind::Compact {
        limit_size(window, current)?;
    }
    if let Some(geometry) = geometry_for(window.app_handle(), current) {
        place(window, geometry)?;
    }
    watch(window, kind);
    Ok(())
}

fn place(window: &WebviewWindow, geometry: WindowGeometry) -> AppResult<()> {
    // Moving to a monitor with another DPI can make Windows rescale the window.
    let position = screen_position(geometry.x, geometry.y);
    window.set_position(position)?;
    window.set_size(LogicalSize::new(geometry.width, geometry.height))?;
    window.set_position(position)?;
    Ok(())
}

/// The form the main window has right now; other windows have only one.
fn current_kind(app: &AppHandle, kind: WindowKind) -> WindowKind {
    match app.try_state::<WindowStateStore>() {
        Some(store) if kind == WindowKind::Main => main_form(store.is_compact()),
        _ => kind,
    }
}

/// Lets the main window become as small as its form allows. The compact form cannot be maximized.
fn limit_size(window: &WebviewWindow, kind: WindowKind) -> AppResult<()> {
    let compact = kind == WindowKind::Compact;
    let min = if compact {
        Some(LogicalSize::new(COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT))
    } else {
        let windows = &window.app_handle().config().app.windows;
        windows
            .iter()
            .find(|config| config.label == window.label())
            .and_then(|config| Some(LogicalSize::new(config.min_width?, config.min_height?)))
    };
    window.set_min_size(min)?;
    window.set_maximizable(!compact)?;
    Ok(())
}

/// Switches the main window between its full and compact form. Each one remembers its own size
/// and position.
pub fn set_compact(app: &AppHandle, compact: bool) -> AppResult<()> {
    let store = app.state::<WindowStateStore>();
    if store.is_compact() == compact {
        return Ok(());
    }
    let Some(window) = app.get_webview_window("main") else {
        // It opens in this form the next time.
        return store.update(|state| state.is_compact = compact);
    };
    let window = &window;
    let kind = main_form(compact);

    let maximized = window.is_maximized()?;
    let leaving = current_geometry(window);
    if maximized {
        window.unmaximize()?;
    }
    let mut maximize = false;
    // Moves and resizes count for the new form from here on.
    store.update(|state| {
        // The last move may not have been saved yet.
        if let Some(geometry) = leaving {
            *state.get_mut(main_form(state.is_compact)) = Some(geometry);
        }
        state.is_compact = compact;
        maximize = !compact && state.was_maximized;
        state.was_maximized = compact && maximized;
    })?;

    limit_size(window, kind)?;
    if let Some(geometry) = geometry_for(app, kind) {
        place(window, geometry)?;
    }
    if maximize {
        window.maximize()?;
    }
    let _ = app.emit("compact-changed", compact);
    Ok(())
}

fn main_form(compact: bool) -> WindowKind {
    if compact {
        WindowKind::Compact
    } else {
        WindowKind::Main
    }
}

/// The size and position to remember, or nothing while the window is minimized or maximized.
fn current_geometry(window: &WebviewWindow) -> Option<WindowGeometry> {
    if window.is_minimized().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return None;
    }
    let (Ok(size), Ok(position)) = (window.inner_size(), window.outer_position()) else {
        return None;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let size = size.to_logical::<f64>(scale);
    let position = position.to_logical::<f64>(scale / position_units(scale));
    if size.width < 100.0 || size.height < 100.0 {
        return None;
    }
    Some(WindowGeometry {
        width: size.width,
        height: size.height,
        x: position.x,
        y: position.y,
    })
}

/// Persists the window size and position after the user moves or resizes it.
fn watch(window: &WebviewWindow, kind: WindowKind) {
    let app = window.app_handle().clone();
    let watched = window.clone();
    window.on_window_event(move |event| {
        if !matches!(event, WindowEvent::Resized(_) | WindowEvent::Moved(_)) {
            return;
        }
        if let Some(geometry) = current_geometry(&watched) {
            schedule_save(app.clone(), current_kind(&app, kind), geometry);
        }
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

/// 75% of the monitor size capped to a comfortable maximum, centered. The compact form has a
/// place of its own.
fn default_geometry(app: &AppHandle, kind: WindowKind) -> Option<WindowGeometry> {
    if kind == WindowKind::Compact {
        let monitor = app.primary_monitor().ok().flatten()?;
        let work = monitor.work_area();
        let area = area_of(monitor.scale_factor(), &work.position, &work.size);
        return Some(bottom_right(area, title_bar_height(app)));
    }
    let (x, y, width, height, units) = monitor_rect(app)?;
    let (window_width, window_height) = compute_initial_size(width, height, kind);
    Some(WindowGeometry {
        width: window_width,
        height: window_height,
        x: x + (width - window_width) / 2.0 * units,
        y: y + (height - window_height) / 2.0 * units,
    })
}

/// Where the compact form appears until the user moves it: at the bottom right of the main screen,
/// above the taskbar.
fn bottom_right(work_area: (f64, f64, f64, f64, f64), title_bar: f64) -> WindowGeometry {
    let (x, y, width, height, units) = work_area;
    let (window_width, window_height) = compute_initial_size(width, height, WindowKind::Compact);
    WindowGeometry {
        width: window_width,
        height: window_height,
        x: x + (width - window_width - COMPACT_MARGIN) * units,
        y: y + (height - window_height - title_bar - COMPACT_MARGIN) * units,
    }
}

/// What the system adds to the height of the main window, which its saved size leaves out. On
/// Windows the page draws the title bar.
fn title_bar_height(app: &AppHandle) -> f64 {
    if cfg!(windows) {
        return 0.0;
    }
    let height = || {
        let window = app.get_webview_window("main")?;
        let outer = window.outer_size().ok()?.height;
        let inner = window.inner_size().ok()?.height;
        Some(f64::from(outer.saturating_sub(inner)) / window.scale_factor().ok()?)
    };
    height().unwrap_or_default()
}

fn compute_initial_size(monitor_width: f64, monitor_height: f64, kind: WindowKind) -> (f64, f64) {
    let (max_width, max_height) = match kind {
        WindowKind::Main => (MAIN_MAX_INITIAL_WIDTH, MAIN_MAX_INITIAL_HEIGHT),
        WindowKind::Compact => (COMPACT_WIDTH, COMPACT_HEIGHT),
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
    area_of(monitor.scale_factor(), monitor.position(), monitor.size())
}

fn area_of(
    scale: f64,
    position: &tauri::PhysicalPosition<i32>,
    size: &tauri::PhysicalSize<u32>,
) -> (f64, f64, f64, f64, f64) {
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let units = position_units(scale);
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
    fn compact_form_starts_at_the_bottom_right() {
        // A 2560 x 1440 screen with a taskbar of 48, to the right of another one.
        let geometry = bottom_right((1920.0, 0.0, 2560.0, 1392.0, 1.0), 0.0);
        assert_eq!((geometry.x, geometry.y), (4168.0, 924.0));
        // At 150% on Windows, positions are physical pixels and sizes are logical.
        let geometry = bottom_right((0.0, 0.0, 2560.0, 1392.0, 1.5), 0.0);
        assert_eq!((geometry.x, geometry.y), (3372.0, 1386.0));
        // A title bar drawn by the system needs room too.
        let geometry = bottom_right((0.0, 0.0, 2560.0, 1392.0, 1.0), 28.0);
        assert_eq!((geometry.x, geometry.y), (2248.0, 896.0));
    }

    #[test]
    fn resetting_forgets_only_the_compact_place() {
        let folder = tempfile::tempdir().unwrap();
        let store = WindowStateStore::load(folder.path().join("window-state.json"));
        let geometry = WindowGeometry {
            width: 300.0,
            height: 456.0,
            x: 1.0,
            y: 2.0,
        };
        store.set(WindowKind::Main, geometry).unwrap();
        store.set(WindowKind::Compact, geometry).unwrap();
        store.forget_compact_place().unwrap();
        assert_eq!(store.saved(WindowKind::Compact), None);
        assert_eq!(store.saved(WindowKind::Main), Some(geometry));
    }

    #[test]
    fn state_from_before_the_compact_form_still_loads() {
        let state: WindowStateFile =
            serde_json::from_str(r#"{"main":{"width":900,"height":600,"x":1,"y":2}}"#).unwrap();
        assert!(state.get(WindowKind::Main).is_some());
        assert!(state.get(WindowKind::Compact).is_none());
        assert!(!state.is_compact);
    }

    #[test]
    fn both_forms_survive_a_restart() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("window-state.json");
        let geometry = |width| WindowGeometry {
            width,
            height: 500.0,
            x: 10.0,
            y: 20.0,
        };
        let store = WindowStateStore::load(path.clone());
        store.set(WindowKind::Main, geometry(1000.0)).unwrap();
        store.set(WindowKind::Compact, geometry(300.0)).unwrap();
        store.update(|state| state.is_compact = true).unwrap();

        let store = WindowStateStore::load(path);
        assert!(store.is_compact());
        assert_eq!(store.saved(WindowKind::Main), Some(geometry(1000.0)));
        assert_eq!(store.saved(WindowKind::Compact), Some(geometry(300.0)));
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
