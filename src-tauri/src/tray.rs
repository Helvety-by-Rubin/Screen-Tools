use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::error::AppResult;
use crate::hotkeys::{HotkeySessionKind, emit_session};
use crate::settings::SettingsStore;

struct LiveCursorItem(MenuItem<tauri::Wry>);
struct ScreenVideoItem(MenuItem<tauri::Wry>);

fn live_cursor_label(on: bool) -> &'static str {
    if on {
        "Stop Live Cursor"
    } else {
        "Start Live Cursor"
    }
}

pub fn show_live_cursor_state(app: &AppHandle, on: bool) {
    if let Some(item) = app.try_state::<LiveCursorItem>()
        && let Err(error) = item.0.set_text(live_cursor_label(on))
    {
        log::warn!("Could not update the tray menu: {error}");
    }
}

fn screen_video_label(on: bool) -> &'static str {
    if on {
        "Stop recording"
    } else {
        "Record Screen Video"
    }
}

pub fn show_screen_video_state(app: &AppHandle, on: bool) {
    if let Some(item) = app.try_state::<ScreenVideoItem>()
        && let Err(error) = item.0.set_text(screen_video_label(on))
    {
        log::warn!("Could not update the tray menu: {error}");
    }
}

pub fn setup(app: &AppHandle) -> AppResult<()> {
    let settings = app.state::<SettingsStore>().get();
    let open = MenuItem::with_id(app, "open", "Open Screen Tools", true, None::<&str>)?;
    let screenshot = MenuItem::with_id(app, "screenshot", "Take screenshot", true, None::<&str>)?;
    let screen_video = MenuItem::with_id(
        app,
        "screen-video",
        screen_video_label(false),
        true,
        None::<&str>,
    )?;
    let live_draw = MenuItem::with_id(app, "live-draw", "Start Live Draw", true, None::<&str>)?;
    let live_cursor = MenuItem::with_id(
        app,
        "live-cursor",
        live_cursor_label(false),
        true,
        None::<&str>,
    )?;
    let listeners = CheckMenuItem::with_id(
        app,
        "listeners",
        "Global hotkeys",
        true,
        settings.global_hotkey_listeners_enabled,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let exit = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &screenshot,
            #[cfg(windows)]
            &screen_video,
            &live_draw,
            #[cfg(windows)]
            &live_cursor,
            &listeners,
            &separator,
            &exit,
        ],
    )?;

    app.manage(LiveCursorItem(live_cursor));
    app.manage(ScreenVideoItem(screen_video));

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| crate::error::AppError::msg("Missing tray icon."))?;

    TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip("Screen Tools — screenshot & Live Draw")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "screenshot" => start_session(app, HotkeySessionKind::Screenshot),
            "screen-video" => start_session(app, HotkeySessionKind::ScreenVideo),
            "live-draw" => start_session(app, HotkeySessionKind::LiveDraw),
            "live-cursor" => start_session(app, HotkeySessionKind::LiveCursor),
            "listeners" => toggle_listeners(app),
            "exit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

// Menu events run on the main thread, which overlay creation waits on.
fn start_session(app: &AppHandle, kind: HotkeySessionKind) {
    let app = app.clone();
    std::thread::spawn(move || emit_session(&app, kind));
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_listeners(app: &AppHandle) {
    let store = app.state::<SettingsStore>();
    let result = store.update(|settings| {
        settings.global_hotkey_listeners_enabled = !settings.global_hotkey_listeners_enabled;
    });
    match result {
        Ok(settings) => {
            if let Some(hotkeys) = app.try_state::<crate::hotkeys::HotkeyService>() {
                hotkeys.reload(&settings);
            }
            let _ = tauri::Emitter::emit(app, "settings-changed", settings);
        }
        Err(error) => log::error!("Failed to toggle listeners: {error}"),
    }
}
