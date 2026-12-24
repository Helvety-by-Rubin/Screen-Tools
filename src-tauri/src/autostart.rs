//! Start at sign-in. On by default, but the operating system has the last word: when the user
//! turns it off there (Task Manager, Windows Settings, a Linux startup tool), the app follows
//! instead of turning it back on.

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;

use crate::settings::SettingsStore;

/// What the operating system says about starting the app at sign-in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OsState {
    Enabled,
    /// Turned off outside the app.
    TurnedOff,
    NotRegistered,
}

/// Registers a new install, or takes over a choice made in the operating system.
pub fn sync_at_launch(app: &AppHandle) {
    #[cfg(windows)]
    if crate::store::is_store_install() {
        let app = app.clone();
        crate::store::startup::run(move || {
            let state = crate::store::startup::state()?;
            let wanted = app.state::<SettingsStore>().get().run_at_startup;
            let enabled = enabled_at_launch(wanted, state);
            if enabled && state == OsState::NotRegistered {
                crate::store::startup::set(true)?;
            }
            save(&app, enabled);
            Ok(())
        });
        return;
    }
    let state = match os_state(app) {
        Ok(state) => state,
        Err(error) => {
            log::warn!("Could not read the start at sign-in: {error}");
            return;
        }
    };
    let enabled = enabled_at_launch(app.state::<SettingsStore>().get().run_at_startup, state);
    if enabled {
        // Also updates the path after the app was moved.
        register(app, true);
    }
    save(app, enabled);
}

/// Applies the switch in the app. Only call it when the user changed it.
pub fn apply(app: &AppHandle, enabled: bool) {
    #[cfg(windows)]
    if crate::store::is_store_install() {
        let app = app.clone();
        crate::store::startup::run(move || {
            // Windows refuses when the user turned it off in Task Manager or Settings.
            let state = crate::store::startup::set(enabled)?;
            if enabled && state != OsState::Enabled {
                log::info!("Windows keeps the start at sign-in off.");
                save(&app, false);
            }
            Ok(())
        });
        return;
    }
    register(app, enabled);
}

pub fn launched_at_startup() -> bool {
    #[cfg(windows)]
    if crate::store::is_store_install() {
        return crate::store::startup::launched_at_startup();
    }
    std::env::args().any(|arg| arg == "--startup")
}

fn enabled_at_launch(wanted: bool, state: OsState) -> bool {
    match state {
        OsState::Enabled => true,
        OsState::TurnedOff => false,
        OsState::NotRegistered => wanted,
    }
}

fn register(app: &AppHandle, enabled: bool) {
    let autolaunch = app.autolaunch();
    let result = if enabled {
        autolaunch.enable()
    } else {
        autolaunch.disable()
    };
    if let Err(error) = result {
        log::warn!("Autostart sync failed: {error}");
    }
}

/// Makes the switch in the app show what really happens.
fn save(app: &AppHandle, enabled: bool) {
    let store = app.state::<SettingsStore>();
    if store.get().run_at_startup == enabled {
        return;
    }
    match store.update(|settings| settings.run_at_startup = enabled) {
        Ok(settings) => {
            let _ = app.emit("settings-changed", settings);
        }
        Err(error) => log::warn!("Could not save the start at sign-in: {error}"),
    }
}

#[cfg(windows)]
fn os_state(app: &AppHandle) -> Result<OsState, String> {
    use windows_registry::CURRENT_USER;

    const EXPLORER: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer";
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

    let name = &app.package_info().name;
    // Task Manager and Settings keep the choice here and leave the Run entry alone.
    let approval = CURRENT_USER
        .open(format!(r"{EXPLORER}\StartupApproved\Run"))
        .and_then(|key| key.get_value(name));
    if approval.is_ok_and(|value| is_turned_off(&value)) {
        return Ok(OsState::TurnedOff);
    }
    let registered = CURRENT_USER
        .open(RUN)
        .and_then(|key| key.get_string(name))
        .is_ok();
    Ok(if registered {
        OsState::Enabled
    } else {
        OsState::NotRegistered
    })
}

/// The first byte is even when the entry is on and odd when it is off.
#[cfg(windows)]
fn is_turned_off(approval: &[u8]) -> bool {
    approval.first().is_some_and(|flags| flags & 1 == 1)
}

/// macOS keeps the choice made in System Settings itself, also when the entry is written again.
#[cfg(target_os = "macos")]
fn os_state(app: &AppHandle) -> Result<OsState, String> {
    let registered = app
        .autolaunch()
        .is_enabled()
        .map_err(|error| error.to_string())?;
    Ok(if registered {
        OsState::Enabled
    } else {
        OsState::NotRegistered
    })
}

#[cfg(target_os = "linux")]
fn os_state(app: &AppHandle) -> Result<OsState, String> {
    // The same path as in the autostart plugin.
    let path = app
        .path()
        .home_dir()
        .map_err(|error| error.to_string())?
        .join(".config/autostart")
        .join(format!("{}.desktop", app.package_info().name));
    match std::fs::read_to_string(path) {
        Ok(entry) if is_hidden_entry(&entry) => Ok(OsState::TurnedOff),
        Ok(_) => Ok(OsState::Enabled),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(OsState::NotRegistered),
        Err(error) => Err(error.to_string()),
    }
}

/// Desktops turn an autostart entry off with one of these keys.
#[cfg(any(target_os = "linux", test))]
fn is_hidden_entry(entry: &str) -> bool {
    entry
        .lines()
        .filter_map(|line| line.split_once('='))
        .any(|(key, value)| {
            matches!(
                (key.trim(), value.trim()),
                ("Hidden", "true") | ("X-GNOME-Autostart-enabled", "false")
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_install_follows_the_setting() {
        assert!(enabled_at_launch(true, OsState::NotRegistered));
        assert!(!enabled_at_launch(false, OsState::NotRegistered));
    }

    #[test]
    fn operating_system_choice_wins() {
        assert!(!enabled_at_launch(true, OsState::TurnedOff));
        assert!(enabled_at_launch(false, OsState::Enabled));
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_task_manager_choice() {
        assert!(!is_turned_off(&[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(!is_turned_off(&[6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(is_turned_off(&[3, 0, 0, 0, 9, 8, 7, 6, 5, 4, 3, 2]));
        assert!(!is_turned_off(&[]));
    }

    #[test]
    fn reads_the_linux_desktop_choice() {
        let entry = "[Desktop Entry]\nType=Application\nTerminal=false";
        assert!(!is_hidden_entry(entry));
        assert!(!is_hidden_entry(&format!("{entry}\nHidden=false")));
        assert!(is_hidden_entry(&format!("{entry}\nHidden=true\n")));
        assert!(is_hidden_entry(&format!(
            "{entry}\nX-GNOME-Autostart-enabled=false\n"
        )));
    }
}
