use std::path::PathBuf;

use base64::Engine;
use serde::Serialize;

use crate::capture::encode_png_public;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeResult {
    pub preview_data_url: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub copied: bool,
}

pub fn load_image_preview(path: &str) -> AppResult<ComposeResult> {
    let image = image::open(path)?.to_rgba8();
    let png_bytes = if path.to_ascii_lowercase().ends_with(".png") {
        std::fs::read(path).or_else(|_| encode_png_public(&image))?
    } else {
        encode_png_public(&image)?
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(png_bytes);
    Ok(ComposeResult {
        preview_data_url: format!("data:image/png;base64,{encoded}"),
        width: image.width(),
        height: image.height(),
    })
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

pub fn png_from_data_url(data_url: &str) -> AppResult<Vec<u8>> {
    let Some((_, data)) = data_url.split_once(',') else {
        return Err(AppError::msg("Invalid image data."));
    };
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|error| AppError::msg(error.to_string()))
}
