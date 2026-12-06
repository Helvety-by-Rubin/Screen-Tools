use std::path::{Path, PathBuf};

use chrono::Local;

use crate::error::AppResult;

pub fn write_png_unique(folder: &Path, png: &[u8]) -> AppResult<PathBuf> {
    crate::portable::ensure_dir(folder)?;
    let stamp = Local::now().format("%y%m%d_%H%M_%S_%3f");
    let stem = format!("{stamp}-HelvetyScreenshot");
    let mut path = folder.join(format!("{stem}.png"));
    let mut suffix = 1;
    while path.exists() {
        path = folder.join(format!("{stem}_{suffix}.png"));
        suffix += 1;
    }
    let temp = path.with_extension("png.tmp");
    std::fs::write(&temp, png)?;
    if let Err(error) = std::fs::rename(&temp, &path) {
        let _ = std::fs::remove_file(&temp);
        return Err(error.into());
    }
    Ok(path)
}

pub fn write_named_png(folder: &Path, stem: &str, png: &[u8]) -> AppResult<PathBuf> {
    crate::portable::ensure_dir(folder)?;
    let mut path = folder.join(format!("{stem}.png"));
    let mut suffix = 1;
    while path.exists() {
        path = folder.join(format!("{stem}_{suffix}.png"));
        suffix += 1;
    }
    let temp = path.with_extension("png.tmp");
    std::fs::write(&temp, png)?;
    if let Err(error) = std::fs::rename(&temp, &path) {
        let _ = std::fs::remove_file(&temp);
        return Err(error.into());
    }
    Ok(path)
}
