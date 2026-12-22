use tauri::{AppHandle, Manager, WebviewWindow};

use crate::error::AppResult;

/// Minimizes the main window and returns once it is off the screen, so a capture taken right
/// afterwards does not contain it.
pub fn minimize(app: &AppHandle) -> AppResult<()> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    minimize_and_settle(&window)
}

/// Skips the minimize animation and waits for the compositor instead of a fixed delay.
#[cfg(windows)]
fn minimize_and_settle(window: &WebviewWindow) -> AppResult<()> {
    use windows::Win32::Graphics::Dwm::DwmFlush;

    set_transitions(window, false);
    // Reading the state waits for the main thread, which has minimized the window by then.
    let result = window.minimize().and_then(|()| window.is_minimized());
    if let Err(error) = unsafe { DwmFlush() } {
        log::warn!("Could not wait for the compositor: {error}");
    }
    set_transitions(window, true);
    result?;
    Ok(())
}

#[cfg(windows)]
fn set_transitions(window: &WebviewWindow, enabled: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DWMWA_TRANSITIONS_FORCEDISABLED, DwmSetWindowAttribute};
    use windows::core::BOOL;

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let disabled = BOOL::from(!enabled);
    let result = unsafe {
        DwmSetWindowAttribute(
            HWND(hwnd.0),
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disabled as *const BOOL as *const _,
            std::mem::size_of::<BOOL>() as u32,
        )
    };
    if let Err(error) = result {
        log::warn!("Could not change the window transitions: {error}");
    }
}

/// There is no portable signal for the end of the minimize animation, so wait it out.
#[cfg(not(windows))]
fn minimize_and_settle(window: &WebviewWindow) -> AppResult<()> {
    const ANIMATION: std::time::Duration = std::time::Duration::from_millis(400);

    window.minimize()?;
    std::thread::sleep(ANIMATION);
    Ok(())
}
