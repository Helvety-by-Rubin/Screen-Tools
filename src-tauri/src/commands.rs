use tauri::{AppHandle, Emitter, Manager, State};

use crate::capture::{self, SelectionCommit};
use crate::compose;
use crate::error::AppResult;
use crate::gallery::{self, DeleteOutcome, GalleryItem};
use crate::hotkeys::{HotkeyService, HotkeySessionKind, emit_session};
use crate::overlay::{self, ActiveOverlay};
use crate::settings::{
    AppSettings, EditorUiSettings, LiveDrawBrush, SettingsStore, ensure_save_folder_dir,
    resolve_save_folder, verify_writable_dir,
};
use crate::updater::{UpdateState, UpdateStatus};
use crate::window_state::WindowStateStore;

#[tauri::command]
pub fn get_settings(store: State<SettingsStore>) -> AppSettings {
    store.get()
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    store: State<SettingsStore>,
    hotkeys: State<HotkeyService>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    let previous = store.get();
    let saved = store.replace(settings)?;
    apply_settings(&app, &hotkeys, &previous, &saved);
    Ok(saved)
}

#[tauri::command]
pub fn reset_settings(
    app: AppHandle,
    store: State<SettingsStore>,
    hotkeys: State<HotkeyService>,
    window_state: State<WindowStateStore>,
) -> AppResult<()> {
    let previous = store.get();
    let saved = store.reset()?;
    window_state.forget_compact_place()?;
    apply_settings(&app, &hotkeys, &previous, &saved);
    let _ = app.emit("settings-changed", saved);
    Ok(())
}

fn apply_settings(
    app: &AppHandle,
    hotkeys: &HotkeyService,
    previous: &AppSettings,
    saved: &AppSettings,
) {
    hotkeys.reload(saved);
    if saved.run_at_startup != previous.run_at_startup {
        crate::autostart::apply(app, saved.run_at_startup);
    }
    crate::live_cursor::apply_settings(app, saved);
    if saved.save_folder_path != previous.save_folder_path {
        gallery::emit_changed(app);
    }
}

// Native folder pickers block until the user responds; running on the main
// thread freezes the UI loop and can deadlock on macOS and Linux.
#[tauri::command(async)]
pub fn pick_save_folder(app: AppHandle, store: State<SettingsStore>) -> AppResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;

    let current = resolve_save_folder(&app, &store.get());
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Choose screenshot save folder");
    if current.is_dir() {
        dialog = dialog.set_directory(&current);
    } else if let Some(parent) = current.parent().filter(|parent| parent.is_dir()) {
        dialog = dialog.set_directory(parent);
    }

    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| {
        crate::error::AppError::msg("Selected location is not a local filesystem folder.")
    })?;
    verify_writable_dir(&path)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn get_save_folder(app: AppHandle, store: State<SettingsStore>) -> String {
    resolve_save_folder(&app, &store.get())
        .to_string_lossy()
        .into_owned()
}

#[tauri::command(async)]
pub fn list_captures(app: AppHandle, store: State<SettingsStore>) -> AppResult<Vec<GalleryItem>> {
    gallery::list_captures(&app, &store, &cache_dir(&app)?)
}

#[tauri::command(async)]
pub fn capture_thumbnail(app: AppHandle, path: String) -> AppResult<String> {
    gallery::thumbnail_data_url(&path, &cache_dir(&app)?)
}

fn cache_dir(app: &AppHandle) -> AppResult<std::path::PathBuf> {
    app.state::<std::sync::Mutex<crate::paths::AppPaths>>()
        .lock()
        .map(|paths| paths.cache_dir.clone())
        .map_err(|_| crate::error::AppError::msg("App paths are unavailable."))
}

#[tauri::command(async)]
pub fn delete_captures(app: AppHandle, paths: Vec<String>) -> AppResult<DeleteOutcome> {
    let outcome = gallery::delete_captures(&paths)?;
    gallery::emit_changed(&app);
    Ok(outcome)
}

#[tauri::command(async)]
pub fn rename_capture(app: AppHandle, path: String, name: String) -> AppResult<String> {
    let renamed = gallery::rename_capture(&path, &name)?;
    gallery::emit_changed(&app);
    Ok(renamed)
}

#[tauri::command(async)]
pub fn open_save_folder(app: AppHandle, store: State<SettingsStore>) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;

    let folder = resolve_save_folder(&app, &store.get());
    ensure_save_folder_dir(&folder)?;
    app.opener()
        .open_path(folder.to_string_lossy(), None::<&str>)
        .map_err(|error| crate::error::AppError::msg(error.to_string()))
}

/// Opens the file manager with the given captures selected.
#[tauri::command(async)]
pub fn reveal_captures(app: AppHandle, paths: Vec<String>) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;

    app.opener()
        .reveal_items_in_dir(&paths)
        .map_err(|error| crate::error::AppError::msg(error.to_string()))
}

/// Copies the files themselves, so they can be pasted into a folder, mail, or chat.
#[tauri::command(async)]
pub fn copy_capture_files(paths: Vec<String>) -> AppResult<()> {
    crate::clipboard::copy_files(&paths)
}

#[tauri::command(async)]
pub fn copy_image_file(path: String) -> AppResult<()> {
    crate::clipboard::copy_png_file(&path)
}

#[tauri::command(async)]
pub fn copy_text(text: String) -> AppResult<()> {
    crate::clipboard::copy_text(&text)
}

// Window creation dispatches to the main thread and waits on the event loop.
// Running this on the main thread (the default for sync commands) deadlocks on
// Windows, so it must run on a separate thread.
#[tauri::command(async)]
pub fn open_editor(app: AppHandle, path: String) -> AppResult<()> {
    overlay::open_editor_window(&app, &path)
}

#[tauri::command]
pub fn start_hotkey_listen(hotkeys: State<HotkeyService>) {
    hotkeys.begin_listen();
}

#[tauri::command]
pub fn cancel_hotkey_listen(hotkeys: State<HotkeyService>) {
    hotkeys.cancel_listen();
}

/// Starts a session from the main window, stops a recording, or turns Live Cursor on or off. Creates windows, so it
/// must not run on the main thread.
#[tauri::command(async)]
pub fn start_session(app: AppHandle, kind: HotkeySessionKind, minimize_app: bool) -> AppResult<()> {
    if app.state::<ActiveOverlay>().is_active() {
        if kind == HotkeySessionKind::ScreenVideo {
            crate::screen_video::stop(&app);
        }
        return Ok(());
    }
    if minimize_app {
        crate::main_window::minimize(&app)?;
    }
    if !emit_session(&app, kind) && minimize_app {
        // The main window shows why it failed.
        crate::main_window::show(&app);
    }
    Ok(())
}

/// Whether the main window is in its compact form.
#[tauri::command]
pub fn is_compact(state: State<WindowStateStore>) -> bool {
    state.is_compact()
}

/// The compact window is in use, so it hides a little later after a capture.
#[tauri::command]
pub fn extend_glance() {
    crate::main_window::extend_glance();
}

#[tauri::command(async)]
pub fn set_compact(app: AppHandle, compact: bool) -> AppResult<()> {
    // Choosing a form by hand also means to keep the window.
    crate::main_window::keep_open();
    crate::window_state::set_compact(&app, compact)
}

/// The welcome tour needs the full window while it is open.
#[tauri::command]
pub fn set_tour_open(open: bool) {
    crate::main_window::set_tour_open(open);
}

#[tauri::command]
pub fn is_live_cursor_on(live_cursor: State<crate::live_cursor::LiveCursor>) -> bool {
    live_cursor.is_on()
}

#[tauri::command]
pub fn is_screen_video_on(app: AppHandle) -> bool {
    crate::screen_video::is_on(&app)
}

#[tauri::command(async)]
pub fn list_sound_devices() -> AppResult<crate::screen_video::SoundDevices> {
    crate::screen_video::sound_devices()
}

#[tauri::command]
pub fn overlay_poll_cancel(overlay: State<ActiveOverlay>) -> bool {
    overlay.take_cancel()
}

#[tauri::command]
pub fn overlay_bootstrap(
    app: AppHandle,
    label: String,
) -> AppResult<crate::overlay::OverlayInitPayload> {
    let capture = app.state::<crate::capture::CaptureState>();
    let freeze = capture.freeze.lock();
    freeze
        .as_ref()
        .and_then(|session| {
            session
                .overlays
                .iter()
                .find(|payload| payload.monitor.label == label)
                .cloned()
        })
        .ok_or_else(|| crate::error::AppError::msg("Overlay session is not ready."))
}

#[tauri::command(async)]
pub fn overlay_pixels(
    app: AppHandle,
    label: String,
    x: i32,
    y: i32,
) -> AppResult<tauri::ipc::Response> {
    capture::overlay_pixels(&app, &label, x, y).map(tauri::ipc::Response::new)
}

#[tauri::command(async)]
pub fn overlay_frame(app: AppHandle, label: String) -> AppResult<tauri::ipc::Response> {
    capture::overlay_frame(&app, &label).map(tauri::ipc::Response::new)
}

#[tauri::command]
pub fn livedraw_bootstrap(app: AppHandle) -> AppResult<crate::livedraw::LiveDrawInit> {
    app.state::<crate::livedraw::LiveDrawState>()
        .payload
        .lock()
        .clone()
        .ok_or_else(|| crate::error::AppError::msg("Live Draw session is not ready."))
}

#[tauri::command]
pub fn recording_bootstrap(app: AppHandle) -> AppResult<overlay::RecordingOverlayInit> {
    crate::screen_video::overlay_init(&app)
}

#[tauri::command(async)]
pub fn commit_selection(app: AppHandle, commit: SelectionCommit) -> AppResult<Option<String>> {
    capture::commit_selection(&app, commit)
}

#[tauri::command]
pub fn save_live_draw_brush(
    app: AppHandle,
    store: State<SettingsStore>,
    brush: LiveDrawBrush,
) -> AppResult<()> {
    let saved = store.update(|settings| settings.set_live_draw_brush(brush))?;
    // The settings page saves whole snapshots, so it has to see the new values.
    let _ = app.emit("settings-changed", saved);
    Ok(())
}

/// Saves the tool defaults of the editor and leaves all other settings alone.
#[tauri::command]
pub fn save_editor_settings(
    app: AppHandle,
    store: State<SettingsStore>,
    editor: EditorUiSettings,
) -> AppResult<()> {
    let saved = store.update(|settings| settings.editor = editor)?;
    let _ = app.emit("settings-changed", saved);
    Ok(())
}

#[tauri::command]
pub fn end_live_draw(app: AppHandle) {
    crate::livedraw::end_live_draw(&app);
}

#[tauri::command(async)]
pub fn load_editor_image(path: String) -> AppResult<compose::ComposeResult> {
    compose::load_image_preview(&path)
}

/// Lets the main window play a video from the captures folder.
#[tauri::command(async)]
pub fn allow_video_playback(app: AppHandle, path: String) -> AppResult<()> {
    let path = std::path::Path::new(&path);
    if !gallery::is_video(path) {
        return Err(crate::error::AppError::msg("This is not a video."));
    }
    Ok(app.asset_protocol_scope().allow_file(path)?)
}

/// Copies the edited picture without saving it.
#[tauri::command(async)]
pub fn copy_editor_image(data_url: String) -> AppResult<()> {
    crate::clipboard::copy_png(&compose::png_from_data_url(&data_url)?)
}

#[tauri::command(async)]
pub fn save_editor_export(
    app: AppHandle,
    path: String,
    data_url: String,
    suffix: String,
    copy: bool,
    overwrite: bool,
) -> AppResult<compose::ExportResult> {
    let png = compose::png_from_data_url(&data_url)?;
    let output = if overwrite {
        compose::overwrite_source(&path, &png)?
    } else {
        compose::write_editor_export(&path, &png, &suffix)?
    };
    gallery::emit_changed(&app);
    let copied = copy
        && crate::clipboard::copy_png(&png)
            .inspect_err(|error| log::warn!("Could not copy the export: {error}"))
            .is_ok();
    Ok(compose::ExportResult {
        path: output.to_string_lossy().into_owned(),
        copied,
    })
}

#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn is_portable_install() -> bool {
    crate::portable::is_portable()
}

#[tauri::command]
pub fn is_store_install() -> bool {
    crate::store::is_store_install()
}

#[tauri::command]
pub fn get_update_status(state: State<UpdateState>) -> UpdateStatus {
    state.status()
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> AppResult<UpdateStatus> {
    crate::updater::check(&app).await
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> AppResult<()> {
    crate::updater::install(&app).await
}
