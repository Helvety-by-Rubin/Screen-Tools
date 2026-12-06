use std::path::PathBuf;

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::paths::AppPaths;

pub const MAX_HOTKEY_SEQUENCE_LENGTH: usize = 5;
pub const MOD_SHIFT: u32 = 0x0004;
pub const VK_S: u32 = 0x53;
pub const VK_D: u32 = 0x44;

/// Helvety fuchsia, used for annotation strokes at full opacity.
const DEFAULT_PRIMARY_COLOR: &str = "#FF0066";
/// Translucent yellow default used before 0.1.1; migrated on load.
const LEGACY_PRIMARY_COLOR: &str = "#FFD81B60";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ScreenshotBorderIntensity {
    Subtle,
    Balanced,
    #[default]
    Bold,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ScreenshotQualityMode {
    #[default]
    Fast,
    Optimized,
    Heavy,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum LiveDrawModifier {
    #[default]
    Shift,
    Control,
    Win,
    Alt,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HotkeySettings {
    pub modifiers: u32,
    pub sequence: Vec<u32>,
    pub display: String,
}

impl HotkeySettings {
    pub fn screenshot_default() -> Self {
        Self {
            modifiers: MOD_SHIFT,
            sequence: vec![VK_S, VK_S, VK_S],
            display: "Shift+S+S+S".to_string(),
        }
    }

    pub fn live_draw_default() -> Self {
        Self {
            modifiers: MOD_SHIFT,
            sequence: vec![VK_D, VK_D, VK_D],
            display: "Shift+D+D+D".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveDrawShapeModifiers {
    pub rectangle: LiveDrawModifier,
    pub arrow: LiveDrawModifier,
    pub straight_line: LiveDrawModifier,
    pub circle_right: LiveDrawModifier,
    pub ellipse_right: LiveDrawModifier,
}

impl Default for LiveDrawShapeModifiers {
    fn default() -> Self {
        Self {
            rectangle: LiveDrawModifier::Shift,
            arrow: LiveDrawModifier::Alt,
            straight_line: LiveDrawModifier::Control,
            circle_right: LiveDrawModifier::Shift,
            ellipse_right: LiveDrawModifier::Alt,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditorUiSettings {
    pub primary_color_hex: String,
    pub primary_thickness: i32,
    pub text_font: String,
    pub text_size: i32,
    pub text_bold_enabled: bool,
    pub text_italic_enabled: bool,
    pub text_border_enabled: bool,
    pub text_border_color_hex: String,
    pub text_border_thickness: i32,
    pub text_shadow_enabled: bool,
    pub border_shadow_enabled: bool,
    pub arrow_border_enabled: bool,
    pub arrow_border_color_hex: String,
    pub arrow_border_thickness: i32,
    pub arrow_shadow_enabled: bool,
    pub arrow_form_style: String,
    pub blur_radius: i32,
    pub blur_feather: i32,
    pub blur_invert_mode: bool,
    pub highlight_dim_percent: i32,
    pub highlight_invert_mode: bool,
    pub region_corner_radius: i32,
    pub magnifier_shape: String,
    pub magnifier_zoom: f64,
    pub magnifier_shadow_enabled: bool,
    pub performance_mode_enabled: bool,
}

impl Default for EditorUiSettings {
    fn default() -> Self {
        Self {
            primary_color_hex: DEFAULT_PRIMARY_COLOR.to_string(),
            primary_thickness: 4,
            text_font: "Geist Variable".to_string(),
            text_size: 38,
            text_bold_enabled: true,
            text_italic_enabled: false,
            text_border_enabled: false,
            text_border_color_hex: "#FFFFFFFF".to_string(),
            text_border_thickness: 1,
            text_shadow_enabled: true,
            border_shadow_enabled: true,
            arrow_border_enabled: false,
            arrow_border_color_hex: "#FF000000".to_string(),
            arrow_border_thickness: 1,
            arrow_shadow_enabled: true,
            arrow_form_style: "Tapered".to_string(),
            blur_radius: 6,
            blur_feather: 0,
            blur_invert_mode: false,
            highlight_dim_percent: 35,
            highlight_invert_mode: false,
            region_corner_radius: 8,
            magnifier_shape: "Circle".to_string(),
            magnifier_zoom: 2.0,
            magnifier_shadow_enabled: true,
            performance_mode_enabled: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub save_folder_path: Option<String>,
    pub screenshot_hotkey: HotkeySettings,
    pub live_draw_hotkey: HotkeySettings,
    pub screenshot_border_intensity: ScreenshotBorderIntensity,
    pub screenshot_quality_mode: ScreenshotQualityMode,
    pub show_screenshot_overlay_instructions: bool,
    pub minimize_to_tray_on_close: bool,
    pub run_at_startup: bool,
    pub global_hotkey_listeners_enabled: bool,
    pub capture_hotkey_enabled: bool,
    pub live_draw_enabled: bool,
    pub live_draw_stroke_thickness: i32,
    pub live_draw_free_draw_enabled: bool,
    pub live_draw_sparkle_enabled: bool,
    pub live_draw_shape_modifiers: LiveDrawShapeModifiers,
    pub editor: EditorUiSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            save_folder_path: None,
            screenshot_hotkey: HotkeySettings::screenshot_default(),
            live_draw_hotkey: HotkeySettings::live_draw_default(),
            screenshot_border_intensity: ScreenshotBorderIntensity::Bold,
            screenshot_quality_mode: ScreenshotQualityMode::Fast,
            show_screenshot_overlay_instructions: true,
            minimize_to_tray_on_close: true,
            run_at_startup: true,
            global_hotkey_listeners_enabled: true,
            capture_hotkey_enabled: true,
            live_draw_enabled: true,
            live_draw_stroke_thickness: 4,
            live_draw_free_draw_enabled: true,
            live_draw_sparkle_enabled: true,
            live_draw_shape_modifiers: LiveDrawShapeModifiers::default(),
            editor: EditorUiSettings::default(),
        }
    }
}

pub struct SettingsStore {
    path: PathBuf,
    inner: RwLock<AppSettings>,
}

impl SettingsStore {
    pub fn load(paths: &AppPaths) -> AppResult<Self> {
        let path = paths.settings_file();
        let (settings, migrated) = if path.exists() {
            let raw = std::fs::read_to_string(&path)?;
            match serde_json::from_str::<AppSettings>(&raw) {
                Ok(mut settings) => {
                    let migrated = migrate_settings(&mut settings);
                    (settings, migrated)
                }
                Err(error) => {
                    log::warn!("Settings JSON could not be parsed ({error}); using defaults.");
                    (AppSettings::default(), false)
                }
            }
        } else {
            let defaults = AppSettings::default();
            let json = serde_json::to_string_pretty(&defaults)?;
            std::fs::write(&path, json)?;
            (defaults, false)
        };
        if migrated {
            match serde_json::to_string_pretty(&settings) {
                Ok(json) => {
                    if let Err(error) = std::fs::write(&path, json) {
                        log::warn!("Failed to persist migrated settings: {error}");
                    }
                }
                Err(error) => log::warn!("Failed to serialize migrated settings: {error}"),
            }
        }
        Ok(Self {
            path,
            inner: RwLock::new(settings),
        })
    }

    pub fn get(&self) -> AppSettings {
        self.inner.read().clone()
    }

    pub fn replace(&self, settings: AppSettings) -> AppResult<AppSettings> {
        validate_settings(&settings)?;
        {
            *self.inner.write() = settings.clone();
        }
        self.persist()?;
        Ok(settings)
    }

    pub fn update(&self, mutate: impl FnOnce(&mut AppSettings)) -> AppResult<AppSettings> {
        let snapshot = {
            let mut guard = self.inner.write();
            mutate(&mut guard);
            validate_settings(&guard)?;
            guard.clone()
        };
        self.persist()?;
        Ok(snapshot)
    }

    pub fn reset(&self) -> AppResult<AppSettings> {
        self.replace(AppSettings::default())
    }

    fn persist(&self) -> AppResult<()> {
        let json = serde_json::to_string_pretty(&*self.inner.read())?;
        std::fs::write(&self.path, json)?;
        Ok(())
    }
}

pub fn default_save_folder() -> PathBuf {
    directories_desktop()
        .unwrap_or_else(std::env::temp_dir)
        .join("Helvety Screen Tools captures")
}

fn directories_desktop() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .map(|home| home.join("Desktop"))
    }
    #[cfg(target_os = "macos")]
    {
        dirs_home().map(|home| home.join("Desktop"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        dirs_home().map(|home| home.join("Desktop"))
    }
}

#[cfg(not(windows))]
fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

pub fn effective_save_folder(settings: &AppSettings) -> AppResult<PathBuf> {
    let folder = settings
        .save_folder_path
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(default_save_folder);
    if folder.as_os_str().is_empty() {
        return Err(AppError::msg("No save folder configured."));
    }
    crate::portable::ensure_dir(&folder)?;
    let probe = folder.join(".helvety-write-test");
    match std::fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = std::fs::remove_file(probe);
            Ok(folder)
        }
        Err(error) => Err(AppError::msg(format!(
            "Save folder is not writable ({error})."
        ))),
    }
}

fn migrate_settings(settings: &mut AppSettings) -> bool {
    if settings
        .editor
        .primary_color_hex
        .eq_ignore_ascii_case(LEGACY_PRIMARY_COLOR)
    {
        settings.editor.primary_color_hex = DEFAULT_PRIMARY_COLOR.to_string();
        return true;
    }
    false
}

fn validate_settings(settings: &AppSettings) -> AppResult<()> {
    validate_hotkey(&settings.screenshot_hotkey, "Screenshot")?;
    validate_hotkey(&settings.live_draw_hotkey, "Live Draw")?;
    if settings.screenshot_hotkey == settings.live_draw_hotkey {
        return Err(AppError::msg(
            "Screenshot and Live Draw hotkeys must be different.",
        ));
    }
    if !(1..=24).contains(&settings.live_draw_stroke_thickness) {
        return Err(AppError::msg("Live Draw line thickness must be 1–24."));
    }
    Ok(())
}

fn validate_hotkey(hotkey: &HotkeySettings, label: &str) -> AppResult<()> {
    if hotkey.sequence.is_empty() || hotkey.sequence.len() > MAX_HOTKEY_SEQUENCE_LENGTH {
        return Err(AppError::msg(format!(
            "{label} hotkey must use 1–{MAX_HOTKEY_SEQUENCE_LENGTH} keys."
        )));
    }
    Ok(())
}
