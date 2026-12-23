//! A small transparent window that shows a picture above all others and lets clicks through.

use std::ffi::c_void;

use tiny_skia::Pixmap;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    AC_SRC_ALPHA, AC_SRC_OVER, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION,
    CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, HBITMAP, HDC,
    HGDIOBJ, SelectObject,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, HWND_TOPMOST, RegisterClassExW, SW_HIDE,
    SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER,
    SetWindowPos, ShowWindow, ULW_ALPHA, UpdateLayeredWindow, WM_DISPLAYCHANGE, WNDCLASSEXW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};
use windows::core::{PCWSTR, w};

const CLASS_NAME: PCWSTR = w!("HelvetyLiveCursor");

thread_local! {
    static DISPLAY_CHANGED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Whether a monitor or its scaling changed since the last call. Only for the drawing thread.
pub fn take_display_change() -> bool {
    DISPLAY_CHANGED.take()
}

/// Belongs to the thread that created it.
pub struct Layer {
    window: HWND,
    context: HDC,
    bitmap: HBITMAP,
    original: HGDIOBJ,
    bits: *mut c_void,
    size: u32,
    position: Option<(i32, i32)>,
    visible: bool,
}

impl Layer {
    pub fn new(size: u32) -> windows::core::Result<Self> {
        let instance = unsafe { GetModuleHandleW(None) }?;
        let class = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(window_proc),
            hInstance: instance.into(),
            lpszClassName: CLASS_NAME,
            ..Default::default()
        };
        // Fails when it is already registered, which is fine.
        unsafe { RegisterClassExW(&class) };
        let window = unsafe {
            CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_TOPMOST
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW,
                CLASS_NAME,
                w!("Live Cursor"),
                WS_POPUP,
                0,
                0,
                size as i32,
                size as i32,
                None,
                None,
                Some(instance.into()),
                None,
            )
        }?;
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size as i32,
                // Negative: the first row is at the top.
                biHeight: -(size as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let context = unsafe { CreateCompatibleDC(None) };
        let bitmap = match unsafe {
            CreateDIBSection(Some(context), &info, DIB_RGB_COLORS, &mut bits, None, 0)
        } {
            Ok(bitmap) => bitmap,
            Err(error) => {
                unsafe {
                    let _ = DeleteDC(context);
                    let _ = DestroyWindow(window);
                }
                return Err(error);
            }
        };
        let original = unsafe { SelectObject(context, bitmap.into()) };
        Ok(Self {
            window,
            context,
            bitmap,
            original,
            bits,
            size,
            position: None,
            visible: false,
        })
    }

    pub fn size(&self) -> u32 {
        self.size
    }

    /// Shows `pixmap`, which must fit the layer, centered on a point of the screen.
    pub fn show(&mut self, pixmap: &Pixmap, center: (i32, i32)) {
        let (width, height) = (pixmap.width(), pixmap.height());
        if width > self.size || height > self.size {
            return;
        }
        let target = unsafe {
            std::slice::from_raw_parts_mut(
                self.bits.cast::<u8>(),
                (self.size * self.size * 4) as usize,
            )
        };
        let rows = target
            .chunks_exact_mut(self.size as usize * 4)
            .zip(pixmap.pixels().chunks_exact(width as usize));
        for (to, from) in rows {
            for (to, from) in to.as_chunks_mut::<4>().0.iter_mut().zip(from) {
                *to = [from.blue(), from.green(), from.red(), from.alpha()];
            }
        }
        let position = top_left(center, width, height);
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let size = SIZE {
            cx: width as i32,
            cy: height as i32,
        };
        let updated = unsafe {
            UpdateLayeredWindow(
                self.window,
                None,
                Some(&POINT {
                    x: position.0,
                    y: position.1,
                }),
                Some(&size),
                Some(self.context),
                Some(&POINT::default()),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            )
        };
        if updated.is_ok() {
            self.position = Some(position);
        }
        if !self.visible {
            self.visible = true;
            unsafe {
                let _ = ShowWindow(self.window, SW_SHOWNOACTIVATE);
            }
            self.raise();
        }
    }

    /// Moves a layer that shows a pixmap of its full size.
    pub fn move_to(&mut self, center: (i32, i32)) {
        let position = top_left(center, self.size, self.size);
        if self.position == Some(position) {
            return;
        }
        let flags = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        if unsafe { SetWindowPos(self.window, None, position.0, position.1, 0, 0, flags) }.is_ok() {
            self.position = Some(position);
        }
    }

    /// Goes back above menus and other topmost windows that opened later.
    pub fn raise(&self) {
        let flags = SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        unsafe {
            let _ = SetWindowPos(self.window, Some(HWND_TOPMOST), 0, 0, 0, 0, flags);
        }
    }

    pub fn hide(&mut self) {
        if self.visible {
            self.visible = false;
            unsafe {
                let _ = ShowWindow(self.window, SW_HIDE);
            }
        }
    }
}

fn top_left(center: (i32, i32), width: u32, height: u32) -> (i32, i32) {
    (center.0 - width as i32 / 2, center.1 - height as i32 / 2)
}

impl Drop for Layer {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.context, self.original);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.context);
            let _ = DestroyWindow(self.window);
        }
    }
}

unsafe extern "system" fn window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_DISPLAYCHANGE {
        DISPLAY_CHANGED.set(true);
    }
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}
