//! A still picture of a video, made by Windows.

use std::path::Path;

use image::RgbaImage;
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC,
    DeleteObject, GetDIBits, GetObjectW, HBITMAP,
};
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK, SIIGBF_THUMBNAILONLY,
};
use windows::core::{HSTRING, Result};

pub fn create(path: &Path, size: u32) -> Result<RgbaImage> {
    // Fails when the thread uses COM in another way already, which works as well.
    let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let image = shell_image(path, size as i32);
    if initialized {
        unsafe { CoUninitialize() };
    }
    image
}

fn shell_image(path: &Path, size: i32) -> Result<RgbaImage> {
    let path = std::path::absolute(path)?;
    unsafe {
        let item: IShellItemImageFactory =
            SHCreateItemFromParsingName(&HSTRING::from(path.as_path()), None)?;
        let bitmap = item.GetImage(
            SIZE { cx: size, cy: size },
            SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK,
        )?;
        let image = read_bitmap(bitmap);
        let _ = DeleteObject(bitmap.into());
        image.ok_or_else(|| windows::Win32::Foundation::E_FAIL.into())
    }
}

fn read_bitmap(bitmap: HBITMAP) -> Option<RgbaImage> {
    let mut description = BITMAP::default();
    let read = unsafe {
        GetObjectW(
            bitmap.into(),
            size_of::<BITMAP>() as i32,
            Some((&raw mut description).cast()),
        )
    };
    let (width, height) = (description.bmWidth, description.bmHeight);
    if read == 0 || width <= 0 || height <= 0 {
        return None;
    }
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // Negative: the first row is at the top.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = vec![0u8; width as usize * height as usize * 4];
    let rows = unsafe {
        let context = CreateCompatibleDC(None);
        let rows = GetDIBits(
            context,
            bitmap,
            0,
            height as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        let _ = DeleteDC(context);
        rows
    };
    if rows != height {
        return None;
    }
    for pixel in pixels.as_chunks_mut::<4>().0 {
        *pixel = [pixel[2], pixel[1], pixel[0], 255];
    }
    RgbaImage::from_raw(width as u32, height as u32, pixels)
}
