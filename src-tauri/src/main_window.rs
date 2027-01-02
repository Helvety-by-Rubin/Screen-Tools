use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::error::{AppError, AppResult};
use crate::settings::{CaptureWindow, SettingsStore};
use crate::window_state::{self, WindowKind, WindowStateStore};

/// How long the compact window stays after a capture.
const GLANCE: Duration = Duration::from_secs(3);
/// How long it stays after it was last used.
const GLANCE_AFTER_USE: Duration = Duration::from_secs(5);

/// When the compact window hides by itself, or `None` while it stays open.
static GLANCE_END: Mutex<Option<Instant>> = Mutex::new(None);

static TOUR_OPEN: AtomicBool = AtomicBool::new(false);

pub fn set_tour_open(open: bool) {
    TOUR_OPEN.store(open, Ordering::SeqCst);
}

/// Places the window and keeps the app in the tray when it is closed, if that is turned on.
pub fn set_up(window: &WebviewWindow) {
    // The page draws the title bar, because Windows has no room for the compact button in its own.
    #[cfg(windows)]
    if let Err(error) = window.set_decorations(false) {
        log::warn!("Could not remove the system title bar: {error}");
    }
    if let Err(error) = window_state::apply(window, WindowKind::Main) {
        log::warn!("Failed to apply main window geometry: {error}");
    }
    let closing = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event
            && closing
                .state::<SettingsStore>()
                .get()
                .minimize_to_tray_on_close
        {
            api.prevent_close();
            let _ = closing.hide();
        }
    });
}

/// Shows a finished capture in the form chosen in the settings. Without problems to report, the
/// compact window goes back to the tray by itself, unless the app was already open before the
/// capture. Using the window only delays that.
pub fn show_capture(app: &AppHandle, succeeded: bool) {
    let was_open = app.get_webview_window("main").is_some_and(|window| {
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
    });
    let glancing = GLANCE_END.lock().is_some();
    show_in_chosen_form(app);
    let compact = app.state::<WindowStateStore>().is_compact();
    if !succeeded || !compact || (was_open && !glancing) {
        return;
    }
    *GLANCE_END.lock() = Some(Instant::now() + GLANCE);
    let app = app.clone();
    std::thread::spawn(move || {
        // A minimized window is already out of the way, and stays in the taskbar.
        if glance_ran_out()
            && let Some(window) = app.get_webview_window("main")
            && !window.is_minimized().unwrap_or(false)
        {
            let _ = window.hide();
        }
    });
}

/// Sleeps until the glance is over. Returns false if the window is to stay open instead.
fn glance_ran_out() -> bool {
    loop {
        let left = {
            let mut end = GLANCE_END.lock();
            let Some(time) = *end else {
                return false;
            };
            let left = time.saturating_duration_since(Instant::now());
            if left.is_zero() {
                *end = None;
                return true;
            }
            left
        };
        // The end may move while this sleeps, which the next round finds out.
        std::thread::sleep(left);
    }
}

fn show_in_chosen_form(app: &AppHandle) {
    let compact = match app.state::<SettingsStore>().get().capture_window {
        _ if TOUR_OPEN.load(Ordering::SeqCst) => false,
        CaptureWindow::Compact => true,
        CaptureWindow::Full => false,
        CaptureWindow::Last => app.state::<WindowStateStore>().is_compact(),
    };
    let window = app.get_webview_window("main");
    // Out of sight until it has its new size, which it cannot take on while it is minimized.
    #[cfg(windows)]
    if let Some(window) = &window {
        set_cloaked(window, true);
    }
    if let Some(window) = &window {
        let _ = window.unminimize();
    }
    if let Err(error) = window_state::set_compact(app, compact) {
        log::warn!("Could not change the size of the main window: {error}");
    }
    show(app);
    #[cfg(windows)]
    if let Some(window) = &window {
        set_cloaked(window, false);
    }
}

/// Keeps the window open until the user closes or minimizes it.
pub fn keep_open() {
    *GLANCE_END.lock() = None;
}

/// Starts the time until the compact window hides again, if it is going to.
pub fn extend_glance() {
    if let Some(end) = GLANCE_END.lock().as_mut() {
        *end = Instant::now() + GLANCE_AFTER_USE;
    }
}

pub fn show(app: &AppHandle) {
    keep_open();
    if let Some(window) = app.get_webview_window("main") {
        bring_to_front(&window);
        return;
    }
    // It was closed while an editor stayed open. Creating a window waits on the main thread.
    let app = app.clone();
    std::thread::spawn(move || match reopen(&app) {
        Ok(window) => bring_to_front(&window),
        Err(error) => log::warn!("Could not reopen the main window: {error}"),
    });
}

fn reopen(app: &AppHandle) -> AppResult<WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == "main")
        .ok_or_else(|| AppError::msg("The main window is not configured."))?;
    let window = WebviewWindowBuilder::from_config(app, config)?.build()?;
    set_up(&window);
    Ok(window)
}

fn bring_to_front(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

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
    use windows::Win32::Graphics::Dwm::DWMWA_TRANSITIONS_FORCEDISABLED;

    set_dwm_flag(window, DWMWA_TRANSITIONS_FORCEDISABLED, !enabled);
}

/// A cloaked window is open for the system and the page, but not drawn on the screen.
#[cfg(windows)]
fn set_cloaked(window: &WebviewWindow, cloaked: bool) {
    use windows::Win32::Graphics::Dwm::DWMWA_CLOAK;

    set_dwm_flag(window, DWMWA_CLOAK, cloaked);
}

#[cfg(windows)]
fn set_dwm_flag(
    window: &WebviewWindow,
    attribute: windows::Win32::Graphics::Dwm::DWMWINDOWATTRIBUTE,
    on: bool,
) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::DwmSetWindowAttribute;
    use windows::core::BOOL;

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let value = BOOL::from(on);
    let result = unsafe {
        DwmSetWindowAttribute(
            HWND(hwnd.0),
            attribute,
            &value as *const BOOL as *const _,
            std::mem::size_of::<BOOL>() as u32,
        )
    };
    if let Err(error) = result {
        log::warn!("Could not change how the window is drawn: {error}");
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
