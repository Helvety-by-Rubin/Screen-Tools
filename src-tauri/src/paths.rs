use std::path::PathBuf;

use tauri::{AppHandle, Manager, path::BaseDirectory};

use crate::portable::{ensure_dir, portable_data_dir};

pub const DEFAULT_CAPTURES_FOLDER_NAME: &str = "Helvety Screen Tools";

pub struct AppPaths {
    pub config_dir: PathBuf,
    pub log_dir: PathBuf,
    pub cache_dir: PathBuf,
}

impl AppPaths {
    pub fn resolve(app: &AppHandle) -> Result<Self, crate::error::AppError> {
        if let Some(data_dir) = portable_data_dir() {
            let config_dir = data_dir.join("config");
            let log_dir = data_dir.join("logs");
            let cache_dir = data_dir.join("cache");
            ensure_dir(&config_dir)?;
            ensure_dir(&log_dir)?;
            ensure_dir(&cache_dir)?;
            return Ok(Self {
                config_dir,
                log_dir,
                cache_dir,
            });
        }

        let config_dir = app.path().app_config_dir()?;
        let log_dir = app.path().app_log_dir()?;
        let cache_dir = app.path().resolve("cache", BaseDirectory::AppCache)?;
        ensure_dir(&config_dir)?;
        ensure_dir(&log_dir)?;
        ensure_dir(&cache_dir)?;
        Ok(Self {
            config_dir,
            log_dir,
            cache_dir,
        })
    }

    pub fn settings_file(&self) -> PathBuf {
        self.config_dir.join("settings.json")
    }

    pub fn window_state_file(&self) -> PathBuf {
        self.config_dir.join("window-state.json")
    }

    pub fn show_after_update_file(&self) -> PathBuf {
        self.config_dir.join("show-after-update")
    }

    /// Exists while Live Cursor has replaced the system cursors.
    pub fn live_cursor_marker_file(&self) -> PathBuf {
        self.config_dir.join("live-cursor-on")
    }

    pub fn log_file(&self) -> PathBuf {
        self.log_dir.join("app.log")
    }
}

/// Resolves the default screenshots folder using OS-native directory APIs via
/// Tauri's `PathResolver`:
/// - Portable installs: `<exe_dir>/data/captures`
/// - Normal installs:
///   1. `<Pictures>/Helvety Screen Tools` (`FOLDERID_Pictures` on Windows,
///      `~/Pictures` on macOS, `XDG_PICTURES_DIR` on Linux)
///   2. `<Home>/Pictures/Helvety Screen Tools` (minimal Linux without XDG user-dirs)
///   3. `<AppLocalData>/captures` (always persistent across reboots; never `/tmp`)
pub fn default_save_folder(app: &AppHandle) -> PathBuf {
    resolve_default_save_folder(
        portable_data_dir(),
        app.path().picture_dir().ok(),
        app.path().home_dir().ok(),
        app.path().app_local_data_dir().ok(),
    )
}

fn resolve_default_save_folder(
    portable_data: Option<PathBuf>,
    picture_dir: Option<PathBuf>,
    home_dir: Option<PathBuf>,
    app_local_data_dir: Option<PathBuf>,
) -> PathBuf {
    if let Some(data_dir) = portable_data {
        return data_dir.join("captures");
    }
    if let Some(pictures) = picture_dir {
        return pictures.join(DEFAULT_CAPTURES_FOLDER_NAME);
    }
    if let Some(home) = home_dir {
        return home.join("Pictures").join(DEFAULT_CAPTURES_FOLDER_NAME);
    }
    if let Some(local_data) = app_local_data_dir {
        return local_data.join("captures");
    }
    PathBuf::from(DEFAULT_CAPTURES_FOLDER_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_portable_data_dir() {
        let dir = resolve_default_save_folder(
            Some(PathBuf::from("/portable/data")),
            Some(PathBuf::from("/home/user/Pictures")),
            Some(PathBuf::from("/home/user")),
            Some(PathBuf::from("/home/user/.local/share/app")),
        );
        assert_eq!(dir, PathBuf::from("/portable/data/captures"));
    }

    #[test]
    fn uses_picture_dir_when_available() {
        let dir = resolve_default_save_folder(
            None,
            Some(PathBuf::from("/home/user/Bilder")),
            Some(PathBuf::from("/home/user")),
            Some(PathBuf::from("/home/user/.local/share/app")),
        );
        assert_eq!(dir, PathBuf::from("/home/user/Bilder/Helvety Screen Tools"));
    }

    #[test]
    fn falls_back_to_home_pictures_when_picture_dir_missing() {
        let dir = resolve_default_save_folder(
            None,
            None,
            Some(PathBuf::from("/home/user")),
            Some(PathBuf::from("/home/user/.local/share/app")),
        );
        assert_eq!(
            dir,
            PathBuf::from("/home/user/Pictures/Helvety Screen Tools")
        );
    }

    #[test]
    fn falls_back_to_app_local_data_when_home_missing() {
        let dir =
            resolve_default_save_folder(None, None, None, Some(PathBuf::from("/var/lib/app")));
        assert_eq!(dir, PathBuf::from("/var/lib/app/captures"));
    }
}
