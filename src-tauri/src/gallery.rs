use std::path::{Path, PathBuf};
use std::time::SystemTime;

use chrono::{DateTime, Local};
use image::imageops::FilterType;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::capture::jpeg_data_url_public;
use crate::error::{AppError, AppResult};
use crate::settings::{SettingsStore, effective_save_folder};

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GallerySection {
    Today,
    Yesterday,
    LastWeek,
    Older,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryItem {
    pub path: String,
    pub file_name: String,
    pub modified_display: String,
    pub relative_age: String,
    pub section: GallerySection,
    pub modified_unix: i64,
}

pub fn list_captures(store: &SettingsStore) -> AppResult<Vec<GalleryItem>> {
    let folder = effective_save_folder(&store.get())?;
    let mut items = Vec::new();
    let now = Local::now();
    let read_dir = match std::fs::read_dir(&folder) {
        Ok(dir) => dir,
        Err(_) => return Ok(items),
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        if !is_png(&path) {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        let datetime = DateTime::<Local>::from(modified);
        let age = now.signed_duration_since(datetime);
        items.push(GalleryItem {
            path: path.to_string_lossy().into_owned(),
            file_name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
            modified_display: datetime.format("%d.%m.%Y %H:%M").to_string(),
            relative_age: relative_age(age.num_seconds()),
            section: section_for(age.num_hours()),
            modified_unix: datetime.timestamp(),
        });
    }
    items.sort_by_key(|item| std::cmp::Reverse(item.modified_unix));
    Ok(items)
}

pub fn thumbnail_data_url(path: &str) -> AppResult<String> {
    let image = image::open(path)?.to_rgba8();
    let (width, height) = image.dimensions();
    let max_width = 520u32;
    let resized = if width > max_width {
        let height = ((u64::from(height) * u64::from(max_width)) / u64::from(width.max(1))) as u32;
        image::imageops::resize(&image, max_width, height.max(1), FilterType::Triangle)
    } else {
        image
    };
    jpeg_data_url_public(&resized, 70)
}

pub fn delete_capture(path: &str) -> AppResult<()> {
    let file = PathBuf::from(path);
    if file
        .extension()
        .and_then(|ext| ext.to_str())
        .is_none_or(|ext| !ext.eq_ignore_ascii_case("png"))
    {
        return Err(AppError::msg("Only PNG captures can be deleted."));
    }
    if !file.exists() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        if trash_windows(&file).is_ok() {
            return Ok(());
        }
    }
    std::fs::remove_file(file)?;
    Ok(())
}

#[cfg(windows)]
fn trash_windows(path: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use std::process::Command;
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let quoted = path.to_string_lossy().replace('\'', "''");
    let status = Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            &format!("Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('{quoted}', 'OnlyErrorDialogs', 'SendToRecycleBin')"),
        ])
        .status()?;
    if status.success() {
        let _ = wide;
        Ok(())
    } else {
        Err(std::io::Error::other("recycle bin delete failed"))
    }
}

pub fn emit_changed(app: &AppHandle) {
    let _ = app.emit("gallery-changed", ());
}

fn is_png(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
}

fn section_for(age_hours: i64) -> GallerySection {
    if age_hours < 24 {
        GallerySection::Today
    } else if age_hours < 48 {
        GallerySection::Yesterday
    } else if age_hours < 24 * 7 {
        GallerySection::LastWeek
    } else {
        GallerySection::Older
    }
}

fn relative_age(seconds: i64) -> String {
    if seconds < 60 {
        "just now".into()
    } else if seconds < 3600 {
        format!("{} min ago", seconds / 60)
    } else if seconds < 86_400 {
        format!("{} h ago", seconds / 3600)
    } else {
        format!("{} d ago", seconds / 86_400)
    }
}
