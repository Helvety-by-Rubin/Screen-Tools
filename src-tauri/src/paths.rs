use std::path::PathBuf;

use tauri::{AppHandle, Manager, path::BaseDirectory};

use crate::portable::{ensure_dir, portable_data_dir};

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

    pub fn log_file(&self) -> PathBuf {
        self.log_dir.join("app.log")
    }
}
