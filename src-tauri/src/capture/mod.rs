mod quality;
pub mod save;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use image::RgbaImage;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use tauri::{AppHandle, Emitter, Manager};
use xcap::Monitor;

use crate::error::{AppError, AppResult};
use crate::geometry::Rect;
use crate::hotkeys::HotkeySessionKind;
use crate::overlay::{self, ActiveOverlay};
use crate::settings::{SettingsStore, ensure_save_folder_dir, resolve_save_folder};
use crate::snap;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorOverlay {
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub preview_data_url: String,
    pub snap_targets: Vec<Rect>,
}

#[derive(Clone)]
pub struct MonitorFrame {
    pub label: String,
    pub bounds: Rect,
    pub scale_factor: f64,
    pub image: RgbaImage,
}

pub struct FreezeSession {
    pub frames: Vec<MonitorFrame>,
    pub overlays: Vec<crate::overlay::OverlayInitPayload>,
}

pub struct CaptureState {
    pub freeze: Mutex<Option<FreezeSession>>,
}

impl CaptureState {
    pub fn new() -> Self {
        Self {
            freeze: Mutex::new(None),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SelectionCommitMode {
    LeftCommitExit,
    RightCommitContinue,
    Cancel,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SelectionCommit {
    pub mode: SelectionCommitMode,
    pub monitor_label: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

pub fn start_screenshot_session(app: AppHandle) -> AppResult<()> {
    let overlay = app.state::<ActiveOverlay>();
    if !overlay.try_begin(HotkeySessionKind::Screenshot) {
        return Ok(());
    }
    let result = open_screenshot_session(&app);
    if result.is_err() {
        end_capture_session(&app);
    }
    result
}

/// Releases everything a screenshot session holds, so the next one can start.
fn end_capture_session(app: &AppHandle) {
    overlay::close_capture_overlays(app);
    *app.state::<CaptureState>().freeze.lock() = None;
    app.state::<ActiveOverlay>().end();
}

fn open_screenshot_session(app: &AppHandle) -> AppResult<()> {
    let settings = app.state::<SettingsStore>().get();
    let folder = resolve_save_folder(app, &settings);
    if folder.exists() && !folder.is_dir() {
        return Err(AppError::msg("Save location exists and is not a folder."));
    }

    let frames = capture_all_monitors()?;
    let snap_targets = snap::capture_snap_targets();
    let mut overlays = Vec::new();
    for frame in &frames {
        let preview_data_url = jpeg_data_url(&frame.image, 72)?;
        let local_snaps = snap_targets
            .iter()
            .filter_map(|target| {
                target.intersection(&frame.bounds).map(|rect| Rect {
                    x: rect.x - frame.bounds.x,
                    y: rect.y - frame.bounds.y,
                    width: rect.width,
                    height: rect.height,
                })
            })
            .collect();
        overlays.push(MonitorOverlay {
            label: frame.label.clone(),
            x: frame.bounds.x,
            y: frame.bounds.y,
            width: frame.image.width(),
            height: frame.image.height(),
            scale_factor: frame.scale_factor,
            preview_data_url,
            snap_targets: local_snaps,
        });
    }

    let overlay_payloads: Vec<crate::overlay::OverlayInitPayload> = overlays
        .iter()
        .cloned()
        .map(|monitor| crate::overlay::OverlayInitPayload {
            monitor,
            show_instructions: settings.show_screenshot_overlay_instructions,
            intensity: settings.screenshot_border_intensity,
        })
        .collect();
    *app.state::<CaptureState>().freeze.lock() = Some(FreezeSession {
        frames,
        overlays: overlay_payloads,
    });

    overlay::show_capture_overlays(
        app,
        &overlays,
        settings.show_screenshot_overlay_instructions,
        settings.screenshot_border_intensity,
    )?;

    let _ = app.emit("session-status", "Screenshot overlay ready.");
    Ok(())
}

pub fn commit_selection(app: &AppHandle, commit: SelectionCommit) -> AppResult<Option<String>> {
    if matches!(commit.mode, SelectionCommitMode::Cancel) {
        end_capture_session(app);
        let _ = app.emit("session-status", "Screenshot canceled.");
        return Ok(None);
    }

    let settings = app.state::<SettingsStore>().get();
    let folder = resolve_save_folder(app, &settings);
    ensure_save_folder_dir(&folder)?;
    let capture_state = app.state::<CaptureState>();
    let freeze = capture_state.freeze.lock();
    let session = freeze
        .as_ref()
        .ok_or_else(|| AppError::msg("No active screenshot freeze."))?;
    let frame = session
        .frames
        .iter()
        .find(|frame| frame.label == commit.monitor_label)
        .ok_or_else(|| AppError::msg("Unknown monitor overlay."))?;

    let crop = Rect {
        x: commit.x,
        y: commit.y,
        width: commit.width,
        height: commit.height,
    }
    .clamp_to(&Rect {
        x: 0,
        y: 0,
        width: frame.image.width() as i32,
        height: frame.image.height() as i32,
    });
    if crop.width <= 0 || crop.height <= 0 {
        return Err(AppError::msg("Selection is empty."));
    }

    let cropped = crop_image(&frame.image, &crop);
    let processed = quality::apply_quality(cropped, settings.screenshot_quality_mode);
    drop(freeze);

    let png = encode_png(&processed)?;
    let path = save::write_png_unique(&folder, &png)?;
    let mut status = format!("Saved screenshot: {}", path.display());
    if matches!(commit.mode, SelectionCommitMode::LeftCommitExit) {
        // The file is already saved, so a busy clipboard must not keep the overlay open.
        if let Err(error) = crate::clipboard::copy_png(&png) {
            log::warn!("Could not copy the screenshot: {error}");
            status = format!(
                "Saved, but could not copy to the clipboard: {}",
                path.display()
            );
        }
        end_capture_session(app);
        restore_main_if_hidden(app);
    }

    let _ = app.emit("gallery-changed", path.clone());
    let _ = app.emit("session-status", status);
    Ok(Some(path.to_string_lossy().into_owned()))
}

fn restore_main_if_hidden(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn capture_all_monitors() -> AppResult<Vec<MonitorFrame>> {
    let monitors = Monitor::all().map_err(|error| AppError::msg(error.to_string()))?;
    if monitors.is_empty() {
        return Err(AppError::msg("No monitors found."));
    }
    let mut frames = Vec::new();
    for (index, monitor) in monitors.iter().enumerate() {
        let rgba = monitor
            .capture_image()
            .map_err(|error| AppError::msg(error.to_string()))?;
        let bounds = monitor_bounds(monitor)?;
        frames.push(MonitorFrame {
            label: format!("overlay-{index}"),
            scale_factor: pixels_per_unit(rgba.width(), bounds.width),
            bounds,
            image: rgba,
        });
    }
    Ok(frames)
}

/// Captured pixels per unit of the monitor's reported bounds. This is 1.0 on Windows, where
/// the bounds are physical pixels, and the display scale where they are logical (macOS, Linux).
fn pixels_per_unit(image_width: u32, bounds_width: i32) -> f64 {
    if image_width == 0 || bounds_width <= 0 {
        return 1.0;
    }
    f64::from(image_width) / f64::from(bounds_width)
}

fn crop_image(image: &RgbaImage, crop: &Rect) -> RgbaImage {
    let mut out = RgbaImage::new(crop.width as u32, crop.height as u32);
    for y in 0..crop.height as u32 {
        for x in 0..crop.width as u32 {
            let pixel = image.get_pixel(x + crop.x as u32, y + crop.y as u32);
            out.put_pixel(x, y, *pixel);
        }
    }
    out
}

fn jpeg_bytes(image: &RgbaImage, quality: u8) -> AppResult<Vec<u8>> {
    let rgb = image::DynamicImage::ImageRgba8(image.clone()).to_rgb8();
    let mut buffer = Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buffer, quality);
    encoder.encode(
        rgb.as_raw(),
        rgb.width(),
        rgb.height(),
        image::ExtendedColorType::Rgb8,
    )?;
    Ok(buffer.into_inner())
}

fn jpeg_data_url(image: &RgbaImage, quality: u8) -> AppResult<String> {
    Ok(jpeg_data_url_from_bytes(&jpeg_bytes(image, quality)?))
}

pub fn jpeg_data_url_from_bytes(bytes: &[u8]) -> String {
    format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes))
}

fn encode_png(image: &RgbaImage) -> AppResult<Vec<u8>> {
    let mut buffer = Cursor::new(Vec::new());
    image.write_to(&mut buffer, image::ImageFormat::Png)?;
    Ok(buffer.into_inner())
}

pub fn jpeg_bytes_public(image: &RgbaImage, quality: u8) -> AppResult<Vec<u8>> {
    jpeg_bytes(image, quality)
}

pub fn encode_png_public(image: &RgbaImage) -> AppResult<Vec<u8>> {
    encode_png(image)
}

fn monitor_bounds(monitor: &Monitor) -> AppResult<Rect> {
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
    Ok(Rect {
        x,
        y,
        width,
        height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pixels_per_unit_matches_the_bounds_unit() {
        assert_eq!(pixels_per_unit(3840, 3840), 1.0);
        assert_eq!(pixels_per_unit(2880, 1440), 2.0);
        assert_eq!(pixels_per_unit(0, 1920), 1.0);
        assert_eq!(pixels_per_unit(1920, 0), 1.0);
    }
}
