use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Manager};
use xcap::Monitor;

use crate::error::{AppError, AppResult};
use crate::geometry::Rect;
use crate::hotkeys::HotkeySessionKind;
use crate::overlay::{self, ActiveOverlay};
use crate::settings::{AppSettings, LiveDrawBrush, SettingsStore};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LiveDrawInit {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    /// Monitor areas relative to the overlay's top-left corner.
    pub monitors: Vec<Rect>,
    pub brush: LiveDrawBrush,
    pub default_brush: LiveDrawBrush,
    pub free_draw_enabled: bool,
    pub sparkle_enabled: bool,
    pub intensity: crate::settings::ScreenshotBorderIntensity,
    pub shape_modifiers: crate::settings::LiveDrawShapeModifiers,
}

pub struct LiveDrawState {
    pub payload: Mutex<Option<LiveDrawInit>>,
}

impl LiveDrawState {
    pub fn new() -> Self {
        Self {
            payload: Mutex::new(None),
        }
    }
}

pub fn start_live_draw_session(app: AppHandle) -> AppResult<()> {
    let overlay = app.state::<ActiveOverlay>();
    if !overlay.try_begin(HotkeySessionKind::LiveDraw) {
        return Ok(());
    }
    let result = open_live_draw_session(&app);
    if result.is_err() {
        release_live_draw(&app);
    }
    result
}

fn open_live_draw_session(app: &AppHandle) -> AppResult<()> {
    let settings = app.state::<SettingsStore>().get();
    let monitors = Monitor::all().map_err(|error| AppError::msg(error.to_string()))?;
    if monitors.is_empty() {
        return Err(AppError::msg("No monitors found."));
    }
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;
    let mut areas = Vec::with_capacity(monitors.len());
    for monitor in &monitors {
        let x = monitor
            .x()
            .map_err(|error| AppError::msg(error.to_string()))?;
        let y = monitor
            .y()
            .map_err(|error| AppError::msg(error.to_string()))?;
        let width = monitor
            .width()
            .map_err(|error| AppError::msg(error.to_string()))? as i32;
        let height = monitor
            .height()
            .map_err(|error| AppError::msg(error.to_string()))? as i32;
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + width);
        max_y = max_y.max(y + height);
        areas.push(Rect {
            x,
            y,
            width,
            height,
        });
    }
    for area in &mut areas {
        area.x -= min_x;
        area.y -= min_y;
    }
    let width = (max_x - min_x).max(1) as f64;
    let height = (max_y - min_y).max(1) as f64;
    let payload = LiveDrawInit {
        x: min_x,
        y: min_y,
        width: (max_x - min_x) as u32,
        height: (max_y - min_y) as u32,
        monitors: areas,
        brush: settings.live_draw_brush(),
        default_brush: AppSettings::default().live_draw_brush(),
        free_draw_enabled: settings.live_draw_free_draw_enabled,
        sparkle_enabled: settings.live_draw_sparkle_enabled,
        intensity: settings.screenshot_border_intensity,
        shape_modifiers: settings.live_draw_shape_modifiers,
    };
    // Live Draw has its own effects for clicks and scrolling.
    crate::live_cursor::suspend(app);
    // The overlay page reads the payload as soon as it loads.
    *app.state::<LiveDrawState>().payload.lock() = Some(payload);
    overlay::show_live_draw_overlay(app, f64::from(min_x), f64::from(min_y), width, height)?;
    Ok(())
}

fn release_live_draw(app: &AppHandle) {
    overlay::close_live_draw(app);
    *app.state::<LiveDrawState>().payload.lock() = None;
    app.state::<ActiveOverlay>().end();
    crate::live_cursor::resume(app);
}

pub fn end_live_draw(app: &AppHandle) {
    release_live_draw(app);
}
