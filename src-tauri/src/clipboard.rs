use arboard::{Clipboard, ImageData};
use image::RgbaImage;
use parking_lot::Mutex;

use crate::error::{AppError, AppResult};

/// Stays open while the app runs, since the content belongs to this process on Linux.
static CLIPBOARD: Mutex<Option<Clipboard>> = Mutex::new(None);

fn with_clipboard(
    action: impl FnOnce(&mut Clipboard) -> Result<(), arboard::Error>,
) -> AppResult<()> {
    let mut clipboard = CLIPBOARD.lock();
    let result = match clipboard.as_mut() {
        Some(open) => action(open),
        None => Clipboard::new().and_then(|open| action(clipboard.insert(open))),
    };
    result.map_err(|error| AppError::msg(error.to_string()))
}

/// Hands the content over before the process ends.
pub fn shut_down() {
    *CLIPBOARD.lock() = None;
}

pub fn copy_image(image: RgbaImage) -> AppResult<()> {
    let data = ImageData {
        width: image.width() as usize,
        height: image.height() as usize,
        bytes: image.into_raw().into(),
    };
    with_clipboard(|clipboard| clipboard.set_image(data))
}

pub fn copy_png(png: &[u8]) -> AppResult<()> {
    copy_image(image::load_from_memory(png)?.to_rgba8())
}

pub fn copy_png_file(path: &str) -> AppResult<()> {
    let bytes = std::fs::read(path)?;
    copy_png(&bytes)
}

pub fn copy_text(text: &str) -> AppResult<()> {
    with_clipboard(|clipboard| clipboard.set_text(text))
}

pub fn copy_files(paths: &[String]) -> AppResult<()> {
    with_clipboard(|clipboard| clipboard.set().file_list(paths))
}
