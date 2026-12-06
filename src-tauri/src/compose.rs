use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::SystemTime;

use image::{Rgba, RgbaImage};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::capture::{encode_png_public, jpeg_data_url_public};
use crate::error::AppResult;
use crate::geometry::Rect;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectRegion {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub corner_radius: i32,
    pub feather: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeEffects {
    pub blur_regions: Vec<EffectRegion>,
    pub blur_radius: i32,
    pub blur_invert: bool,
    pub highlight_regions: Vec<EffectRegion>,
    pub highlight_dim_percent: i32,
    pub highlight_invert: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeResult {
    pub preview_data_url: String,
    pub width: u32,
    pub height: u32,
}

pub fn compose_file(path: &str, effects: &ComposeEffects) -> AppResult<ComposeResult> {
    let source = source_image(path)?;
    let composed = apply_effects(&source, effects);
    Ok(ComposeResult {
        preview_data_url: jpeg_data_url_public(&composed, 85)?,
        width: composed.width(),
        height: composed.height(),
    })
}

pub fn export_composed_png(
    path: &str,
    effects: &ComposeEffects,
    crop: Option<Rect>,
    scale_percent: u32,
) -> AppResult<Vec<u8>> {
    let source = source_image(path)?;
    let mut composed = apply_effects(&source, effects);
    if let Some(crop) = crop {
        let clamped = crop.clamp_to(&Rect {
            x: 0,
            y: 0,
            width: composed.width() as i32,
            height: composed.height() as i32,
        });
        if clamped.width > 0 && clamped.height > 0 {
            composed = crate::capture::crop_image_public(&composed, &clamped);
        }
    }
    let scale = scale_percent.clamp(10, 100);
    if scale < 100 {
        let width = ((u64::from(composed.width()) * u64::from(scale)) / 100).max(1) as u32;
        let height = ((u64::from(composed.height()) * u64::from(scale)) / 100).max(1) as u32;
        composed = image::imageops::resize(
            &composed,
            width,
            height,
            image::imageops::FilterType::Triangle,
        );
    }
    encode_png_public(&composed)
}

pub fn write_editor_export(source_path: &str, png: &[u8], suffix: &str) -> AppResult<PathBuf> {
    let source = PathBuf::from(source_path);
    let folder = source
        .parent()
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let stem = source
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("HelvetyScreenshot");
    crate::capture::save::write_named_png(&folder, &format!("{stem}{suffix}"), png)
}

pub fn load_image_preview(path: &str) -> AppResult<ComposeResult> {
    let image = source_image(path)?;
    Ok(ComposeResult {
        preview_data_url: jpeg_data_url_public(&image, 90)?,
        width: image.width(),
        height: image.height(),
    })
}

pub fn estimate_resized_png(
    path: &str,
    effects: &ComposeEffects,
    crop: Option<Rect>,
    scale_percent: u32,
) -> AppResult<u64> {
    let png = export_composed_png(path, effects, crop, scale_percent)?;
    Ok(png.len() as u64)
}

fn apply_effects(source: &RgbaImage, effects: &ComposeEffects) -> RgbaImage {
    let mut image = source.clone();
    if !effects.blur_regions.is_empty() {
        image = apply_masked_blur(
            &image,
            &effects.blur_regions,
            effects.blur_radius.max(1) as f32,
            effects.blur_invert,
        );
    }
    if !effects.highlight_regions.is_empty() {
        image = apply_highlight(
            &image,
            &effects.highlight_regions,
            effects.highlight_dim_percent.clamp(0, 90) as f32 / 100.0,
            effects.highlight_invert,
        );
    }
    image
}

fn apply_masked_blur(
    source: &RgbaImage,
    regions: &[EffectRegion],
    radius: f32,
    invert: bool,
) -> RgbaImage {
    let blurred = image::imageops::blur(source, radius);
    mix_with_mask(source, &blurred, regions, invert)
}

fn apply_highlight(
    source: &RgbaImage,
    regions: &[EffectRegion],
    dim: f32,
    invert: bool,
) -> RgbaImage {
    let mut darkened = source.clone();
    for pixel in darkened.pixels_mut() {
        for channel in pixel.0.iter_mut().take(3) {
            *channel = (*channel as f32 * (1.0 - dim)).round() as u8;
        }
    }
    mix_with_mask(source, &darkened, regions, invert)
}

fn mix_with_mask(
    source: &RgbaImage,
    effect: &RgbaImage,
    regions: &[EffectRegion],
    invert: bool,
) -> RgbaImage {
    let mut out = source.clone();
    for y in 0..source.height() {
        for x in 0..source.width() {
            let mut coverage = 0.0f32;
            for region in regions {
                coverage = coverage.max(region_coverage(region, x as i32, y as i32));
            }
            if invert {
                coverage = 1.0 - coverage;
            }
            if coverage <= 0.0 {
                continue;
            }
            let src = source.get_pixel(x, y).0;
            let fx = effect.get_pixel(x, y).0;
            let mut mixed = [0u8; 4];
            for channel in 0..4 {
                mixed[channel] = (src[channel] as f32 * (1.0 - coverage)
                    + fx[channel] as f32 * coverage)
                    .round() as u8;
            }
            out.put_pixel(x, y, Rgba(mixed));
        }
    }
    out
}

fn region_coverage(region: &EffectRegion, x: i32, y: i32) -> f32 {
    let inner = Rect {
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
    };
    if inner.width <= 0 || inner.height <= 0 {
        return 0.0;
    }
    let radius = region.corner_radius.max(0) as f32;
    let feather = region.feather.max(0) as f32;
    let distance = rounded_rect_sdf(x as f32, y as f32, &inner, radius);
    if feather <= 0.0 {
        return if distance <= 0.0 { 1.0 } else { 0.0 };
    }
    (1.0 - (distance / feather).clamp(0.0, 1.0)).clamp(0.0, 1.0)
}

fn rounded_rect_sdf(x: f32, y: f32, rect: &Rect, radius: f32) -> f32 {
    let cx = rect.x as f32 + rect.width as f32 / 2.0;
    let cy = rect.y as f32 + rect.height as f32 / 2.0;
    let hx = rect.width as f32 / 2.0;
    let hy = rect.height as f32 / 2.0;
    let radius = radius.min(hx).min(hy);
    let dx = (x - cx).abs() - (hx - radius);
    let dy = (y - cy).abs() - (hy - radius);
    let outside = dx.max(0.0).hypot(dy.max(0.0));
    let inside = dx.max(dy).min(0.0);
    outside + inside - radius
}

pub fn sample_color(path: &str, effects: &ComposeEffects, x: u32, y: u32) -> AppResult<String> {
    let source = source_image(path)?;
    let composed = apply_effects(&source, effects);
    let x = x.min(composed.width().saturating_sub(1));
    let y = y.min(composed.height().saturating_sub(1));
    let pixel = composed.get_pixel(x, y).0;
    Ok(format!("#{:02X}{:02X}{:02X}", pixel[0], pixel[1], pixel[2]))
}

struct CachedSource {
    path: PathBuf,
    modified: Option<SystemTime>,
    image: Arc<RgbaImage>,
}

static SOURCE_CACHE: OnceLock<Mutex<Option<CachedSource>>> = OnceLock::new();

fn source_image(path: &str) -> AppResult<Arc<RgbaImage>> {
    let file = PathBuf::from(path);
    let modified = std::fs::metadata(&file)
        .and_then(|metadata| metadata.modified())
        .ok();
    let cache = SOURCE_CACHE.get_or_init(|| Mutex::new(None));
    {
        let cached = cache.lock();
        if let Some(entry) = cached
            .as_ref()
            .filter(|entry| entry.path == file && entry.modified == modified)
        {
            return Ok(Arc::clone(&entry.image));
        }
    }
    let image = Arc::new(image::open(path)?.to_rgba8());
    *cache.lock() = Some(CachedSource {
        path: file,
        modified,
        image: Arc::clone(&image),
    });
    Ok(image)
}

pub fn png_from_data_url(data_url: &str) -> AppResult<Vec<u8>> {
    let Some((_, data)) = data_url.split_once(',') else {
        return Err(crate::error::AppError::msg("Invalid image data."));
    };
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|error| crate::error::AppError::msg(error.to_string()))
}
