use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{AppError, AppResult};
use crate::overlay::ActiveOverlay;
use crate::paths::AppPaths;
use crate::settings::SettingsStore;

const STARTUP_DELAY: Duration = Duration::from_secs(10);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const RETRY_INTERVAL: Duration = Duration::from_secs(15 * 60);
const NETWORK_TIMEOUT: Duration = Duration::from_secs(30);
const EDITOR_CLOSE_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum UpdateStatus {
    Idle,
    /// `manual` is set when this install cannot replace itself and the user has
    /// to download the new version.
    Available {
        version: String,
        manual: bool,
    },
    Downloading {
        version: String,
        percent: Option<u8>,
    },
    /// Downloaded and verified, but not installed yet.
    Ready {
        version: String,
    },
    Installing {
        version: String,
    },
}

impl UpdateStatus {
    /// True once the user has started an update, so a check must not replace it.
    fn in_progress(&self) -> bool {
        matches!(
            self,
            Self::Downloading { .. } | Self::Ready { .. } | Self::Installing { .. }
        )
    }
}

struct Inner {
    status: UpdateStatus,
    update: Option<Update>,
    package: Option<Arc<Vec<u8>>>,
}

pub struct UpdateState {
    inner: Mutex<Inner>,
}

impl UpdateState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                status: UpdateStatus::Idle,
                update: None,
                package: None,
            }),
        }
    }

    pub fn status(&self) -> UpdateStatus {
        self.inner.lock().status.clone()
    }
}

fn set_status(app: &AppHandle, status: UpdateStatus) {
    app.state::<UpdateState>().inner.lock().status = status.clone();
    let _ = app.emit("update-status", status);
}

/// Checks for updates shortly after launch and then periodically, unless the
/// user turned automatic checks off or the Microsoft Store updates the app.
pub fn start_background_checks(app: &AppHandle) {
    if crate::store::is_store_install() {
        return;
    }
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("update-check".to_string())
        .spawn(move || {
            std::thread::sleep(STARTUP_DELAY);
            loop {
                let enabled = app.state::<SettingsStore>().get().check_for_updates;
                let failed = enabled && tauri::async_runtime::block_on(check(&app)).is_err();
                std::thread::sleep(if failed {
                    RETRY_INTERVAL
                } else {
                    CHECK_INTERVAL
                });
            }
        });
    if let Err(error) = spawned {
        log::warn!("Could not start the update check: {error}");
    }
}

pub async fn check(app: &AppHandle) -> AppResult<UpdateStatus> {
    if crate::store::is_store_install() {
        return Ok(UpdateStatus::Idle);
    }
    let current = app.state::<UpdateState>().status();
    if current.in_progress() {
        return Ok(current);
    }

    let found = find_update(app).await.map_err(|error| {
        log::warn!("Update check failed: {error}");
        AppError::msg("Could not check for updates. Try again later.")
    })?;

    let status = {
        let state = app.state::<UpdateState>();
        let mut inner = state.inner.lock();
        if inner.status.in_progress() {
            return Ok(inner.status.clone());
        }
        inner.status = match &found {
            Some(update) => UpdateStatus::Available {
                version: update.version.clone(),
                manual: !can_self_update(app),
            },
            None => UpdateStatus::Idle,
        };
        inner.update = found;
        inner.status.clone()
    };
    let _ = app.emit("update-status", status.clone());
    Ok(status)
}

async fn find_update(app: &AppHandle) -> tauri_plugin_updater::Result<Option<Update>> {
    app.updater_builder()
        .configure_client(|client| {
            client
                .connect_timeout(NETWORK_TIMEOUT)
                .read_timeout(NETWORK_TIMEOUT)
        })
        .build()?
        .check()
        .await
}

/// Portable copies have no installer to run, development builds are not
/// installed, and on Linux only the AppImage can be replaced in place.
fn can_self_update(app: &AppHandle) -> bool {
    if tauri::is_dev() || crate::portable::is_portable() {
        return false;
    }
    #[cfg(target_os = "linux")]
    return app.env().appimage.is_some();
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        true
    }
}

/// Downloads the available update if needed, then installs it and restarts.
/// A downloaded update is kept, so a blocked restart can be retried.
pub async fn install(app: &AppHandle) -> AppResult<()> {
    let (update, package) = {
        let state = app.state::<UpdateState>();
        let mut inner = state.inner.lock();
        let update = inner
            .update
            .clone()
            .ok_or_else(|| AppError::msg("No update is available."))?;
        let version = update.version.clone();
        match &inner.status {
            UpdateStatus::Available { manual: false, .. } => {
                inner.status = UpdateStatus::Downloading {
                    version,
                    percent: None,
                };
            }
            UpdateStatus::Ready { .. } => inner.status = UpdateStatus::Installing { version },
            UpdateStatus::Available { manual: true, .. } => {
                return Err(AppError::msg(
                    "This copy cannot update itself. Download the new version instead.",
                ));
            }
            _ => return Ok(()),
        }
        (update, inner.package.clone())
    };
    let _ = app.emit("update-status", app.state::<UpdateState>().status());

    let package = match package {
        Some(package) => package,
        None => download(app, &update).await?,
    };

    let worker = app.clone();
    let version = update.version.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        install_package(&worker, &update, package.as_slice())
    })
    .await
    .unwrap_or_else(|error| Err(AppError::Tauri(error)));

    if result.is_err() {
        set_status(app, UpdateStatus::Ready { version });
    }
    result
}

async fn download(app: &AppHandle, update: &Update) -> AppResult<Arc<Vec<u8>>> {
    let version = update.version.clone();
    let mut received = 0u64;
    let mut shown = None;
    let result = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let percent = download_percent(received, total);
                if percent != shown {
                    shown = percent;
                    set_status(
                        app,
                        UpdateStatus::Downloading {
                            version: version.clone(),
                            percent,
                        },
                    );
                }
            },
            || {},
        )
        .await;

    match result {
        Ok(bytes) => {
            let package = Arc::new(bytes);
            app.state::<UpdateState>().inner.lock().package = Some(package.clone());
            set_status(
                app,
                UpdateStatus::Installing {
                    version: update.version.clone(),
                },
            );
            Ok(package)
        }
        Err(error) => {
            log::error!("Update download failed: {error}");
            set_status(
                app,
                UpdateStatus::Available {
                    version: update.version.clone(),
                    manual: false,
                },
            );
            Err(AppError::msg("Could not download the update. Try again."))
        }
    }
}

fn download_percent(received: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|total| *total > 0)?;
    u8::try_from(received.saturating_mul(100) / total)
        .ok()
        .map(|percent| percent.min(100))
}

/// Exits the process on Windows, where the installer restarts the app.
fn install_package(app: &AppHandle, update: &Update, package: &[u8]) -> AppResult<()> {
    close_editors(app)?;
    if app.state::<ActiveOverlay>().is_active() {
        return Err(AppError::msg(
            "Finish the current screenshot, recording, or Live Draw session, then restart to update.",
        ));
    }

    log::info!("Installing update {}.", update.version);
    let marker = show_marker(app);
    if let Some(marker) = &marker
        && let Err(error) = std::fs::write(marker, "")
    {
        log::warn!("Could not write the update marker: {error}");
    }
    // The installer ends the process without the usual exit event.
    crate::live_cursor::shut_down(app);
    if let Err(error) = update.install(package) {
        log::error!("Update installation failed: {error}");
        crate::live_cursor::show_state(app, false);
        if let Some(marker) = &marker {
            let _ = std::fs::remove_file(marker);
        }
        return Err(AppError::msg("Could not install the update."));
    }
    app.request_restart();
    Ok(())
}

/// Closes editors the normal way, so one with unsaved edits asks the user first
/// and stays open.
fn close_editors(app: &AppHandle) -> AppResult<()> {
    for editor in editor_windows(app) {
        let _ = editor.close();
    }
    let deadline = Instant::now() + EDITOR_CLOSE_TIMEOUT;
    loop {
        let open = editor_windows(app);
        let Some(editor) = open.first() else {
            return Ok(());
        };
        if Instant::now() >= deadline {
            let _ = editor.unminimize();
            let _ = editor.set_focus();
            return Err(AppError::msg(
                "Save or close the open editor, then restart to update.",
            ));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn editor_windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| label.starts_with("editor-"))
        .map(|(_, window)| window)
        .collect()
}

fn show_marker(app: &AppHandle) -> Option<PathBuf> {
    let paths = app.try_state::<std::sync::Mutex<AppPaths>>()?;
    let paths = paths.lock().ok()?;
    Some(paths.show_after_update_file())
}

/// True once after an update. The restarted app inherits `--startup` when the
/// updated one was launched at sign-in, and would otherwise stay in the tray.
pub fn take_show_marker(paths: &AppPaths) -> bool {
    std::fs::remove_file(paths.show_after_update_file()).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_needs_a_known_size() {
        assert_eq!(download_percent(10, None), None);
        assert_eq!(download_percent(10, Some(0)), None);
    }

    #[test]
    fn percent_is_rounded_down_and_capped() {
        assert_eq!(download_percent(0, Some(300)), Some(0));
        assert_eq!(download_percent(299, Some(300)), Some(99));
        assert_eq!(download_percent(300, Some(300)), Some(100));
        assert_eq!(download_percent(310, Some(300)), Some(100));
    }

    #[test]
    fn checks_do_not_replace_a_started_update() {
        let version = "1.0.0".to_string();
        assert!(!UpdateStatus::Idle.in_progress());
        assert!(
            !UpdateStatus::Available {
                version: version.clone(),
                manual: false
            }
            .in_progress()
        );
        assert!(UpdateStatus::Ready { version }.in_progress());
    }

    #[test]
    fn status_matches_the_frontend_shape() {
        let status = UpdateStatus::Available {
            version: "1.0.0".to_string(),
            manual: true,
        };
        assert_eq!(
            serde_json::to_value(status).expect("serialize"),
            serde_json::json!({ "state": "available", "version": "1.0.0", "manual": true })
        );
    }

    #[test]
    fn show_marker_is_consumed_once() {
        let root = tempfile::tempdir().expect("tempdir");
        let paths = AppPaths {
            config_dir: root.path().to_path_buf(),
            log_dir: root.path().to_path_buf(),
            cache_dir: root.path().to_path_buf(),
        };
        assert!(!take_show_marker(&paths));
        std::fs::write(paths.show_after_update_file(), "").expect("write marker");
        assert!(take_show_marker(&paths));
        assert!(!take_show_marker(&paths));
    }
}
