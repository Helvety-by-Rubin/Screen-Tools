//! The Microsoft Store version runs from an MSIX package. The Store updates it, and Windows
//! manages its start at sign-in.

/// True when the app runs from an MSIX package.
#[cfg(windows)]
pub fn is_store_install() -> bool {
    use std::sync::OnceLock;
    use windows::ApplicationModel::Package;

    static PACKAGED: OnceLock<bool> = OnceLock::new();
    *PACKAGED.get_or_init(|| Package::Current().is_ok())
}

#[cfg(not(windows))]
pub fn is_store_install() -> bool {
    false
}

#[cfg(windows)]
pub mod startup {
    use windows::ApplicationModel::Activation::ActivationKind;
    use windows::ApplicationModel::{AppInstance, StartupTask, StartupTaskState};
    use windows::core::{HSTRING, Result};

    use crate::autostart::OsState;

    /// Must match `TaskId` in `msix/Package.appxmanifest`.
    const TASK_ID: &str = "ScreenToolsStartup";

    /// The other functions wait for Windows, so call them from here, on their own thread.
    pub fn run(work: impl FnOnce() -> Result<()> + Send + 'static) {
        let spawned = std::thread::Builder::new()
            .name("startup-task".to_string())
            .spawn(move || {
                if let Err(error) = work() {
                    log::warn!("Startup task sync failed: {error}");
                }
            });
        if let Err(error) = spawned {
            log::warn!("Could not start the startup task sync: {error}");
        }
    }

    pub fn state() -> Result<OsState> {
        Ok(os_state(task()?.State()?))
    }

    /// Returns the new state. Windows keeps the task off when the user turned it off in Task
    /// Manager or Settings.
    pub fn set(enabled: bool) -> Result<OsState> {
        let task = task()?;
        if enabled {
            return Ok(os_state(task.RequestEnableAsync()?.join()?));
        }
        task.Disable()?;
        Ok(os_state(task.State()?))
    }

    fn task() -> Result<StartupTask> {
        StartupTask::GetAsync(&HSTRING::from(TASK_ID))?.join()
    }

    fn os_state(state: StartupTaskState) -> OsState {
        match state {
            StartupTaskState::Enabled | StartupTaskState::EnabledByPolicy => OsState::Enabled,
            StartupTaskState::DisabledByUser | StartupTaskState::DisabledByPolicy => {
                OsState::TurnedOff
            }
            _ => OsState::NotRegistered,
        }
    }

    /// Startup tasks get no command-line arguments.
    pub fn launched_at_startup() -> bool {
        AppInstance::GetActivatedEventArgs()
            .and_then(|args| args.Kind())
            .is_ok_and(|kind| kind == ActivationKind::StartupTask)
    }
}
