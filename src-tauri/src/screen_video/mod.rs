//! Screen Video: records a window or region to a small MP4 file. The area is chosen on the same
//! overlay as for a screenshot; a countdown and a frame then mark it without being recorded.

#[cfg(windows)]
mod mixer;
pub mod mp4;
#[cfg(windows)]
mod recorder;
#[cfg(windows)]
mod sound;
#[cfg(windows)]
mod thumbnail;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{AppError, AppResult};
use crate::hotkeys::HotkeySessionKind;
use crate::overlay::ActiveOverlay;

/// The encoder does not accept much less.
pub const MIN_EDGE: i32 = 64;

/// Where sound comes from.
#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SoundKind {
    /// Everything the computer plays.
    Computer,
    Microphone,
}

#[cfg(windows)]
#[derive(Debug, Clone)]
pub struct SoundSource {
    pub kind: SoundKind,
    /// The default device if not set.
    pub device: Option<String>,
}

#[derive(Serialize)]
pub struct SoundDevice {
    pub id: String,
    pub name: String,
}

/// The devices that sound can be recorded from.
#[derive(Serialize, Default)]
pub struct SoundDevices {
    pub outputs: Vec<SoundDevice>,
    pub microphones: Vec<SoundDevice>,
}

#[cfg(windows)]
pub fn sound_devices() -> AppResult<SoundDevices> {
    sound::devices().map_err(|error| AppError::msg(error.message()))
}

#[cfg(not(windows))]
pub fn sound_devices() -> AppResult<SoundDevices> {
    Ok(SoundDevices::default())
}

/// Lets the user choose what to record, or ends the recording that is running.
#[cfg(windows)]
pub fn toggle(app: &AppHandle) -> AppResult<()> {
    if stop(app) {
        return Ok(());
    }
    crate::capture::start_selection_session(app, HotkeySessionKind::ScreenVideo)
}

#[cfg(not(windows))]
pub fn toggle(_app: &AppHandle) -> AppResult<()> {
    Err(AppError::msg(
        "Screen Video is only available on Windows for now.",
    ))
}

/// Ends the selection, the countdown, or the recording. Returns whether there was one.
pub fn stop(app: &AppHandle) -> bool {
    app.state::<ActiveOverlay>()
        .cancel_if_kind(HotkeySessionKind::ScreenVideo)
}

/// Updates the tray menu and the sidebar.
fn show_state(app: &AppHandle, on: bool) {
    crate::tray::show_screen_video_state(app, on);
    let _ = app.emit("screen-video-changed", on);
}

/// A still picture of a video.
#[cfg(windows)]
pub fn thumbnail(path: &std::path::Path, size: u32) -> AppResult<image::RgbaImage> {
    thumbnail::create(path, size).map_err(|error| AppError::msg(error.message()))
}

#[cfg(not(windows))]
pub fn thumbnail(_path: &std::path::Path, _size: u32) -> AppResult<image::RgbaImage> {
    Err(AppError::msg(
        "Video thumbnails are only available on Windows for now.",
    ))
}

#[cfg(windows)]
pub use session::{is_on, overlay_init, shut_down, start};

#[cfg(windows)]
mod session {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    use super::*;
    use crate::geometry::Rect;
    use crate::notice::SessionNotice;
    use crate::overlay::{self, RecordingOverlayInit};
    use crate::settings::{
        AppSettings, SettingsStore, ensure_save_folder_dir, resolve_save_folder,
    };
    use parking_lot::{Condvar, Mutex};

    const COUNTDOWN: u32 = 3;
    const POLL: Duration = Duration::from_millis(20);
    /// The countdown starts without its window if that takes longer.
    const OVERLAY_TIMEOUT: Duration = Duration::from_secs(3);

    #[derive(Default)]
    pub struct ScreenVideo {
        on: AtomicBool,
        overlay: Mutex<Option<RecordingOverlayInit>>,
        overlay_ready: AtomicBool,
        /// Whether a file is being written.
        writing: Mutex<bool>,
        written: Condvar,
    }

    /// Whether an area is being recorded or about to be. Choosing the area does not count.
    pub fn is_on(app: &AppHandle) -> bool {
        app.state::<ScreenVideo>().on.load(Ordering::Relaxed)
    }

    /// What the frame around the area shows. Its page asks for this once it is ready.
    pub fn overlay_init(app: &AppHandle) -> AppResult<RecordingOverlayInit> {
        let state = app.state::<ScreenVideo>();
        let init = state.overlay.lock().clone();
        state.overlay_ready.store(true, Ordering::Relaxed);
        init.ok_or_else(|| AppError::msg("There is no recording."))
    }

    /// Records an area of the screen in the background. The session is already active and ends
    /// with the recording.
    pub fn start(app: &AppHandle, area: Rect, monitor: Rect) -> AppResult<()> {
        let state = app.state::<ScreenVideo>();
        let settings = app.state::<SettingsStore>().get();
        *state.overlay.lock() = Some(RecordingOverlayInit {
            area: Rect {
                x: area.x - monitor.x,
                y: area.y - monitor.y,
                ..area
            },
            monitor,
            intensity: settings.screenshot_border_intensity,
            computer_audio: settings.screen_video_computer_audio,
            microphone: settings.screen_video_microphone,
        });
        state.overlay_ready.store(false, Ordering::Relaxed);
        state.on.store(true, Ordering::Relaxed);
        let worker = app.clone();
        std::thread::Builder::new()
            .name("helvety-screen-video".into())
            .spawn(move || run(&worker, area, monitor))
            .map(|_| ())
            .map_err(|error| {
                state.on.store(false, Ordering::Relaxed);
                AppError::from(error)
            })
    }

    fn run(app: &AppHandle, area: Rect, monitor: Rect) {
        show_state(app, true);
        let result = record_and_save(app, area, monitor);
        overlay::close_recording_overlay(app);
        let state = app.state::<ScreenVideo>();
        *state.overlay.lock() = None;
        state.on.store(false, Ordering::Relaxed);
        app.state::<ActiveOverlay>().end();
        show_state(app, false);

        let notice = match result {
            Ok(None) => return,
            Ok(Some((path, problems))) => {
                let copied = crate::clipboard::copy_files(&[path.to_string_lossy().into_owned()]);
                crate::gallery::emit_changed(app);
                match copied {
                    Ok(()) if problems.is_empty() => SessionNotice::Success(
                        "Video saved and copied. Paste it into any chat.".into(),
                    ),
                    Ok(()) => SessionNotice::Warning(format!(
                        "Video saved and copied. {}",
                        problems.join(" ")
                    )),
                    Err(error) => {
                        log::warn!("Could not copy the video: {error}");
                        SessionNotice::Warning(
                            "Video saved, but it could not be copied to the clipboard.".into(),
                        )
                    }
                }
            }
            Err(error) => {
                log::error!("Screen Video failed: {error}");
                SessionNotice::Error(format!("Could not record the screen: {error}"))
            }
        };
        // Problems stay on screen until they are dismissed.
        if matches!(notice, SessionNotice::Success(_)) {
            crate::main_window::show_capture(app);
        } else {
            crate::main_window::show(app);
        }
        notice.show(app);
    }

    fn sound_sources(settings: &AppSettings) -> Vec<SoundSource> {
        let computer = settings.screen_video_computer_audio.then(|| SoundSource {
            kind: SoundKind::Computer,
            device: settings.screen_video_computer_audio_device.clone(),
        });
        let microphone = settings.screen_video_microphone.then(|| SoundSource {
            kind: SoundKind::Microphone,
            device: settings.screen_video_microphone_device.clone(),
        });
        computer.into_iter().chain(microphone).collect()
    }

    /// The file and what the user should know about its sound, or nothing when the countdown was
    /// canceled.
    fn record_and_save(
        app: &AppHandle,
        area: Rect,
        monitor: Rect,
    ) -> AppResult<Option<(PathBuf, Vec<String>)>> {
        let settings = app.state::<SettingsStore>().get();
        let folder = resolve_save_folder(app, &settings);
        ensure_save_folder_dir(&folder)?;
        if let Err(error) = overlay::show_recording_overlay(app, &monitor) {
            log::warn!("Could not show the recording frame: {error}");
        }

        let _writing = Writing::begin(app);
        let temp = folder.join(format!(".recording-{}.tmp", std::process::id()));
        let sound = sound_sources(&settings);
        let mut recorder =
            super::recorder::Recorder::prepare(&area, &temp, &sound).map_err(recording_error)?;
        if !count_down(app, || recorder.idle()) {
            return Ok(None);
        }
        overlay::show_recording_phase(app, 0);
        let problems = recorder
            .record(|| app.state::<ActiveOverlay>().take_cancel())
            .map_err(recording_error)?;
        overlay::close_recording_overlay(app);
        Ok(Some((save(&folder, &temp)?, problems)))
    }

    fn save(folder: &Path, temp: &Path) -> AppResult<PathBuf> {
        let path = crate::capture::save::new_capture_path(folder, "mp4");
        if let Err(error) = std::fs::rename(temp, &path) {
            let _ = std::fs::remove_file(temp);
            return Err(error.into());
        }
        Ok(path)
    }

    fn recording_error(error: windows::core::Error) -> AppError {
        AppError::msg(format!("{} ({:#010x})", error.message(), error.code().0))
    }

    /// Returns false when it was canceled.
    fn count_down(app: &AppHandle, mut idle: impl FnMut()) -> bool {
        let mut wait = |done: &dyn Fn() -> bool| {
            while !done() {
                if app.state::<ActiveOverlay>().take_cancel() {
                    return false;
                }
                idle();
                std::thread::sleep(POLL);
            }
            true
        };
        let opened = Instant::now();
        let ready = &app.state::<ScreenVideo>().overlay_ready;
        if !wait(&|| ready.load(Ordering::Relaxed) || opened.elapsed() > OVERLAY_TIMEOUT) {
            return false;
        }
        for seconds in (1..=COUNTDOWN).rev() {
            overlay::show_recording_phase(app, seconds);
            let shown = Instant::now();
            if !wait(&|| shown.elapsed() >= Duration::from_secs(1)) {
                return false;
            }
        }
        true
    }

    /// Marks that a file is being written, until dropped.
    struct Writing<'a>(&'a AppHandle);

    impl<'a> Writing<'a> {
        fn begin(app: &'a AppHandle) -> Self {
            *app.state::<ScreenVideo>().writing.lock() = true;
            Self(app)
        }
    }

    impl Drop for Writing<'_> {
        fn drop(&mut self) {
            let state = self.0.state::<ScreenVideo>();
            *state.writing.lock() = false;
            state.written.notify_all();
        }
    }

    /// Completes the video before the process ends.
    pub fn shut_down(app: &AppHandle) {
        if !stop(app) {
            return;
        }
        let state = app.state::<ScreenVideo>();
        let mut writing = state.writing.lock();
        state
            .written
            .wait_while_for(&mut writing, |writing| *writing, Duration::from_secs(10));
    }
}

#[cfg(windows)]
pub use session::ScreenVideo;

#[cfg(not(windows))]
#[derive(Default)]
pub struct ScreenVideo {}

#[cfg(not(windows))]
pub fn is_on(_app: &AppHandle) -> bool {
    false
}

#[cfg(not(windows))]
pub fn shut_down(_app: &AppHandle) {}

#[cfg(not(windows))]
pub fn overlay_init(_app: &AppHandle) -> AppResult<crate::overlay::RecordingOverlayInit> {
    Err(AppError::msg("There is no recording."))
}

#[cfg(not(windows))]
pub fn start(
    app: &AppHandle,
    _area: crate::geometry::Rect,
    _monitor: crate::geometry::Rect,
) -> AppResult<()> {
    toggle(app)
}
