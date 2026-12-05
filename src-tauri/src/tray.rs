use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::error::AppResult;
use crate::settings::SettingsStore;

pub fn setup(app: &AppHandle) -> AppResult<()> {
    let settings = app.state::<SettingsStore>().get();
    let open = MenuItem::with_id(app, "open", "Open Helvety Screen Tools", true, None::<&str>)?;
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
    let menu = Menu::with_items(app, &[&open, &listeners, &separator, &exit])?;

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
