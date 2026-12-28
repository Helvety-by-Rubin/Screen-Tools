//! Records a part of a monitor to an MP4 file with the capture and H.264 encoder of Windows.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use windows::Foundation::TypedEventHandler;
use windows::Graphics::Capture::{
    Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HMODULE, POINT, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_NV12, DXGI_RATIONAL, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::{HMONITOR, MONITOR_DEFAULTTONEAREST, MonitorFromPoint};
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Power::{
    ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
};
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize};
use windows::core::{HSTRING, Interface, Result, factory};

use super::SoundSource;
use super::mixer::{self, CHANNELS, SAMPLE_RATE};
use super::sound::Sound;
use crate::geometry::Rect;

const FRAMES_PER_SECOND: u32 = 30;
/// Media Foundation counts time in units of 100 nanoseconds.
const TICKS_PER_SECOND: u64 = 10_000_000;
/// Larger recordings are scaled down to about 1920 × 1200 pixels, which keeps text readable and
/// files small.
const MAX_PIXELS: f64 = 1920.0 * 1200.0;
/// The widest and tallest H.264 video that phones and browsers reliably play.
const MAX_EDGE: f64 = 4096.0;
/// 1–100. The bit rate follows the content, so a still screen takes almost no space.
const QUALITY: u32 = 70;
const SECONDS_BETWEEN_KEY_FRAMES: u32 = 5;
const FIRST_FRAME_TIMEOUT: Duration = Duration::from_secs(3);
/// Without a picture for this long, the computer was asleep or too busy to go on.
const LONGEST_GAP: Duration = Duration::from_secs(5);
/// 128 kbit/s, about 1 MB per minute.
const SOUND_BYTES_PER_SECOND: u32 = 16_000;
/// Sound is written this much later than the picture, since devices deliver it with a delay.
const SOUND_DELAY: Duration = Duration::from_millis(250);
/// How long to wait for the last sound at the end.
const SOUND_TAIL: Duration = Duration::from_millis(120);

/// Everything WinRT and Media Foundation need on the recording thread.
struct Platform;

impl Platform {
    fn start() -> Result<Self> {
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED)?;
            if let Err(error) = MFStartup(MF_VERSION, MFSTARTUP_LITE) {
                RoUninitialize();
                return Err(error);
            }
        }
        Ok(Self)
    }
}

impl Drop for Platform {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            RoUninitialize();
        }
    }
}

/// Keeps the computer and its screen on, until dropped on the same thread.
struct Awake;

impl Awake {
    fn start() -> Self {
        unsafe {
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
        };
        Self
    }
}

impl Drop for Awake {
    fn drop(&mut self) {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    }
}

/// Belongs to the thread that created it. The fields are released in this order.
pub struct Recorder {
    writer: Mp4Writer,
    converter: Converter,
    source: ScreenSource,
    sound: Sound,
    _platform: Platform,
}

impl Recorder {
    /// Starts capturing, so that `record` can begin without a delay. The area is in screen pixels
    /// and has to be on one monitor.
    pub fn prepare(area: &Rect, output: &Path, sound: &[SoundSource]) -> Result<Self> {
        let platform = Platform::start()?;
        let device = create_device()?;
        let source = ScreenSource::start(&device, area)?;
        let (width, height) = video_size(area.width as u32, area.height as u32);
        let converter = Converter::new(&device, &source, area, width, height)?;
        let writer = Mp4Writer::create(output, width, height, !sound.is_empty())?;
        Ok(Self {
            writer,
            converter,
            source,
            sound: Sound::open(sound),
            _platform: platform,
        })
    }

    /// Keeps the captured picture current while the recording has not started yet.
    pub fn idle(&mut self) {
        self.source.update();
    }

    /// Records until `stop` returns true or the monitor changes, and completes the file. Returns
    /// what the user should know about the sound, or about an early end.
    pub fn record(mut self, stop: impl FnMut() -> bool) -> Result<Vec<String>> {
        let _awake = Awake::start();
        let waiting_since = Instant::now();
        while !self.source.update() && !self.source.has_frame() {
            if waiting_since.elapsed() > FIRST_FRAME_TIMEOUT {
                return Err(windows::core::Error::new(
                    windows::Win32::Foundation::E_FAIL,
                    "The screen delivered no picture.",
                ));
            }
            std::thread::sleep(Duration::from_millis(5));
        }

        let mut frames = 0;
        let written = self.write_until(stop, &mut frames);
        let mut problems = self.sound.problems();
        match written {
            Ok(true) => {}
            Ok(false) => {
                problems.push("It ended early because the computer was asleep or too busy.".into());
            }
            Err(error) if frames == 0 => return Err(error),
            Err(error) => {
                log::error!("The recording ended early: {error}");
                problems.push(format!("It ended early: {}", error.message()));
            }
        }
        self.writer.finish()?;
        Ok(problems)
    }

    /// Writes picture and sound, and counts the frames of the picture. Returns false after
    /// a gap that is too long.
    fn write_until(
        &mut self,
        mut stop: impl FnMut() -> bool,
        next_frame: &mut u64,
    ) -> Result<bool> {
        let longest_gap = LONGEST_GAP.as_secs() * u64::from(FRAMES_PER_SECOND);
        let started = Instant::now();
        self.sound.begin();
        let mut picture = None;
        let mut gap = false;
        loop {
            let ending = stop() || self.source.has_ended();
            let changed = self.source.update();
            let frame =
                started.elapsed().as_nanos() as u64 * u64::from(FRAMES_PER_SECOND) / 1_000_000_000;
            if frame > *next_frame + longest_gap {
                gap = true;
                break;
            }
            if frame >= *next_frame {
                // Encoding the same picture again costs next to nothing.
                let current = match picture.take() {
                    Some(same) if !changed => same,
                    _ => self.converter.convert(&self.source)?,
                };
                self.writer.write(&current, frame)?;
                picture = Some(current);
                *next_frame = frame + 1;
                self.write_sound(started.elapsed().saturating_sub(SOUND_DELAY))?;
            } else if changed {
                picture = None;
            }
            if ending {
                break;
            }
            let due = Duration::from_nanos(
                *next_frame * 1_000_000_000 / u64::from(FRAMES_PER_SECOND) + 1,
            );
            std::thread::sleep(due.saturating_sub(started.elapsed()));
        }
        if !self.sound.is_empty() {
            std::thread::sleep(SOUND_TAIL);
            // As long as the picture.
            self.write_sound(Duration::from_nanos(
                *next_frame * 1_000_000_000 / u64::from(FRAMES_PER_SECOND),
            ))?;
        }
        Ok(!gap)
    }

    /// Writes the sound up to a moment of the recording.
    fn write_sound(&mut self, until: Duration) -> Result<()> {
        if self.sound.is_empty() {
            return Ok(());
        }
        let end = (until.as_nanos() * u128::from(SAMPLE_RATE) / 1_000_000_000) as u64;
        let frames = end.saturating_sub(self.writer.sound_frames);
        if frames > 0 {
            self.writer.write_sound(&self.sound.mix(frames as usize))?;
        }
        Ok(())
    }
}

/// Fits the area into the size limits. H.264 with NV12 needs even numbers.
fn video_size(width: u32, height: u32) -> (u32, u32) {
    let (w, h) = (f64::from(width), f64::from(height));
    let scale = (MAX_PIXELS / (w * h))
        .sqrt()
        .min(MAX_EDGE / w.max(h))
        .min(1.0);
    let even = |length: f64| ((length * scale) as u32 & !1).max(2);
    (even(w), even(h))
}

fn create_device() -> Result<ID3D11Device> {
    let mut device = None;
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            None,
        )?;
    }
    let device: ID3D11Device = created(device)?;
    // The capture uses the device from its own threads.
    let context = unsafe { device.GetImmediateContext() }?;
    let _ = unsafe {
        context
            .cast::<ID3D11Multithread>()?
            .SetMultithreadProtected(true)
    };
    Ok(device)
}

fn created<T>(value: Option<T>) -> Result<T> {
    value.ok_or_else(|| windows::Win32::Foundation::E_POINTER.into())
}

/// The live picture of a monitor, including the mouse cursor.
struct ScreenSource {
    session: GraphicsCaptureSession,
    pool: Direct3D11CaptureFramePool,
    frame: Option<Direct3D11CaptureFrame>,
    size: SizeInt32,
    origin: (i32, i32),
    ended: Arc<AtomicBool>,
}

impl ScreenSource {
    fn start(device: &ID3D11Device, area: &Rect) -> Result<Self> {
        let center = POINT {
            x: area.x + area.width / 2,
            y: area.y + area.height / 2,
        };
        let monitor = unsafe { MonitorFromPoint(center, MONITOR_DEFAULTTONEAREST) };
        let origin = monitor_origin(monitor)?;
        let item: GraphicsCaptureItem = unsafe {
            factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?
                .CreateForMonitor(monitor)?
        };
        let size = item.Size()?;
        let dxgi: IDXGIDevice = device.cast()?;
        let direct3d: IDirect3DDevice =
            unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }?.cast()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &direct3d,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            3,
            size,
        )?;
        let session = pool.CreateCaptureSession(&item)?;
        // Windows 10 does not know this setting and always shows its yellow border.
        let _ = session.SetIsBorderRequired(false);

        let ended = Arc::new(AtomicBool::new(false));
        let closed = Arc::clone(&ended);
        item.Closed(&TypedEventHandler::new(move |_, _| {
            closed.store(true, Ordering::Relaxed);
            Ok(())
        }))?;
        session.StartCapture()?;
        Ok(Self {
            session,
            pool,
            frame: None,
            size,
            origin,
            ended,
        })
    }

    /// Switches to the latest frame. Returns whether there is a new one.
    fn update(&mut self) -> bool {
        let mut changed = false;
        while let Ok(frame) = self.pool.TryGetNextFrame() {
            // The selected area means something else after the resolution changed.
            if frame.ContentSize().is_ok_and(|size| size != self.size) {
                self.ended.store(true, Ordering::Relaxed);
                let _ = frame.Close();
                break;
            }
            if let Some(previous) = self.frame.replace(frame) {
                let _ = previous.Close();
            }
            changed = true;
        }
        changed
    }

    fn has_frame(&self) -> bool {
        self.frame.is_some()
    }

    fn has_ended(&self) -> bool {
        self.ended.load(Ordering::Relaxed)
    }

    fn texture(&self) -> Result<ID3D11Texture2D> {
        let frame = created(self.frame.as_ref())?;
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
        unsafe { access.GetInterface() }
    }
}

impl Drop for ScreenSource {
    fn drop(&mut self) {
        if let Some(frame) = self.frame.take() {
            let _ = frame.Close();
        }
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

fn monitor_origin(monitor: HMONITOR) -> Result<(i32, i32)> {
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};

    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe { GetMonitorInfoW(monitor, &mut info) }.ok()?;
    Ok((info.rcMonitor.left, info.rcMonitor.top))
}

/// Cuts the area out of the screen, scales it, and turns it into the colors video uses, all on the
/// graphics card.
struct Converter {
    device: ID3D11VideoDevice,
    context: ID3D11DeviceContext,
    video: ID3D11VideoContext,
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    target: ID3D11Texture2D,
    target_view: ID3D11VideoProcessorOutputView,
    readable: ID3D11Texture2D,
    width: u32,
    height: u32,
}

impl Converter {
    fn new(
        device: &ID3D11Device,
        source: &ScreenSource,
        area: &Rect,
        width: u32,
        height: u32,
    ) -> Result<Self> {
        let context = unsafe { device.GetImmediateContext() }?;
        let video: ID3D11VideoContext = context.cast()?;
        let video_device: ID3D11VideoDevice = device.cast()?;
        let rate = DXGI_RATIONAL {
            Numerator: FRAMES_PER_SECOND,
            Denominator: 1,
        };
        let content = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
            InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            InputFrameRate: rate,
            InputWidth: source.size.Width as u32,
            InputHeight: source.size.Height as u32,
            OutputFrameRate: rate,
            OutputWidth: width,
            OutputHeight: height,
            Usage: D3D11_VIDEO_USAGE_OPTIMAL_QUALITY,
        };
        let enumerator = unsafe { video_device.CreateVideoProcessorEnumerator(&content) }?;
        let processor = unsafe { video_device.CreateVideoProcessor(&enumerator, 0) }?;

        let mut description = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_NV12,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
            ..Default::default()
        };
        let mut target = None;
        unsafe { device.CreateTexture2D(&description, None, Some(&mut target)) }?;
        let target = created(target)?;
        description.Usage = D3D11_USAGE_STAGING;
        description.BindFlags = 0;
        description.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        let mut readable = None;
        unsafe { device.CreateTexture2D(&description, None, Some(&mut readable)) }?;
        let readable = created(readable)?;

        let view = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
            ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
            ..Default::default()
        };
        let mut target_view = None;
        unsafe {
            video_device.CreateVideoProcessorOutputView(
                &target,
                &enumerator,
                &view,
                Some(&mut target_view),
            )
        }?;
        let target_view = created(target_view)?;

        let left = area.x - source.origin.0;
        let top = area.y - source.origin.1;
        let crop = RECT {
            left,
            top,
            right: left + area.width,
            bottom: top + area.height,
        };
        unsafe {
            video.VideoProcessorSetStreamSourceRect(&processor, 0, true, Some(&crop));
            // Drivers may otherwise "improve" the picture, which only makes text worse.
            video.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            video.VideoProcessorSetStreamColorSpace(&processor, 0, &FULL_RANGE_RGB);
            video.VideoProcessorSetOutputColorSpace(&processor, &BT709_VIDEO);
        }
        Ok(Self {
            device: video_device,
            context,
            video,
            enumerator,
            processor,
            target,
            target_view,
            readable,
            width,
            height,
        })
    }

    /// The current picture in the NV12 format: all brightness rows, then the color rows.
    fn convert(&self, source: &ScreenSource) -> Result<IMFMediaBuffer> {
        let view = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            ..Default::default()
        };
        let mut input = None;
        unsafe {
            self.device.CreateVideoProcessorInputView(
                &source.texture()?,
                &self.enumerator,
                &view,
                Some(&mut input),
            )?;
        }
        let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
            Enable: true.into(),
            pInputSurface: std::mem::ManuallyDrop::new(input),
            ..Default::default()
        };
        let drawn = unsafe {
            self.video.VideoProcessorBlt(
                &self.processor,
                &self.target_view,
                0,
                std::slice::from_ref(&stream),
            )
        };
        // The stream structure does not release the view by itself.
        unsafe { std::mem::ManuallyDrop::drop(&mut stream.pInputSurface) };
        drawn?;

        let size = self.width * self.height * 3 / 2;
        let buffer = unsafe { MFCreateMemoryBuffer(size) }?;
        unsafe {
            self.context.CopyResource(&self.readable, &self.target);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&self.readable, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let mut bytes = std::ptr::null_mut();
            let locked = buffer.Lock(&mut bytes, None, None);
            if locked.is_ok() {
                let width = self.width as usize;
                for row in 0..(self.height * 3 / 2) as usize {
                    std::ptr::copy_nonoverlapping(
                        mapped
                            .pData
                            .cast::<u8>()
                            .add(row * mapped.RowPitch as usize),
                        bytes.add(row * width),
                        width,
                    );
                }
            }
            self.context.Unmap(&self.readable, 0);
            locked?;
            buffer.Unlock()?;
            buffer.SetCurrentLength(size)?;
        }
        Ok(buffer)
    }
}

/// Bits of `D3D11_VIDEO_PROCESSOR_COLOR_SPACE`: usage, RGB range, matrix, xvYCC, nominal range.
const FULL_RANGE_RGB: D3D11_VIDEO_PROCESSOR_COLOR_SPACE =
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 0 };
const BT709_VIDEO: D3D11_VIDEO_PROCESSOR_COLOR_SPACE = D3D11_VIDEO_PROCESSOR_COLOR_SPACE {
    _bitfield: 1 << 2 | (D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235.0 as u32) << 4,
};

/// Writes H.264 video and AAC sound. An unfinished file is deleted.
struct Mp4Writer {
    writer: Option<IMFSinkWriter>,
    stream: u32,
    sound_stream: u32,
    /// Length of the sound so far.
    sound_frames: u64,
    path: PathBuf,
    finished: bool,
}

impl Mp4Writer {
    fn create(path: &Path, width: u32, height: u32, sound: bool) -> Result<Self> {
        let options = attributes(1)?;
        let writer = unsafe {
            // The temporary file name does not tell the format.
            options.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
            MFCreateSinkWriterFromURL(&HSTRING::from(path), None, &options)?
        };
        // From here on, a failure deletes the file.
        let mut mp4 = Self {
            writer: Some(writer.clone()),
            stream: 0,
            sound_stream: 0,
            sound_frames: 0,
            path: path.to_owned(),
            finished: false,
        };
        let output = video_type(&MFVideoFormat_H264, width, height)?;
        let input = video_type(&MFVideoFormat_NV12, width, height)?;
        let encoder = attributes(5)?;
        unsafe {
            // Required, but the quality below decides.
            output.SetUINT32(&MF_MT_AVG_BITRATE, 4_000_000)?;
            output.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            input.SetUINT32(&MF_MT_DEFAULT_STRIDE, width)?;
            encoder.SetUINT32(
                &CODECAPI_AVEncCommonRateControlMode,
                eAVEncCommonRateControlMode_Quality.0 as u32,
            )?;
            encoder.SetUINT32(&CODECAPI_AVEncCommonQuality, QUALITY)?;
            encoder.SetUINT32(
                &CODECAPI_AVEncMPVGOPSize,
                SECONDS_BETWEEN_KEY_FRAMES * FRAMES_PER_SECOND,
            )?;
            encoder.SetUINT32(&CODECAPI_AVEncH264CABACEnable, 1)?;
            encoder.SetUINT32(&CODECAPI_AVEncMPVDefaultBPictureCount, 2)?;
            mp4.stream = writer.AddStream(&output)?;
            writer.SetInputMediaType(mp4.stream, &input, &encoder)?;
            if sound {
                let output = sound_type(&MFAudioFormat_AAC)?;
                output.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, SOUND_BYTES_PER_SECOND)?;
                let input = sound_type(&MFAudioFormat_PCM)?;
                input.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, SOUND_FRAME_BYTES)?;
                input.SetUINT32(
                    &MF_MT_AUDIO_AVG_BYTES_PER_SECOND,
                    SAMPLE_RATE * SOUND_FRAME_BYTES,
                )?;
                mp4.sound_stream = writer.AddStream(&output)?;
                writer.SetInputMediaType(mp4.sound_stream, &input, None)?;
            }
            writer.BeginWriting()?;
        }
        Ok(mp4)
    }

    fn write(&self, picture: &IMFMediaBuffer, frame: u64) -> Result<()> {
        let time = |frame: u64| (frame * TICKS_PER_SECOND / u64::from(FRAMES_PER_SECOND)) as i64;
        unsafe {
            let sample = MFCreateSample()?;
            sample.AddBuffer(picture)?;
            sample.SetSampleTime(time(frame))?;
            sample.SetSampleDuration(time(frame + 1) - time(frame))?;
            created(self.writer.as_ref())?.WriteSample(self.stream, &sample)
        }
    }

    /// Continues the sound.
    fn write_sound(&mut self, mix: &[mixer::Frame]) -> Result<()> {
        let time = |frame: u64| (frame * TICKS_PER_SECOND / u64::from(SAMPLE_RATE)) as i64;
        let size = mix.len() as u32 * SOUND_FRAME_BYTES;
        let end = self.sound_frames + mix.len() as u64;
        unsafe {
            let buffer = MFCreateMemoryBuffer(size)?;
            let mut bytes = std::ptr::null_mut();
            buffer.Lock(&mut bytes, None, None)?;
            for (index, sample) in mixer::to_pcm(mix).enumerate() {
                bytes.cast::<i16>().add(index).write_unaligned(sample);
            }
            buffer.Unlock()?;
            buffer.SetCurrentLength(size)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time(self.sound_frames))?;
            sample.SetSampleDuration(time(end) - time(self.sound_frames))?;
            created(self.writer.as_ref())?.WriteSample(self.sound_stream, &sample)?;
        }
        self.sound_frames = end;
        Ok(())
    }

    fn finish(mut self) -> Result<()> {
        if let Some(writer) = &self.writer {
            unsafe { writer.Finalize() }?;
        }
        self.finished = true;
        Ok(())
    }
}

impl Drop for Mp4Writer {
    fn drop(&mut self) {
        // Closes the file.
        self.writer = None;
        if !self.finished {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

const SOUND_FRAME_BYTES: u32 = (CHANNELS * size_of::<i16>()) as u32;

fn sound_type(format: &windows::core::GUID) -> Result<IMFMediaType> {
    unsafe {
        let sound = MFCreateMediaType()?;
        sound.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        sound.SetGUID(&MF_MT_SUBTYPE, format)?;
        sound.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        sound.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, SAMPLE_RATE)?;
        sound.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, CHANNELS as u32)?;
        Ok(sound)
    }
}

fn attributes(size: u32) -> Result<IMFAttributes> {
    let mut attributes = None;
    unsafe { MFCreateAttributes(&mut attributes, size) }?;
    created(attributes)
}

fn video_type(format: &windows::core::GUID, width: u32, height: u32) -> Result<IMFMediaType> {
    let pair = |high: u32, low: u32| u64::from(high) << 32 | u64::from(low);
    unsafe {
        let video = MFCreateMediaType()?;
        video.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        video.SetGUID(&MF_MT_SUBTYPE, format)?;
        video.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        video.SetUINT64(&MF_MT_FRAME_SIZE, pair(width, height))?;
        video.SetUINT64(&MF_MT_FRAME_RATE, pair(FRAMES_PER_SECOND, 1))?;
        video.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
        video.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
        video.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
        video.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
        video.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
        Ok(video)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::screen_video::SoundKind;

    #[test]
    fn video_size_is_even_and_limited() {
        assert_eq!(video_size(1920, 1080), (1920, 1080));
        assert_eq!(video_size(801, 603), (800, 602));
        assert_eq!(video_size(64, 64), (64, 64));
        for (width, height) in [(3840, 2160), (3440, 1440), (5120, 100), (1440, 2560)] {
            let (w, h) = video_size(width, height);
            assert!(w % 2 == 0 && h % 2 == 0);
            assert!(f64::from(w * h) <= MAX_PIXELS && f64::from(w.max(h)) <= MAX_EDGE);
            let ratio = f64::from(w) / f64::from(h) / (f64::from(width) / f64::from(height));
            assert!((0.97..1.03).contains(&ratio), "{width}x{height} -> {w}x{h}");
        }
    }

    /// Needs a desktop: `cargo test records_the_screen -- --ignored --nocapture`. Set `VIDEO_AREA`
    /// to `x,y,width,height`, `VIDEO_SECONDS`, and `VIDEO_OUT` to look at the result, and
    /// `VIDEO_SOUND` to `computer`, `microphone`, or both to record sound.
    #[test]
    #[ignore]
    fn records_the_screen() {
        let dir = tempfile::tempdir().unwrap();
        let path = std::env::var_os("VIDEO_OUT")
            .map_or_else(|| dir.path().join("video.tmp"), PathBuf::from);
        let area = std::env::var("VIDEO_AREA").unwrap_or("100,100,801,601".into());
        let area: Vec<i32> = area.split(',').map(|n| n.parse().unwrap()).collect();
        let area = Rect {
            x: area[0],
            y: area[1],
            width: area[2],
            height: area[3],
        };
        let seconds = std::env::var("VIDEO_SECONDS").map_or(2.0, |n| n.parse().unwrap());
        let prepared = Instant::now();
        let sound = std::env::var("VIDEO_SOUND").unwrap_or_default();
        let sound: Vec<_> = [
            ("computer", SoundKind::Computer),
            ("microphone", SoundKind::Microphone),
        ]
        .into_iter()
        .filter(|(name, _)| sound.contains(name))
        .map(|(_, kind)| SoundSource { kind, device: None })
        .collect();
        let recorder = Recorder::prepare(&area, &path, &sound).unwrap();
        println!("prepared in {:?}", prepared.elapsed());
        // As during the countdown.
        std::thread::sleep(Duration::from_secs(1));
        let started = Instant::now();
        let problems = recorder
            .record(|| started.elapsed().as_secs_f64() >= seconds)
            .unwrap();
        assert_eq!(problems, Vec::<String>::new());
        println!("done after {:?}", started.elapsed());
        let info = crate::screen_video::mp4::read_info(&path).unwrap();
        println!("{info:?}, {} bytes", path.metadata().unwrap().len());
        assert_eq!(
            (info.width, info.height),
            video_size(area.width as u32, area.height as u32)
        );
        assert!((info.duration_ms as f64 / 1000.0 - seconds).abs() < 0.3);
        let frames = decode(&path).unwrap() as f64;
        assert!(
            frames >= seconds * f64::from(FRAMES_PER_SECOND) * 0.9,
            "{frames}"
        );
        let image = crate::screen_video::thumbnail(&path, 520).unwrap();
        assert!(image.width() >= 32 && image.height() >= 32);
    }

    /// Decodes the whole video and returns the number of pictures.
    fn decode(path: &Path) -> Result<u32> {
        let _platform = Platform::start()?;
        // Windows picks the reader by the file name.
        let named = path.with_extension("decode.mp4");
        std::fs::copy(path, &named)?;
        let mut frames = 0;
        unsafe {
            let reader = MFCreateSourceReaderFromURL(&HSTRING::from(named.as_path()), None)?;
            let stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
            let decoded = MFCreateMediaType()?;
            decoded.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            decoded.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
            reader.SetCurrentMediaType(stream, None, &decoded)?;
            loop {
                let (mut flags, mut sample) = (0, None);
                reader.ReadSample(stream, 0, None, Some(&mut flags), None, Some(&mut sample))?;
                frames += u32::from(sample.is_some());
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    break;
                }
            }
        }
        std::fs::remove_file(&named)?;
        Ok(frames)
    }
}
