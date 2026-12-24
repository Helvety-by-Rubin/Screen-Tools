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
use crate::notice::SessionNotice;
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

/// Freezes the screen to select an area, for a screenshot or a video.
pub fn start_selection_session(app: &AppHandle, kind: HotkeySessionKind) -> AppResult<()> {
    let overlay = app.state::<ActiveOverlay>();
    if !overlay.try_begin(kind) {
        return Ok(());
    }
    let result = open_selection_session(app, kind);
    if result.is_err() {
        end_capture_session(app);
    }
    result
}

/// Releases everything a selection holds, so the next session can start.
fn end_capture_session(app: &AppHandle) {
    close_selection(app);
    app.state::<ActiveOverlay>().end();
}

/// Unfreezes the screen, while the session itself can go on.
fn close_selection(app: &AppHandle) {
    overlay::close_capture_overlays(app);
    *app.state::<CaptureState>().freeze.lock() = None;
    crate::live_cursor::resume(app);
}

fn open_selection_session(app: &AppHandle, kind: HotkeySessionKind) -> AppResult<()> {
    let settings = app.state::<SettingsStore>().get();
    let folder = resolve_save_folder(app, &settings);
    if folder.exists() && !folder.is_dir() {
        return Err(AppError::msg("The save location is a file, not a folder."));
    }

    crate::live_cursor::suspend(app);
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
            kind,
        })
        .collect();
    *app.state::<CaptureState>().freeze.lock() = Some(FreezeSession {
        frames,
        overlays: overlay_payloads,
    });

    overlay::show_capture_overlays(app, &overlays)?;
    Ok(())
}

pub fn commit_selection(app: &AppHandle, commit: SelectionCommit) -> AppResult<Option<String>> {
    if matches!(commit.mode, SelectionCommitMode::Cancel) {
        // A late cancel from another monitor must not end the recording that follows.
        if !crate::screen_video::is_on(app) {
            end_capture_session(app);
        }
        return Ok(None);
    }

    let settings = app.state::<SettingsStore>().get();
    let folder = resolve_save_folder(app, &settings);
    ensure_save_folder_dir(&folder)?;
    let capture_state = app.state::<CaptureState>();
    let freeze = capture_state.freeze.lock();
    let session = freeze
        .as_ref()
        .ok_or_else(|| AppError::msg("This screenshot has already ended. Start a new one."))?;
    let frame = session
        .frames
        .iter()
        .find(|frame| frame.label == commit.monitor_label)
        .ok_or_else(|| {
            AppError::msg("This monitor is no longer available. Start a new screenshot.")
        })?;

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
    let kind = session.overlays.first().map(|overlay| overlay.kind);
    if kind == Some(HotkeySessionKind::ScreenVideo) {
        let edge = crate::screen_video::MIN_EDGE;
        if crop.width < edge || crop.height < edge {
            return Err(AppError::msg(format!(
                "Select at least {edge} × {edge} pixels for a video."
            )));
        }
        let monitor = frame.bounds;
        drop(freeze);
        let area = Rect {
            x: crop.x + monitor.x,
            y: crop.y + monitor.y,
            ..crop
        };
        crate::screen_video::start(app, area, monitor)?;
        close_selection(app);
        return Ok(None);
    }

    let cropped = crop_image(&frame.image, &crop);
    let processed = quality::apply_quality(cropped, settings.screenshot_quality_mode);
    drop(freeze);

    let png = encode_png(&processed)?;
    let path = save::write_png_unique(&folder, &png)?;
    let mut copy_failed = false;
    if matches!(commit.mode, SelectionCommitMode::LeftCommitExit) {
        // The file is already saved, so a busy clipboard must not keep the overlay open.
        if let Err(error) = crate::clipboard::copy_png(&png) {
            log::warn!("Could not copy the screenshot: {error}");
            copy_failed = true;
        }
        end_capture_session(app);
        restore_main_if_hidden(app);
    }

    let _ = app.emit("gallery-changed", path.clone());
    let notice = if copy_failed {
        SessionNotice::Warning(
            "Screenshot saved, but it could not be copied to the clipboard.".into(),
        )
    } else {
        SessionNotice::Success("Screenshot saved".into())
    };
    notice.show(app);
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

/// Edge length of the pixel patches the overlay magnifies.
const PIXEL_PATCH_SIZE: u32 = 64;

/// Exact RGBA pixels around a point of the frozen monitor.
pub fn overlay_pixels(app: &AppHandle, label: &str, x: i32, y: i32) -> AppResult<Vec<u8>> {
    read_frame(app, label, |image| pixel_patch(image, x, y))
}

/// Exact RGBA pixels of the whole frozen monitor, for zooming in.
pub fn overlay_frame(app: &AppHandle, label: &str) -> AppResult<Vec<u8>> {
    read_frame(app, label, |image| image.as_raw().clone())
}

fn read_frame(
    app: &AppHandle,
    label: &str,
    read: impl FnOnce(&RgbaImage) -> Vec<u8>,
) -> AppResult<Vec<u8>> {
    let state = app.state::<CaptureState>();
    let freeze = state.freeze.lock();
    freeze
        .as_ref()
        .and_then(|session| session.frames.iter().find(|frame| frame.label == label))
        .map(|frame| read(&frame.image))
        .ok_or_else(|| AppError::msg("This screenshot has already ended. Start a new one."))
}

/// A square patch centered on the point; anything outside the image stays transparent.
fn pixel_patch(image: &RgbaImage, x: i32, y: i32) -> Vec<u8> {
    let half = i64::from(PIXEL_PATCH_SIZE / 2);
    let mut patch = RgbaImage::new(PIXEL_PATCH_SIZE, PIXEL_PATCH_SIZE);
    for (patch_x, patch_y, pixel) in patch.enumerate_pixels_mut() {
        let source_x = u32::try_from(i64::from(x) - half + i64::from(patch_x));
        let source_y = u32::try_from(i64::from(y) - half + i64::from(patch_y));
        if let (Ok(source_x), Ok(source_y)) = (source_x, source_y)
            && let Some(source) = image.get_pixel_checked(source_x, source_y)
        {
            *pixel = *source;
        }
    }
    patch.into_raw()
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
    fn pixel_patch_is_centered_and_transparent_outside() {
        let image = RgbaImage::from_fn(10, 10, |x, y| image::Rgba([x as u8, y as u8, 0, 255]));
        let patch = RgbaImage::from_raw(
            PIXEL_PATCH_SIZE,
            PIXEL_PATCH_SIZE,
            pixel_patch(&image, 4, 7),
        )
        .unwrap();
        assert_eq!(patch.get_pixel(32, 32).0, [4, 7, 0, 255]);
        assert_eq!(patch.get_pixel(28, 25).0, [0, 0, 0, 255]);
        assert_eq!(patch.get_pixel(27, 25).0, [0, 0, 0, 0]);
        assert_eq!(patch.get_pixel(38, 32).0, [0, 0, 0, 0]);
    }

    #[test]
    fn pixels_per_unit_matches_the_bounds_unit() {
        assert_eq!(pixels_per_unit(3840, 3840), 1.0);
        assert_eq!(pixels_per_unit(2880, 1440), 2.0);
        assert_eq!(pixels_per_unit(0, 1920), 1.0);
        assert_eq!(pixels_per_unit(1920, 0), 1.0);
    }
}
