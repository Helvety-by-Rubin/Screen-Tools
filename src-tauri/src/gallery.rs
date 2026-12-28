use std::collections::HashSet;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use image::imageops::FilterType;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ZonedDateTime};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::capture::{jpeg_bytes, jpeg_data_url_from_bytes};
use crate::error::{AppError, AppResult};
use crate::screen_video::mp4::read_info;
use crate::settings::{SettingsStore, resolve_save_folder};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryItem {
    pub path: String,
    pub file_name: String,
    pub modified_display: String,
    pub relative_age: String,
    pub modified_unix: i64,
    pub size_bytes: u64,
    /// Zero when the file header cannot be read.
    pub width: u32,
    pub height: u32,
    /// Written by the editor rather than captured from the screen.
    pub edited: bool,
    /// Only videos have a length.
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteOutcome {
    pub deleted: usize,
    /// Paths that are still on disk.
    pub failed: Vec<String>,
    pub error: Option<String>,
}

pub fn list_captures(
    app: &AppHandle,
    store: &SettingsStore,
    cache_dir: &Path,
) -> AppResult<Vec<GalleryItem>> {
    let folder = resolve_save_folder(app, &store.get());
    let mut items = Vec::new();
    if !folder.is_dir() {
        return Ok(items);
    }
    let now = ZonedDateTime::now();
    let mut thumbnails = HashSet::new();
    let read_dir = match std::fs::read_dir(&folder) {
        Ok(dir) => dir,
        Err(_) => return Ok(items),
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        let video = is_video(&path);
        if !video && !is_png(&path) {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        let modified = modified_time(&metadata);
        thumbnails.extend(thumbnail_cache_file(cache_dir, &path));
        let (width, height, duration_ms) = if video {
            let info = read_info(&path).unwrap_or_default();
            (info.width, info.height, Some(info.duration_ms))
        } else {
            let (width, height) = png_dimensions(&path).unwrap_or_default();
            (width, height, None)
        };
        items.push(GalleryItem {
            path: path.to_string_lossy().into_owned(),
            file_name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
            modified_display: display_time(modified, now.time_zone()),
            relative_age: relative_age(now.timestamp().duration_since(modified).as_secs()),
            modified_unix: modified.as_second(),
            size_bytes: metadata.len(),
            width,
            height,
            edited: path
                .file_stem()
                .is_some_and(|stem| !video && is_editor_export(&stem.to_string_lossy())),
            duration_ms,
        });
    }
    items.sort_by_key(|item| std::cmp::Reverse(item.modified_unix));
    prune_thumbnails(cache_dir, &thumbnails);
    Ok(items)
}

/// The start of 1970 when the time is unknown or out of range.
fn modified_time(metadata: &std::fs::Metadata) -> Timestamp {
    metadata
        .modified()
        .ok()
        .and_then(|modified| Timestamp::try_from(modified).ok())
        .unwrap_or(Timestamp::UNIX_EPOCH)
}

fn display_time(time: Timestamp, zone: &TimeZone) -> String {
    time.to_zoned_datetime(zone.clone())
        .strftime("%d.%m.%Y %H:%M")
        .to_string()
}

/// Removes the thumbnails of captures that were changed, renamed, or deleted.
fn prune_thumbnails(cache_dir: &Path, keep: &HashSet<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(cache_dir.join("thumbs")) else {
        return;
    };
    for path in entries.flatten().map(|entry| entry.path()) {
        if has_extension(&path, "jpg") && !keep.contains(&path) {
            let _ = std::fs::remove_file(path);
        }
    }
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

    let max_width = 520u32;
    let image = if is_video(source) {
        crate::screen_video::thumbnail(source, max_width)?
    } else {
        image::open(path)?.to_rgba8()
    };
    let (width, height) = image.dimensions();
    let resized = if width > max_width {
        let height = ((u64::from(height) * u64::from(max_width)) / u64::from(width.max(1))) as u32;
        image::imageops::resize(&image, max_width, height.max(1), FilterType::Triangle)
    } else {
        image
    };
    let bytes = jpeg_bytes(&resized, 70)?;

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

/// Deletes several captures at once: to the Recycle Bin on Windows, permanently elsewhere.
pub fn delete_captures(paths: &[String]) -> AppResult<DeleteOutcome> {
    let files: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    if files.iter().any(|file| !is_capture(file)) {
        return Err(AppError::msg("Only captures can be deleted."));
    }
    let existing: Vec<PathBuf> = files.into_iter().filter(|file| file.exists()).collect();
    if existing.is_empty() {
        return Ok(DeleteOutcome::default());
    }
    #[cfg(windows)]
    let result = trash_windows(&existing);
    #[cfg(not(windows))]
    let result = {
        // Tries every file and keeps the first error.
        let mut first = Ok(());
        for file in &existing {
            first = first.and(std::fs::remove_file(file));
        }
        first
    };

    let failed: Vec<String> = existing
        .iter()
        .filter(|file| file.exists())
        .map(|file| file.to_string_lossy().into_owned())
        .collect();
    Ok(DeleteOutcome {
        deleted: existing.len() - failed.len(),
        error: result
            .err()
            .filter(|_| !failed.is_empty())
            .map(|error| error.to_string()),
        failed,
    })
}

/// Renames a capture inside its folder and returns the new path.
pub fn rename_capture(path: &str, new_name: &str) -> AppResult<String> {
    let source = Path::new(path);
    let target = renamed_path(source, new_name)?;
    if target != source {
        // `rename` replaces an existing target, so look first. A change of case alone finds
        // the capture itself on a case-insensitive file system.
        let same_file = match (source.canonicalize(), target.canonicalize()) {
            (Ok(source), Ok(target)) => source == target,
            _ => false,
        };
        if target.exists() && !same_file {
            return Err(AppError::msg("A capture with this name already exists."));
        }
        std::fs::rename(source, &target)?;
    }
    Ok(target.to_string_lossy().into_owned())
}

fn renamed_path(source: &Path, new_name: &str) -> AppResult<PathBuf> {
    let extension = if is_png(source) {
        ".png"
    } else if is_video(source) {
        ".mp4"
    } else {
        return Err(AppError::msg("Only captures can be renamed."));
    };
    let name = new_name.trim();
    let stem = match name.char_indices().rev().nth(3) {
        Some((index, _)) if name[index..].eq_ignore_ascii_case(extension) => {
            name[..index].trim_end()
        }
        _ => name,
    };
    if stem.is_empty() {
        return Err(AppError::msg("Enter a name."));
    }
    let forbidden = |c: char| c.is_control() || r#"<>:"/\|?*"#.contains(c);
    if stem.contains(forbidden) || stem.starts_with('.') {
        return Err(AppError::msg(
            r#"A name cannot start with a dot or contain < > : " / \ | ? *"#,
        ));
    }
    Ok(source.with_file_name(format!("{stem}{extension}")))
}

#[cfg(windows)]
fn trash_windows(paths: &[PathBuf]) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::Shell::{
        FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        FOF_WANTNUKEWARNING, SHFILEOPSTRUCTW, SHFileOperationW,
    };
    use windows::core::PCWSTR;

    // The shell needs normalized absolute paths in a double-null-terminated list.
    let mut from: Vec<u16> = Vec::new();
    for path in paths {
        from.extend(std::path::absolute(path)?.as_os_str().encode_wide());
        from.push(0);
    }
    from.push(0);
    let mut operation = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        // Windows asks first when the file cannot be recycled and would be deleted for good.
        fFlags: (FOF_ALLOWUNDO
            | FOF_NOCONFIRMATION
            | FOF_NOERRORUI
            | FOF_SILENT
            | FOF_WANTNUKEWARNING)
            .0 as u16,
        ..Default::default()
    };
    // SAFETY: `operation` and the `from` buffer it points to outlive this synchronous call.
    let code = unsafe { SHFileOperationW(&mut operation) };
    if operation.fAnyOperationsAborted.as_bool() {
        Err(std::io::Error::other("The deletion was canceled."))
    } else if code != 0 {
        Err(std::io::Error::other(format!(
            "Could not move to the Recycle Bin ({code:#x})."
        )))
    } else {
        Ok(())
    }
}

pub fn emit_changed(app: &AppHandle) {
    let _ = app.emit("gallery-changed", ());
}

pub fn is_png(path: &Path) -> bool {
    has_extension(path, "png")
}

/// Videos are only recorded, and can only be shown, on Windows for now.
pub fn is_video(path: &Path) -> bool {
    cfg!(windows) && has_extension(path, "mp4")
}

fn is_capture(path: &Path) -> bool {
    is_png(path) || is_video(path)
}

fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
}

/// Reads the size from the PNG header without decoding the image.
fn png_dimensions(path: &Path) -> Option<(u32, u32)> {
    let mut header = [0u8; 24];
    std::fs::File::open(path)
        .ok()?
        .read_exact(&mut header)
        .ok()?;
    if !header.starts_with(b"\x89PNG\r\n\x1a\n") || &header[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes(header[16..20].try_into().ok()?);
    let height = u32::from_be_bytes(header[20..24].try_into().ok()?);
    Some((width, height))
}

/// True for the names the editor gives its exports, including a `_2` style counter.
fn is_editor_export(stem: &str) -> bool {
    let base = match stem.rsplit_once('_') {
        Some((base, counter))
            if !counter.is_empty() && counter.bytes().all(|b| b.is_ascii_digit()) =>
        {
            base
        }
        _ => stem,
    };
    ["_edited", "_crop", "_resized"]
        .iter()
        .any(|suffix| base.ends_with(suffix))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_editor_exports() {
        assert!(is_editor_export("a-HelvetyScreenshot_edited"));
        assert!(is_editor_export("a-HelvetyScreenshot_crop_resized_2"));
        assert!(is_editor_export("261223_204512_edited"));
        assert!(is_editor_export("261223_204512_1_crop_2"));
        assert!(!is_editor_export("261223_204512"));
        assert!(!is_editor_export("261223_204512_1"));
        assert!(!is_editor_export("260310_1200_00_123-HelvetyScreenshot"));
        assert!(!is_editor_export("260310_1200_00_123-HelvetyScreenshot_1"));
    }

    #[test]
    fn reads_dimensions_from_the_header() {
        let dir = tempfile::tempdir().unwrap();
        let png = dir.path().join("a.png");
        image::RgbaImage::new(7, 3).save(&png).unwrap();
        assert_eq!(png_dimensions(&png), Some((7, 3)));
        let broken = dir.path().join("b.png");
        std::fs::write(&broken, [0u8; 40]).unwrap();
        assert_eq!(png_dimensions(&broken), None);
    }

    #[test]
    fn times_are_local_and_any_file_time_is_accepted() {
        assert!(TimeZone::try_system().is_ok());
        let zurich = TimeZone::get("Europe/Zurich").unwrap();
        let summer = Timestamp::from_second(1_782_050_400).unwrap();
        assert_eq!(display_time(summer, &zurich), "21.06.2026 16:00");

        let dir = tempfile::tempdir().unwrap();
        let file = std::fs::File::create(dir.path().join("a.png")).unwrap();
        let year_12000 = UNIX_EPOCH + std::time::Duration::from_secs(316_500_000_000);
        file.set_modified(year_12000).unwrap();
        let time = modified_time(&file.metadata().unwrap());
        assert_eq!(time, Timestamp::UNIX_EPOCH);
    }

    #[test]
    fn pruning_keeps_only_current_thumbnails() {
        let dir = tempfile::tempdir().unwrap();
        let thumbs = dir.path().join("thumbs");
        std::fs::create_dir(&thumbs).unwrap();
        let (current, old) = (thumbs.join("a.jpg"), thumbs.join("b.jpg"));
        std::fs::write(&current, "").unwrap();
        std::fs::write(&old, "").unwrap();
        prune_thumbnails(dir.path(), &HashSet::from([current.clone()]));
        assert!(current.exists() && !old.exists());
    }

    #[test]
    fn rename_validates_the_name() {
        let source = Path::new("captures").join("old.png");
        let expected = Path::new("captures").join("new.png");
        assert_eq!(renamed_path(&source, " new ").unwrap(), expected);
        assert_eq!(renamed_path(&source, "new.PNG").unwrap(), expected);
        assert_eq!(
            renamed_path(&source, "über").unwrap(),
            Path::new("captures").join("über.png")
        );
        for bad in ["", "  ", ".png", "../up", "a\\b", "a:b", "what?"] {
            assert!(renamed_path(&source, bad).is_err(), "{bad:?}");
        }
        assert!(renamed_path(Path::new("notes.txt"), "new").is_err());
        for name in ["new", "new.mp4"] {
            assert_eq!(
                renamed_path(Path::new("old.mp4"), name).unwrap(),
                Path::new("new.mp4")
            );
        }
    }

    #[test]
    fn rename_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("a.png"), dir.path().join("b.png"));
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        assert!(rename_capture(&a.to_string_lossy(), "b").is_err());
        assert_eq!(std::fs::read(&b).unwrap(), b"b");
        let renamed = rename_capture(&a.to_string_lossy(), "A").unwrap();
        assert!(renamed.ends_with("A.png"));
        assert_eq!(std::fs::read(renamed).unwrap(), b"a");
    }

    #[test]
    fn delete_rejects_other_files_and_skips_missing_ones() {
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("a.txt");
        std::fs::write(&text, "keep").unwrap();
        assert!(delete_captures(&[text.to_string_lossy().into_owned()]).is_err());
        assert!(text.exists());
        let missing = dir.path().join("gone.png").to_string_lossy().into_owned();
        let outcome = delete_captures(&[missing]).unwrap();
        assert_eq!((outcome.deleted, outcome.failed.len()), (0, 0));
    }
}
