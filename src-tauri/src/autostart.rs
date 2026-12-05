use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt;

use crate::settings::AppSettings;

pub fn sync(app: &AppHandle, settings: &AppSettings) {
    let autolaunch = app.autolaunch();
    let result = if settings.run_at_startup {
        autolaunch.enable()
    } else {
        autolaunch.disable()
    };
    if let Err(error) = result {
        log::warn!("Autostart sync failed: {error}");
    }
}

pub fn launched_at_startup() -> bool {
    std::env::args().any(|arg| arg == "--startup")
}
