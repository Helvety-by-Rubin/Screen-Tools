use std::fs::OpenOptions;
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::paths::{AppPaths, default_save_folder};

pub const MAX_HOTKEY_SEQUENCE_LENGTH: usize = 5;
pub const MOD_SHIFT: u32 = 0x0004;
pub const VK_S: u32 = 0x53;
pub const VK_D: u32 = 0x44;

/// Helvety fuchsia, used for annotation strokes at full opacity.
const DEFAULT_PRIMARY_COLOR: &str = "#FF0066";
/// Opaque pink default (`#AARRGGBB`) used before 0.1.1; migrated on load.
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
        }
    }
}

/// Look of the next Live Draw stroke; speed and saturation are percentages.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveDrawBrush {
    pub thickness: i32,
    pub speed: i32,
    pub saturation: i32,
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
    /// Missing in settings files from versions without the updater.
    #[serde(default = "enabled")]
    pub check_for_updates: bool,
    pub global_hotkey_listeners_enabled: bool,
    pub capture_hotkey_enabled: bool,
    pub live_draw_enabled: bool,
    pub live_draw_stroke_thickness: i32,
    /// Missing in settings files from before the Live Draw scroll controls.
    #[serde(default = "full_percent")]
    pub live_draw_animation_speed: i32,
    #[serde(default = "full_percent")]
    pub live_draw_color_saturation: i32,
    pub live_draw_free_draw_enabled: bool,
    pub live_draw_sparkle_enabled: bool,
    pub live_draw_shape_modifiers: LiveDrawShapeModifiers,
    pub editor: EditorUiSettings,
}

fn enabled() -> bool {
    true
}

fn full_percent() -> i32 {
    100
}

const STROKE_THICKNESS_RANGE: RangeInclusive<i32> = 1..=24;
const ANIMATION_SPEED_RANGE: RangeInclusive<i32> = 0..=300;
const COLOR_SATURATION_RANGE: RangeInclusive<i32> = 0..=100;

impl AppSettings {
    pub fn live_draw_brush(&self) -> LiveDrawBrush {
        LiveDrawBrush {
            thickness: self.live_draw_stroke_thickness,
            speed: self.live_draw_animation_speed,
            saturation: self.live_draw_color_saturation,
        }
    }

    pub fn set_live_draw_brush(&mut self, brush: LiveDrawBrush) {
        self.live_draw_stroke_thickness = clamp(brush.thickness, STROKE_THICKNESS_RANGE);
        self.live_draw_animation_speed = clamp(brush.speed, ANIMATION_SPEED_RANGE);
        self.live_draw_color_saturation = clamp(brush.saturation, COLOR_SATURATION_RANGE);
    }
}

fn clamp(value: i32, range: RangeInclusive<i32>) -> i32 {
    value.clamp(*range.start(), *range.end())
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
            check_for_updates: true,
            global_hotkey_listeners_enabled: true,
            capture_hotkey_enabled: true,
            live_draw_enabled: true,
            live_draw_stroke_thickness: 4,
            live_draw_animation_speed: 100,
            live_draw_color_saturation: 100,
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

    pub fn replace(&self, mut settings: AppSettings) -> AppResult<AppSettings> {
        normalize_save_folder_path(&mut settings);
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
            normalize_save_folder_path(&mut guard);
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

/// Returns the configured save folder path, or the OS-appropriate default if
/// none is set. Pure path resolution: does not create or probe the directory.
pub fn resolve_save_folder(app: &AppHandle, settings: &AppSettings) -> PathBuf {
    resolve_save_folder_with_default(settings, || default_save_folder(app))
}

fn resolve_save_folder_with_default(
    settings: &AppSettings,
    default: impl FnOnce() -> PathBuf,
) -> PathBuf {
    settings
        .save_folder_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default)
}

/// Ensures `folder` exists as a directory (creating it lazily if needed).
pub fn ensure_save_folder_dir(folder: &Path) -> AppResult<()> {
    if folder.as_os_str().is_empty() {
        return Err(AppError::msg("No save folder configured."));
    }
    if folder.exists() && !folder.is_dir() {
        return Err(AppError::msg("The save location is a file, not a folder."));
    }
    crate::portable::ensure_dir(folder)
        .map_err(|error| AppError::msg(format!("Could not create save folder ({error}).")))
}

static WRITE_PROBE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Verifies that `folder` is an existing (or creatable) writable directory
/// using a unique probe file so concurrent checks never collide.
pub fn verify_writable_dir(folder: &Path) -> AppResult<()> {
    ensure_save_folder_dir(folder)?;
    let probe = folder.join(format!(
        ".helvety-write-test-{}-{}",
        std::process::id(),
        WRITE_PROBE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(file) => {
            drop(file);
            let _ = std::fs::remove_file(&probe);
            Ok(())
        }
        Err(error) => Err(AppError::msg(format!(
            "Save folder is not writable ({error})."
        ))),
    }
}

fn normalize_save_folder_path(settings: &mut AppSettings) {
    settings.save_folder_path = settings
        .save_folder_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);
}

fn migrate_settings(settings: &mut AppSettings) -> bool {
    let mut changed = false;
    let normalized = settings
        .save_folder_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);
    if normalized != settings.save_folder_path {
        settings.save_folder_path = normalized;
        changed = true;
    }
    if settings
        .editor
        .primary_color_hex
        .eq_ignore_ascii_case(LEGACY_PRIMARY_COLOR)
    {
        settings.editor.primary_color_hex = DEFAULT_PRIMARY_COLOR.to_string();
        changed = true;
    }
    changed
}

fn validate_settings(settings: &AppSettings) -> AppResult<()> {
    validate_hotkey(&settings.screenshot_hotkey, "Screenshot")?;
    validate_hotkey(&settings.live_draw_hotkey, "Live Draw")?;
    if settings.screenshot_hotkey == settings.live_draw_hotkey {
        return Err(AppError::msg(
            "Screenshot and Live Draw hotkeys must be different.",
        ));
    }
    if !STROKE_THICKNESS_RANGE.contains(&settings.live_draw_stroke_thickness) {
        return Err(AppError::msg("Live Draw line thickness must be 1–24."));
    }
    if !ANIMATION_SPEED_RANGE.contains(&settings.live_draw_animation_speed) {
        return Err(AppError::msg(
            "Live Draw animation speed must be 0–300 percent.",
        ));
    }
    if !COLOR_SATURATION_RANGE.contains(&settings.live_draw_color_saturation) {
        return Err(AppError::msg(
            "Live Draw color saturation must be 0–100 percent.",
        ));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_settings_files_keep_their_values() {
        let settings = AppSettings {
            live_draw_stroke_thickness: 9,
            ..Default::default()
        };
        let mut json = serde_json::to_value(&settings).expect("serialize");
        let object = json.as_object_mut().expect("object");
        for added_later in [
            "checkForUpdates",
            "liveDrawAnimationSpeed",
            "liveDrawColorSaturation",
        ] {
            assert!(object.remove(added_later).is_some(), "{added_later}");
        }
        let loaded: AppSettings = serde_json::from_value(json).expect("deserialize");
        assert_eq!(loaded, settings);
    }

    #[test]
    fn live_draw_brush_is_kept_within_valid_limits() {
        let mut settings = AppSettings::default();
        let brush = LiveDrawBrush {
            thickness: 12,
            speed: 0,
            saturation: 40,
        };
        settings.set_live_draw_brush(brush);
        assert_eq!(settings.live_draw_brush(), brush);

        settings.set_live_draw_brush(LiveDrawBrush {
            thickness: 0,
            speed: 900,
            saturation: -5,
        });
        assert_eq!(
            settings.live_draw_brush(),
            LiveDrawBrush {
                thickness: 1,
                speed: 300,
                saturation: 0,
            }
        );
        validate_settings(&settings).expect("clamped brush is valid");
    }

    #[test]
    fn resolve_uses_default_when_unset_or_blank() {
        let mut settings = AppSettings::default();
        assert_eq!(
            resolve_save_folder_with_default(&settings, || PathBuf::from("/default/dir")),
            PathBuf::from("/default/dir")
        );

        settings.save_folder_path = Some("   ".to_string());
        assert_eq!(
            resolve_save_folder_with_default(&settings, || PathBuf::from("/default/dir")),
            PathBuf::from("/default/dir")
        );
    }

    #[test]
    fn resolve_trims_custom_path() {
        let settings = AppSettings {
            save_folder_path: Some("  /custom/captures  ".to_string()),
            ..Default::default()
        };
        assert_eq!(
            resolve_save_folder_with_default(&settings, || PathBuf::from("/default/dir")),
            PathBuf::from("/custom/captures")
        );
    }

    #[test]
    fn verify_writable_dir_creates_missing_dir_and_cleans_probe() {
        let root = tempfile::tempdir().expect("tempdir");
        let target = root.path().join("nested").join("Helvety Screen Tools");
        assert!(!target.exists());

        verify_writable_dir(&target).expect("should create and verify writable dir");
        assert!(target.is_dir());

        let entries: Vec<_> = std::fs::read_dir(&target).expect("read_dir").collect();
        assert!(entries.is_empty(), "probe file should be removed");
    }

    #[test]
    fn verify_writable_dir_rejects_file_path() {
        let root = tempfile::tempdir().expect("tempdir");
        let file = root.path().join("not-a-dir");
        std::fs::write(&file, b"hello").expect("write file");

        let err = verify_writable_dir(&file).expect_err("file path must fail");
        assert!(err.to_string().contains("not a folder"));
    }
}
