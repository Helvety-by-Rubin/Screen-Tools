mod autostart;
mod capture;
mod clipboard;
mod commands;
mod compose;
mod error;
mod gallery;
mod geometry;
mod hotkeys;
mod live_cursor;
mod livedraw;
mod logging;
mod main_window;
mod notice;
mod overlay;
mod paths;
mod portable;
mod screen_video;
mod settings;
mod snap;
mod store;
mod tray;
mod updater;
mod window_state;

use std::sync::Mutex;

use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;

use capture::CaptureState;
use hotkeys::HotkeyService;
use overlay::ActiveOverlay;
use paths::AppPaths;
use settings::SettingsStore;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Raw keyboard input registered by the event loop keeps the low-level keyboard hook from
        // seeing keys while one of our own windows is focused, so turn it off.
        .device_event_filter(tauri::DeviceEventFilter::Always)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--startup"]),
        ))
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::reset_settings,
            commands::pick_save_folder,
            commands::get_save_folder,
            commands::list_captures,
            commands::capture_thumbnail,
            commands::delete_captures,
            commands::rename_capture,
            commands::open_save_folder,
            commands::reveal_captures,
            commands::copy_capture_files,
            commands::copy_image_file,
            commands::copy_text,
            commands::open_editor,
            commands::start_hotkey_listen,
            commands::cancel_hotkey_listen,
            commands::start_session,
            commands::is_live_cursor_on,
            commands::is_screen_video_on,
            commands::list_sound_devices,
            commands::overlay_poll_cancel,
            commands::overlay_bootstrap,
            commands::overlay_pixels,
            commands::overlay_frame,
            commands::livedraw_bootstrap,
            commands::recording_bootstrap,
            commands::commit_selection,
            commands::save_live_draw_brush,
            commands::end_live_draw,
            commands::load_editor_image,
            commands::allow_video_playback,
            commands::save_editor_export,
            commands::app_version,
            commands::is_portable_install,
            commands::is_store_install,
            commands::get_update_status,
            commands::check_for_updates,
            commands::install_update,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let paths = AppPaths::resolve(&handle)?;
            logging::init(paths.log_file());
            let store = SettingsStore::load(&paths)?;
            let just_updated = updater::take_show_marker(&paths);
            let window_state = window_state::WindowStateStore::load(paths.window_state_file());
            app.manage(store);
            app.manage(window_state);
            app.manage(ActiveOverlay::new());
            app.manage(CaptureState::new());
            app.manage(livedraw::LiveDrawState::new());
            app.manage(live_cursor::LiveCursor::new());
            app.manage(screen_video::ScreenVideo::default());
            app.manage(updater::UpdateState::new());
            app.manage(Mutex::new(paths));
            live_cursor::recover(app.handle());

            if let Some(window) = app.get_webview_window("main") {
                if let Err(error) = window_state::apply(&window, window_state::WindowKind::Main) {
                    log::warn!("Failed to apply main window geometry: {error}");
                }
                if autostart::launched_at_startup() && !just_updated {
                    let _ = window.hide();
                } else {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let handle_for_close = handle.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        let minimize = handle_for_close
                            .try_state::<SettingsStore>()
                            .is_some_and(|store| store.get().minimize_to_tray_on_close);
                        if minimize {
                            api.prevent_close();
                            if let Some(window) = handle_for_close.get_webview_window("main") {
                                let _ = window.hide();
                            }
                        }
                    }
                });
            }

            tray::setup(app.handle())?;
            autostart::sync_at_launch(app.handle());
            let hotkeys = HotkeyService::start(app.handle())?;
            app.manage(hotkeys);
            updater::start_background_checks(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Screen Tools")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                screen_video::shut_down(app);
                live_cursor::shut_down(app);
            }
        });
}
