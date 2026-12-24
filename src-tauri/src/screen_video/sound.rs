//! Captures what the computer plays and the microphone, each on its own thread.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::E_ACCESSDENIED;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
    CoUninitialize, STGM_READ,
};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::core::{HSTRING, Result};

use super::mixer::{CHANNELS, Frame, SAMPLE_RATE, Track};
use super::{SoundDevice, SoundDevices, SoundKind, SoundSource};

/// Windows counts time in units of 100 nanoseconds.
const TICKS_PER_SECOND: i64 = 10_000_000;
const BUFFER_TICKS: i64 = TICKS_PER_SECOND;
const POLL: Duration = Duration::from_millis(10);
/// How often to look for another default device, or one that was connected again.
const DEVICE_CHECK: Duration = Duration::from_secs(1);
const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;

/// The sound of a recording. Dropping it stops the devices.
pub struct Sound(Vec<Capture>);

impl Sound {
    /// Opens the devices in the background, since some take seconds. Nothing is kept until
    /// `begin`.
    pub fn open(sources: &[SoundSource]) -> Self {
        Self(sources.iter().cloned().map(Capture::start).collect())
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The recording starts now.
    pub fn begin(&self) {
        let now = now();
        for capture in &self.0 {
            capture.shared.state.lock().started = Some(now);
        }
    }

    /// The next frames of all devices together.
    pub fn mix(&self, frames: usize) -> Vec<Frame> {
        let mut mix = vec![[0.0; CHANNELS]; frames];
        for capture in &self.0 {
            capture.shared.state.lock().track.mix_into(&mut mix);
        }
        mix
    }

    /// What the user should know about sound that is missing or from another device.
    pub fn problems(&self) -> Vec<String> {
        self.0.iter().filter_map(Capture::problem).collect()
    }
}

struct Capture {
    source: SoundSource,
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

#[derive(Default)]
struct Shared {
    stop: AtomicBool,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// When the recording started, in ticks. Earlier sound is thrown away.
    started: Option<i64>,
    track: Track,
    connected: bool,
    /// The default device stood in for the chosen one.
    replaced: bool,
    error: Option<windows::core::Error>,
}

impl Capture {
    fn start(source: SoundSource) -> Self {
        let shared = Arc::new(Shared::default());
        let thread = std::thread::Builder::new()
            .name("helvety-screen-video-sound".into())
            .spawn({
                let (source, shared) = (source.clone(), Arc::clone(&shared));
                move || run(&source, &shared)
            })
            .inspect_err(|error| log::error!("Could not start the sound thread: {error}"))
            .ok();
        Self {
            source,
            shared,
            thread,
        }
    }

    fn problem(&self) -> Option<String> {
        let state = self.shared.state.lock();
        let microphone = self.source.kind == SoundKind::Microphone;
        if !state.connected {
            let blocked = state
                .error
                .as_ref()
                .is_some_and(|error| error.code() == E_ACCESSDENIED);
            return Some(
                match (microphone, blocked) {
                    (true, true) => {
                        "The microphone is missing, because Windows blocks it for desktop apps. You can allow it in the Windows settings under Privacy & security, Microphone."
                    }
                    (true, false) => "The microphone is missing, because none could be used.",
                    (false, _) => {
                        "The computer audio is missing, because no output device could be used."
                    }
                }
                .into(),
            );
        }
        let device = if microphone {
            "microphone"
        } else {
            "output device"
        };
        state.replaced.then(|| {
            format!("The chosen {device} was not connected, so the default one was recorded.")
        })
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.shared.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// Follows the device until told to stop, also when it is unplugged or the default changes.
fn run(source: &SoundSource, shared: &Shared) {
    let _com = Com::start();
    let stopped = || shared.stop.load(Ordering::Relaxed);
    while !stopped() {
        let result = Stream::open(source).and_then(|stream| {
            {
                let mut state = shared.state.lock();
                state.connected = true;
                state.replaced |= stream.replaces_chosen;
            }
            stream.capture(source, shared)
        });
        let Err(error) = result else { continue };
        let failed = Instant::now();
        let mut state = shared.state.lock();
        if state.error.as_ref().map(|last| last.code()) != Some(error.code()) {
            log::warn!("Could not record {:?}: {error}", source.kind);
        }
        state.error = Some(error);
        drop(state);
        while !stopped() && failed.elapsed() < DEVICE_CHECK {
            std::thread::sleep(POLL);
        }
    }
}

struct Stream {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    device_id: String,
    replaces_chosen: bool,
}

impl Stream {
    fn open(source: &SoundSource) -> Result<Self> {
        let (device, replaces_chosen) = find_device(source)?;
        let block = (CHANNELS * size_of::<f32>()) as u16;
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_IEEE_FLOAT,
            nChannels: CHANNELS as u16,
            nSamplesPerSec: SAMPLE_RATE,
            nAvgBytesPerSec: SAMPLE_RATE * u32::from(block),
            nBlockAlign: block,
            wBitsPerSample: 32,
            cbSize: 0,
        };
        // Windows converts from whatever format the device uses.
        let mut flags =
            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        if source.kind == SoundKind::Computer {
            flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
        }
        unsafe {
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                flags,
                BUFFER_TICKS,
                0,
                &format,
                None,
            )?;
            let capture = client.GetService()?;
            client.Start()?;
            Ok(Self {
                client,
                capture,
                device_id: device_id(&device)?,
                replaces_chosen,
            })
        }
    }

    /// Returns when told to stop or when another device should be used.
    fn capture(&self, source: &SoundSource, shared: &Shared) -> Result<()> {
        let mut checked = Instant::now();
        while !shared.stop.load(Ordering::Relaxed) {
            self.read(shared)?;
            if checked.elapsed() >= DEVICE_CHECK {
                checked = Instant::now();
                let (device, _) = find_device(source)?;
                if unsafe { device_id(&device) }? != self.device_id {
                    return Ok(());
                }
            }
            std::thread::sleep(POLL);
        }
        Ok(())
    }

    fn read(&self, shared: &Shared) -> Result<()> {
        while unsafe { self.capture.GetNextPacketSize() }? > 0 {
            let (mut data, mut count, mut flags, mut time) = (std::ptr::null_mut(), 0, 0, 0);
            unsafe {
                self.capture
                    .GetBuffer(&mut data, &mut count, &mut flags, None, Some(&mut time))?;
            }
            let has = |flag: _AUDCLNT_BUFFERFLAGS| flags & flag.0 as u32 != 0;
            let silence;
            let frames: &[Frame] = if data.is_null() || has(AUDCLNT_BUFFERFLAGS_SILENT) {
                silence = vec![[0.0; CHANNELS]; count as usize];
                &silence
            } else {
                unsafe { std::slice::from_raw_parts(data.cast(), count as usize) }
            };
            {
                let mut state = shared.state.lock();
                if let Some(started) = state.started {
                    let position = if has(AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR) {
                        None
                    } else {
                        Some((time as i64 - started) * i64::from(SAMPLE_RATE) / TICKS_PER_SECOND)
                    };
                    state.track.push(position, frames);
                }
            }
            unsafe { self.capture.ReleaseBuffer(count) }?;
        }
        Ok(())
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        let _ = unsafe { self.client.Stop() };
    }
}

/// The chosen device, or the default one when none is chosen or it is not connected. Also returns
/// whether it replaces the chosen one.
fn find_device(source: &SoundSource) -> Result<(IMMDevice, bool)> {
    let devices = device_enumerator()?;
    if let Some(id) = &source.device {
        let chosen = unsafe { devices.GetDevice(&HSTRING::from(id)) };
        if let Ok(device) = chosen
            && unsafe { device.GetState() }? == DEVICE_STATE_ACTIVE
        {
            return Ok((device, false));
        }
    }
    let device = unsafe { devices.GetDefaultAudioEndpoint(direction(source.kind), eConsole) }?;
    Ok((device, source.device.is_some()))
}

fn direction(kind: SoundKind) -> EDataFlow {
    match kind {
        SoundKind::Computer => eRender,
        SoundKind::Microphone => eCapture,
    }
}

fn device_enumerator() -> Result<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}

/// The caller has to have started COM.
unsafe fn device_id(device: &IMMDevice) -> Result<String> {
    unsafe {
        let id = device.GetId()?;
        let text = String::from_utf16_lossy(id.as_wide());
        CoTaskMemFree(Some(id.as_ptr().cast()));
        Ok(text)
    }
}

/// The connected devices to choose from.
pub fn devices() -> Result<SoundDevices> {
    let _com = Com::start();
    let list = |kind| -> Result<Vec<SoundDevice>> {
        unsafe {
            let found =
                device_enumerator()?.EnumAudioEndpoints(direction(kind), DEVICE_STATE_ACTIVE)?;
            (0..found.GetCount()?)
                .map(|index| {
                    let device = found.Item(index)?;
                    let name = device
                        .OpenPropertyStore(STGM_READ)?
                        .GetValue(&PKEY_Device_FriendlyName)?
                        .to_string();
                    Ok(SoundDevice {
                        id: device_id(&device)?,
                        name,
                    })
                })
                .collect()
        }
    };
    Ok(SoundDevices {
        outputs: list(SoundKind::Computer)?,
        microphones: list(SoundKind::Microphone)?,
    })
}

/// The clock that sound packets are stamped with, in ticks.
fn now() -> i64 {
    let (mut count, mut frequency) = (0, 1);
    unsafe {
        // Both cannot fail on supported versions of Windows.
        let _ = QueryPerformanceCounter(&mut count);
        let _ = QueryPerformanceFrequency(&mut frequency);
    }
    (i128::from(count) * i128::from(TICKS_PER_SECOND) / i128::from(frequency)) as i64
}

/// COM on the current thread, until dropped.
struct Com(bool);

impl Com {
    fn start() -> Self {
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}
