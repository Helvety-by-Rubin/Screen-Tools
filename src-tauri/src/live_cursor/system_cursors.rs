//! Replaces the Windows system cursors. Windows moves them itself, so they never lag behind the
//! mouse. Apps that draw their own cursor keep it.

use tiny_skia::Pixmap;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateIconFromResourceEx, GetSystemMetrics, HCURSOR, LR_DEFAULTCOLOR, OCR_APPSTARTING,
    OCR_CROSS, OCR_HAND, OCR_HELP, OCR_IBEAM, OCR_NO, OCR_NORMAL, OCR_SIZEALL, OCR_SIZENESW,
    OCR_SIZENS, OCR_SIZENWSE, OCR_SIZEWE, OCR_UP, OCR_WAIT, SM_CXCURSOR, SPI_SETCURSORS,
    SYSTEM_CURSOR_ID, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SetSystemCursor, SystemParametersInfoW,
};

use super::chrome::Palette;
use super::shapes::{self, Shape};

/// The largest cursor Windows supports.
const MAX_SIZE: u32 = 256;
const COLOR_FRAMES: u32 = 36;
const SPINNER_FRAMES: u32 = 24;
/// Animated cursors count time in sixtieths of a second.
const TICKS_PER_SECOND: f32 = 60.0;
const SPINNER_TICKS: u32 = 3;
const ICON_VERSION: u32 = 0x0003_0000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CursorLook {
    pub size_percent: i32,
    pub palette: Palette,
    /// Palette cycles per second.
    pub color_speed: f32,
}

pub fn replace(look: &CursorLook) {
    let normal = u32::try_from(unsafe { GetSystemMetrics(SM_CXCURSOR) }).unwrap_or(32);
    let percent = u32::try_from(look.size_percent).unwrap_or(100);
    let size = (normal * percent / 100).clamp(16, MAX_SIZE);
    for shape in Shape::ALL {
        let result = build(shape, size, look)
            .and_then(|cursor| unsafe { SetSystemCursor(cursor, system_id(shape)) });
        if let Err(error) = result {
            log::warn!("Could not replace the {shape:?} cursor: {error}");
        }
    }
}

/// Reloads the cursors the user chose in Windows.
pub fn restore() {
    let result = unsafe {
        SystemParametersInfoW(
            SPI_SETCURSORS,
            0,
            None,
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    if let Err(error) = result {
        log::error!("Could not restore the cursors: {error}");
    }
}

fn system_id(shape: Shape) -> SYSTEM_CURSOR_ID {
    match shape {
        Shape::Arrow => OCR_NORMAL,
        Shape::Hand => OCR_HAND,
        Shape::Text => OCR_IBEAM,
        Shape::Cross => OCR_CROSS,
        Shape::Up => OCR_UP,
        Shape::SizeVertical => OCR_SIZENS,
        Shape::SizeHorizontal => OCR_SIZEWE,
        Shape::SizeFalling => OCR_SIZENWSE,
        Shape::SizeRising => OCR_SIZENESW,
        Shape::Move => OCR_SIZEALL,
        Shape::Unavailable => OCR_NO,
        Shape::Help => OCR_HELP,
        Shape::Busy => OCR_WAIT,
        Shape::Working => OCR_APPSTARTING,
    }
}

fn build(shape: Shape, size: u32, look: &CursorLook) -> windows::core::Result<HCURSOR> {
    let (frames, ticks) = timing(shape, look);
    let (x, y) = shape.hotspot();
    let on_cursor = |grid: f32| (grid * size as f32 / 32.0) as u16;
    let hotspot = (on_cursor(x), on_cursor(y));
    let images: Vec<_> = (0..frames)
        .filter_map(|frame| shapes::render(shape, size, look.palette, frame as f32 / frames as f32))
        .map(|pixmap| cursor_file(&pixmap, hotspot))
        .collect();
    let file = animated_cursor_file(&images, ticks);
    let size = size as i32;
    let icon = unsafe {
        CreateIconFromResourceEx(&file, false, ICON_VERSION, size, size, LR_DEFAULTCOLOR)
    }?;
    Ok(HCURSOR(icon.0))
}

/// Frame count and ticks per frame. Only the cursors seen for longer periods change color, which
/// keeps the memory use of large cursors low.
fn timing(shape: Shape, look: &CursorLook) -> (u32, u32) {
    if shape.spins() {
        return (SPINNER_FRAMES, SPINNER_TICKS);
    }
    let colorful = look.palette == Palette::Aurora;
    if colorful && matches!(shape, Shape::Arrow | Shape::Hand | Shape::Text) {
        let ticks = TICKS_PER_SECOND / (look.color_speed * COLOR_FRAMES as f32);
        return (COLOR_FRAMES, (ticks.round() as u32).max(1));
    }
    (1, 1)
}

/// A `.cur` file with one 32-bit image.
fn cursor_file(pixmap: &Pixmap, hotspot: (u16, u16)) -> Vec<u8> {
    const HEADER: u32 = 6 + 16;
    const BITMAP_HEADER: u32 = 40;
    let size = pixmap.width();
    let mask = size.div_ceil(32) * 4 * size;
    let image = BITMAP_HEADER + size * size * 4 + mask;
    let mut file = Vec::with_capacity((HEADER + image) as usize);
    let word = |file: &mut Vec<u8>, value: u16| file.extend(value.to_le_bytes());
    let long = |file: &mut Vec<u8>, value: u32| file.extend(value.to_le_bytes());

    word(&mut file, 0);
    word(&mut file, 2);
    word(&mut file, 1);
    // 256 does not fit and is written as 0.
    file.extend([size as u8, size as u8, 0, 0]);
    word(&mut file, hotspot.0);
    word(&mut file, hotspot.1);
    long(&mut file, image);
    long(&mut file, HEADER);

    long(&mut file, BITMAP_HEADER);
    long(&mut file, size);
    // The height counts the color image and the mask.
    long(&mut file, size * 2);
    word(&mut file, 1);
    word(&mut file, 32);
    for value in [0, size * size * 4, 0, 0, 0, 0] {
        long(&mut file, value);
    }
    for row in pixmap.pixels().chunks_exact(size as usize).rev() {
        for pixel in row {
            let color = pixel.demultiply();
            file.extend([color.blue(), color.green(), color.red(), color.alpha()]);
        }
    }
    // The alpha channel decides what is visible, so the mask stays empty.
    file.resize(file.len() + mask as usize, 0);
    file
}

/// An `.ani` file: cursor files in a RIFF container.
fn animated_cursor_file(frames: &[Vec<u8>], ticks: u32) -> Vec<u8> {
    const HEADER: u32 = 36;
    const FRAMES_ARE_CURSOR_FILES: u32 = 1;
    let mut header = Vec::new();
    let count = frames.len() as u32;
    for value in [
        HEADER,
        count,
        count,
        0,
        0,
        0,
        0,
        ticks,
        FRAMES_ARE_CURSOR_FILES,
    ] {
        header.extend(value.to_le_bytes());
    }
    let mut list = b"fram".to_vec();
    for frame in frames {
        chunk(&mut list, b"icon", frame);
    }
    let mut body = b"ACON".to_vec();
    chunk(&mut body, b"anih", &header);
    chunk(&mut body, b"LIST", &list);
    let mut file = Vec::with_capacity(body.len() + 8);
    chunk(&mut file, b"RIFF", &body);
    file
}

fn chunk(target: &mut Vec<u8>, id: &[u8; 4], data: &[u8]) {
    target.extend(id);
    target.extend((data.len() as u32).to_le_bytes());
    target.extend(data);
    if data.len() % 2 == 1 {
        target.push(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Graphics::Gdi::{BITMAP, DeleteObject, GetObjectW};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyCursor, GetIconInfo, ICONINFO};

    /// Builds the cursors without installing them.
    #[test]
    fn windows_accepts_every_cursor_at_full_size() {
        for (size, palette) in [(32, Palette::Aurora), (256, Palette::Solid([255, 0, 102]))] {
            let look = CursorLook {
                size_percent: 100,
                palette,
                color_speed: 1.0 / 9.0,
            };
            for shape in Shape::ALL {
                let cursor = build(shape, size, &look).expect("cursor");
                let mut info = ICONINFO::default();
                unsafe { GetIconInfo(cursor.into(), &mut info) }.expect("info");
                let mut bitmap = BITMAP::default();
                unsafe {
                    GetObjectW(
                        info.hbmColor.into(),
                        size_of::<BITMAP>() as i32,
                        Some(&mut bitmap as *mut BITMAP as *mut _),
                    );
                    let _ = DeleteObject(info.hbmColor.into());
                    let _ = DeleteObject(info.hbmMask.into());
                    let _ = DestroyCursor(cursor);
                }
                assert_eq!(bitmap.bmWidth as u32, size, "{shape:?}");
                let expected = (shape.hotspot().0 * size as f32 / 32.0) as u32;
                assert_eq!(info.xHotspot, expected, "{shape:?}");
            }
        }
    }
}
