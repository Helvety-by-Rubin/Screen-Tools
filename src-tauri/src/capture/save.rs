use std::path::{Path, PathBuf};

use chrono::Local;

use crate::error::AppResult;

/// Saves a new capture named after the current time, such as `261223_204512.png`.
pub fn write_png_unique(folder: &Path, png: &[u8]) -> AppResult<PathBuf> {
    write_named_png(folder, &time_stem(), png)
}

/// A free path for a new capture, named after the current time.
pub fn new_capture_path(folder: &Path, extension: &str) -> PathBuf {
    free_path(folder, &time_stem(), extension)
}

fn time_stem() -> String {
    Local::now().format("%y%m%d_%H%M%S").to_string()
}

fn free_path(folder: &Path, stem: &str, extension: &str) -> PathBuf {
    let mut path = folder.join(format!("{stem}.{extension}"));
    let mut suffix = 1;
    while path.exists() {
        path = folder.join(format!("{stem}_{suffix}.{extension}"));
        suffix += 1;
    }
    path
}

/// Adds a `_1` style counter when the name is already taken.
pub fn write_named_png(folder: &Path, stem: &str, png: &[u8]) -> AppResult<PathBuf> {
    crate::portable::ensure_dir(folder)?;
    let path = free_path(folder, stem, "png");
    replace_png(&path, png)?;
    Ok(path)
}

/// Writes through a temporary file, so a failed write keeps an existing image intact.
pub fn replace_png(path: &Path, png: &[u8]) -> AppResult<()> {
    let temp = path.with_extension("png.tmp");
    if let Err(error) = std::fs::write(&temp, png).and_then(|()| std::fs::rename(&temp, path)) {
        let _ = std::fs::remove_file(&temp);
        return Err(error.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_taken_name_gets_a_counter() {
        let dir = tempfile::tempdir().unwrap();
        let names: Vec<String> = ["a", "b", "c"]
            .iter()
            .map(|png| {
                let path = write_named_png(dir.path(), "261223_204512", png.as_bytes()).unwrap();
                assert_eq!(std::fs::read(&path).unwrap(), png.as_bytes());
                path.file_name().unwrap().to_string_lossy().into_owned()
            })
            .collect();
        assert_eq!(
            names,
            [
                "261223_204512.png",
                "261223_204512_1.png",
                "261223_204512_2.png"
            ]
        );
    }

    #[test]
    fn captures_are_named_after_the_time() {
        let dir = tempfile::tempdir().unwrap();
        let path = write_png_unique(dir.path(), b"png").unwrap();
        let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
        assert!(chrono::NaiveDateTime::parse_from_str(&stem, "%y%m%d_%H%M%S").is_ok());
    }
}
