use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Local};
use image::imageops::FilterType;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::capture::{jpeg_bytes_public, jpeg_data_url_from_bytes};
use crate::error::{AppError, AppResult};
use crate::settings::{SettingsStore, resolve_save_folder};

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

pub fn list_captures(app: &AppHandle, store: &SettingsStore) -> AppResult<Vec<GalleryItem>> {
    let folder = resolve_save_folder(app, &store.get());
    let mut items = Vec::new();
    if !folder.is_dir() {
        return Ok(items);
    }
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

pub fn thumbnail_data_url(path: &str, cache_dir: &Path) -> AppResult<String> {
    let source = Path::new(path);
    let cache_file = thumbnail_cache_file(cache_dir, source);
    let cached = cache_file
        .as_ref()
        .and_then(|cache_file| std::fs::read(cache_file).ok());
    if let Some(bytes) = cached {
        return Ok(jpeg_data_url_from_bytes(&bytes));
    }

    let image = image::open(path)?.to_rgba8();
    let (width, height) = image.dimensions();
    let max_width = 520u32;
    let resized = if width > max_width {
        let height = ((u64::from(height) * u64::from(max_width)) / u64::from(width.max(1))) as u32;
        image::imageops::resize(&image, max_width, height.max(1), FilterType::Triangle)
    } else {
        image
    };
    let bytes = jpeg_bytes_public(&resized, 70)?;

    let parent = cache_file
        .as_ref()
        .and_then(|cache_file| cache_file.parent());
    if let (Some(cache_file), Some(parent)) = (&cache_file, parent) {
        let _ = std::fs::create_dir_all(parent);
        let tmp = cache_file.with_extension(format!(
            "tmp{}",
            CACHE_WRITE_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        if std::fs::write(&tmp, &bytes).is_ok() && std::fs::rename(&tmp, cache_file).is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
    }

    Ok(jpeg_data_url_from_bytes(&bytes))
}

static CACHE_WRITE_COUNTER: AtomicU64 = AtomicU64::new(0);

fn thumbnail_cache_file(cache_dir: &Path, source: &Path) -> Option<PathBuf> {
    let metadata = std::fs::metadata(source).ok()?;
    let modified = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    let mut hasher = DefaultHasher::new();
    source.to_string_lossy().hash(&mut hasher);
    modified.as_nanos().hash(&mut hasher);
    metadata.len().hash(&mut hasher);
    Some(
        cache_dir
            .join("thumbs")
            .join(format!("{:016x}.jpg", hasher.finish())),
    )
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
    use windows::Win32::UI::Shell::{
        FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW,
        SHFileOperationW,
    };
    use windows::core::PCWSTR;

    // The shell needs a normalized absolute path in a double-null-terminated list.
    let from: Vec<u16> = std::path::absolute(path)?
        .as_os_str()
        .encode_wide()
        .chain([0, 0])
        .collect();
    let mut operation = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT).0 as u16,
        ..Default::default()
    };
    // SAFETY: `operation` and the `from` buffer it points to outlive this synchronous call.
    let code = unsafe { SHFileOperationW(&mut operation) };
    if code == 0 && !operation.fAnyOperationsAborted.as_bool() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!(
            "recycle bin delete failed ({code:#x})"
        )))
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
