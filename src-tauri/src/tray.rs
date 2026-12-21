use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::error::AppResult;
use crate::hotkeys::{HotkeySessionKind, emit_session};
use crate::settings::SettingsStore;

pub fn setup(app: &AppHandle) -> AppResult<()> {
    let settings = app.state::<SettingsStore>().get();
    let open = MenuItem::with_id(app, "open", "Open Helvety Screen Tools", true, None::<&str>)?;
    let screenshot = MenuItem::with_id(app, "screenshot", "Take screenshot", true, None::<&str>)?;
    let live_draw = MenuItem::with_id(app, "live-draw", "Start Live Draw", true, None::<&str>)?;
    let listeners = CheckMenuItem::with_id(
        app,
        "listeners",
        "Global hotkey listeners",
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
            &live_draw,
            &listeners,
            &separator,
            &exit,
        ],
    )?;

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| crate::error::AppError::msg("Missing tray icon."))?;

    TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip("Helvety Screen Tools — screenshot & Live Draw")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "screenshot" => start_session(app, HotkeySessionKind::Screenshot),
            "live-draw" => start_session(app, HotkeySessionKind::LiveDraw),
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
            crate::autostart::sync(app, &settings);
            let _ = tauri::Emitter::emit(app, "settings-changed", settings);
        }
        Err(error) => log::error!("Failed to toggle listeners: {error}"),
    }
}
