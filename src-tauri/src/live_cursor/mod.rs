//! Live Cursor: a larger, animated cursor with a glow and effects for clicks and scrolling. Unlike a screenshot or
//! Live Draw it stays on while other apps are used, so it does not count as an active overlay.

#[cfg(windows)]
mod chrome;
#[cfg(windows)]
mod clicks;
#[cfg(windows)]
mod effects;
#[cfg(windows)]
mod layer;
#[cfg(windows)]
mod shapes;
#[cfg(windows)]
mod system_cursors;
#[cfg(windows)]
mod tail;
#[cfg(windows)]
mod worker;

use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppResult;
use crate::settings::AppSettings;

#[cfg(windows)]
pub struct LiveCursor {
    worker: parking_lot::Mutex<Option<worker::Worker>>,
}

#[cfg(windows)]
impl LiveCursor {
    pub fn new() -> Self {
        Self {
            worker: parking_lot::Mutex::new(None),
        }
    }

    pub fn is_on(&self) -> bool {
        self.worker.lock().is_some()
    }

    /// Returns whether Live Cursor is on afterwards.
    fn toggle(&self, app: &AppHandle) -> AppResult<bool> {
        let mut worker = self.worker.lock();
        if let Some(running) = worker.take() {
            running.stop();
            clear_marker(app);
            return Ok(false);
        }
        let settings = app.state::<crate::settings::SettingsStore>().get();
        // Written first, so the cursors are restored even if the app is killed right away.
        write_marker(app);
        match worker::Worker::start(&settings) {
            Ok(started) => {
                // Starts to show once the screenshot or Live Draw ends. A recording shows it.
                if app.state::<crate::overlay::ActiveOverlay>().is_active()
                    && !crate::screen_video::is_on(app)
                {
                    started.suspend();
                }
                *worker = Some(started);
                Ok(true)
            }
            Err(error) => {
                clear_marker(app);
                Err(error)
            }
        }
    }

    fn with_worker(&self, action: impl FnOnce(&worker::Worker)) {
        if let Some(worker) = self.worker.lock().as_ref() {
            action(worker);
        }
    }
}

#[cfg(not(windows))]
pub struct LiveCursor;

#[cfg(not(windows))]
impl LiveCursor {
    pub fn new() -> Self {
        Self
    }

    pub fn is_on(&self) -> bool {
        false
    }

    fn toggle(&self, _app: &AppHandle) -> AppResult<bool> {
        Err(crate::error::AppError::msg(
            "Live Cursor is only available on Windows for now.",
        ))
    }
}

pub fn toggle(app: &AppHandle) -> AppResult<()> {
    // The lock is released here: the tray waits for the main thread, which may be using it.
    let on = app.state::<LiveCursor>().toggle(app)?;
    show_state(app, on);
    Ok(())
}

/// Updates the tray menu and the sidebar.
pub fn show_state(app: &AppHandle, on: bool) {
    crate::tray::show_live_cursor_state(app, on);
    let _ = app.emit("live-cursor-changed", on);
}

/// Whether Live Cursor is on, without waiting while it starts, stops, or pauses.
#[cfg(windows)]
pub fn is_running(app: &AppHandle) -> bool {
    app.try_state::<LiveCursor>()
        .and_then(|state| state.worker.try_lock().map(|worker| worker.is_some()))
        .unwrap_or(false)
}

/// Turns Live Cursor off. Does nothing when it is off already, unlike `toggle`.
#[cfg(windows)]
pub fn stop(app: &AppHandle) {
    shut_down(app);
    show_state(app, false);
}

/// Applies changed settings right away when Live Cursor is on.
pub fn apply_settings(app: &AppHandle, settings: &AppSettings) {
    #[cfg(windows)]
    app.state::<LiveCursor>()
        .with_worker(|worker| worker.apply(settings));
    #[cfg(not(windows))]
    let _ = (app, settings);
}

/// Brings the normal cursor back during a screenshot or Live Draw. Returns once the glow and effects
/// are off the screen, so they are not captured.
pub fn suspend(app: &AppHandle) {
    #[cfg(windows)]
    app.state::<LiveCursor>()
        .with_worker(worker::Worker::suspend);
    #[cfg(not(windows))]
    let _ = app;
}

pub fn resume(app: &AppHandle) {
    #[cfg(windows)]
    app.state::<LiveCursor>()
        .with_worker(worker::Worker::resume);
    #[cfg(not(windows))]
    let _ = app;
}

/// Restores the user's cursors before the process ends.
pub fn shut_down(app: &AppHandle) {
    #[cfg(windows)]
    if let Some(worker) = app.state::<LiveCursor>().worker.lock().take() {
        worker.stop();
        clear_marker(app);
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// Replaced system cursors outlive the process, so put them back if the last run was killed.
pub fn recover(app: &AppHandle) {
    #[cfg(windows)]
    if marker(app).is_some_and(|marker| marker.exists()) {
        log::warn!("Live Cursor did not end cleanly; restoring the cursors.");
        system_cursors::restore();
        clear_marker(app);
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
fn marker(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.state::<std::sync::Mutex<crate::paths::AppPaths>>()
        .lock()
        .ok()
        .map(|paths| paths.live_cursor_marker_file())
}

#[cfg(windows)]
fn write_marker(app: &AppHandle) {
    if let Some(marker) = marker(app)
        && let Err(error) = std::fs::write(marker, "")
    {
        log::warn!("Could not write the Live Cursor marker: {error}");
    }
}

#[cfg(windows)]
fn clear_marker(app: &AppHandle) {
    if let Some(marker) = marker(app) {
        let _ = std::fs::remove_file(marker);
    }
}
