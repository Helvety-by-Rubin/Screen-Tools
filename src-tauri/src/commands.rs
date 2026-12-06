use tauri::{AppHandle, Manager, State};

use crate::capture::{self, SelectionCommit};
use crate::compose::{self, ComposeEffects};
use crate::error::AppResult;
use crate::gallery::{self, GalleryItem};
use crate::geometry::Rect;
use crate::hotkeys::{HotkeyService, HotkeySessionKind};
use crate::overlay::{self, ActiveOverlay};
use crate::settings::{AppSettings, SettingsStore, effective_save_folder};
use crate::tray;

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
    let saved = store.replace(settings)?;
    hotkeys.reload(&saved);
    crate::autostart::sync(&app, &saved);
    Ok(saved)
}

#[tauri::command]
pub fn reset_settings(
    app: AppHandle,
    store: State<SettingsStore>,
    hotkeys: State<HotkeyService>,
) -> AppResult<AppSettings> {
    let saved = store.reset()?;
    hotkeys.reload(&saved);
    crate::autostart::sync(&app, &saved);
    Ok(saved)
}

#[tauri::command]
pub fn pick_save_folder(app: AppHandle) -> AppResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let folder = app.dialog().file().blocking_pick_folder();
    Ok(folder.map(|path| path.to_string()))
}

#[tauri::command]
pub fn ensure_save_folder(store: State<SettingsStore>) -> AppResult<String> {
    Ok(effective_save_folder(&store.get())?
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
pub fn list_captures(store: State<SettingsStore>) -> AppResult<Vec<GalleryItem>> {
    gallery::list_captures(&store)
}

#[tauri::command(async)]
pub fn capture_thumbnail(app: AppHandle, path: String) -> AppResult<String> {
    let cache_dir = app
        .state::<std::sync::Mutex<crate::paths::AppPaths>>()
        .lock()
        .map(|paths| paths.cache_dir.clone())
        .map_err(|_| crate::error::AppError::msg("App paths are unavailable."))?;
    gallery::thumbnail_data_url(&path, &cache_dir)
}

#[tauri::command(async)]
pub fn delete_capture(app: AppHandle, path: String) -> AppResult<()> {
    gallery::delete_capture(&path)?;
    gallery::emit_changed(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn copy_image_file(path: String) -> AppResult<()> {
    crate::clipboard::copy_png_file(&path)
}

#[tauri::command]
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
pub fn start_hotkey_listen(hotkeys: State<HotkeyService>, kind: String) -> AppResult<()> {
    let session = match kind.as_str() {
        "liveDraw" => HotkeySessionKind::LiveDraw,
        _ => HotkeySessionKind::Screenshot,
    };
    hotkeys.begin_listen(session);
    Ok(())
}

#[tauri::command]
pub fn cancel_hotkey_listen(hotkeys: State<HotkeyService>) {
    hotkeys.cancel_listen();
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

#[tauri::command]
pub fn livedraw_bootstrap(app: AppHandle) -> AppResult<crate::livedraw::LiveDrawInit> {
    app.state::<crate::livedraw::LiveDrawState>()
        .payload
        .lock()
        .clone()
        .ok_or_else(|| crate::error::AppError::msg("Live Draw session is not ready."))
}

#[tauri::command]
pub fn commit_selection(app: AppHandle, commit: SelectionCommit) -> AppResult<Option<String>> {
    capture::commit_selection(&app, commit)
}

#[tauri::command]
pub fn trigger_screenshot(app: AppHandle) -> AppResult<()> {
    capture::start_screenshot_session(app)
}

#[tauri::command]
pub fn trigger_live_draw(app: AppHandle) -> AppResult<()> {
    crate::livedraw::start_live_draw_session(app)
}

#[tauri::command]
pub fn end_live_draw(app: AppHandle) {
    crate::livedraw::end_live_draw(&app);
}

#[tauri::command(async)]
pub fn load_editor_image(path: String) -> AppResult<compose::ComposeResult> {
    compose::load_image_preview(&path)
}

#[tauri::command(async)]
pub fn compose_effects(path: String, effects: ComposeEffects) -> AppResult<compose::ComposeResult> {
    compose::compose_file(&path, &effects)
}

#[tauri::command(async)]
pub fn sample_color(path: String, effects: ComposeEffects, x: u32, y: u32) -> AppResult<String> {
    compose::sample_color(&path, &effects, x, y)
}

#[tauri::command(async)]
pub fn estimate_export(
    path: String,
    effects: ComposeEffects,
    crop: Option<Rect>,
    scale_percent: u32,
) -> AppResult<u64> {
    compose::estimate_resized_png(&path, &effects, crop, scale_percent)
}

#[tauri::command(async)]
pub fn save_editor_export(
    app: AppHandle,
    path: String,
    data_url: String,
    suffix: String,
    copy: bool,
) -> AppResult<String> {
    let png = compose::png_from_data_url(&data_url)?;
    if copy {
        crate::clipboard::copy_png(&png)?;
    }
    let output = compose::write_editor_export(&path, &png, &suffix)?;
    gallery::emit_changed(&app);
    Ok(output.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    tray::show_main(&app);
}

#[tauri::command]
pub fn is_portable_install() -> bool {
    crate::portable::is_portable()
}
