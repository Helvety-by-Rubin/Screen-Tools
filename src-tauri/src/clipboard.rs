use arboard::{Clipboard, ImageData};

use crate::error::{AppError, AppResult};

pub fn copy_png(png: &[u8]) -> AppResult<()> {
    let image = image::load_from_memory(png)?.to_rgba8();
    let mut clipboard = Clipboard::new().map_err(|error| AppError::msg(error.to_string()))?;
    let data = ImageData {
        width: image.width() as usize,
        height: image.height() as usize,
        bytes: image.into_raw().into(),
    };
    clipboard
        .set_image(data)
        .map_err(|error| AppError::msg(error.to_string()))
}

pub fn copy_png_file(path: &str) -> AppResult<()> {
    let bytes = std::fs::read(path)?;
    copy_png(&bytes)
}

pub fn copy_text(text: &str) -> AppResult<()> {
    let mut clipboard = Clipboard::new().map_err(|error| AppError::msg(error.to_string()))?;
    clipboard
        .set_text(text)
        .map_err(|error| AppError::msg(error.to_string()))
}

pub fn copy_files(paths: &[String]) -> AppResult<()> {
    let mut clipboard = Clipboard::new().map_err(|error| AppError::msg(error.to_string()))?;
    clipboard
        .set()
        .file_list(paths)
        .map_err(|error| AppError::msg(error.to_string()))
}
