use crate::geometry::Rect;

#[cfg(windows)]
mod windows_impl {
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{
        DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GA_ROOT, GWL_EXSTYLE, GetAncestor, GetClassNameW, GetWindowLongW,
        GetWindowRect, IsWindowVisible, WS_EX_TOOLWINDOW,
    };
    use windows::core::BOOL;

    use crate::geometry::Rect;

    struct Snapshot {
        targets: Vec<Rect>,
    }

    pub fn capture_snap_targets() -> Vec<Rect> {
        let mut snapshot = Snapshot {
            targets: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(
                Some(enum_windows),
                LPARAM(&mut snapshot as *mut Snapshot as isize),
            );
        }
        snapshot.targets
    }

    unsafe extern "system" fn enum_windows(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let snapshot = unsafe { &mut *(lparam.0 as *mut Snapshot) };
        let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
        if root.is_invalid() {
            return BOOL(1);
        }
        if let Some(bounds) = unsafe { candidate_bounds(root) }
            && bounds.width > 1
            && bounds.height > 1
        {
            snapshot.targets.push(bounds);
        }
        BOOL(1)
    }

    unsafe fn candidate_bounds(hwnd: HWND) -> Option<Rect> {
        if hwnd.is_invalid() || !unsafe { IsWindowVisible(hwnd) }.as_bool() {
            return None;
        }
        let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
        if ex_style & WS_EX_TOOLWINDOW.0 != 0 {
            return None;
        }
        let mut cloaked = 0u32;
        let cloaked_ok = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut _,
                std::mem::size_of::<u32>() as u32,
            )
        };
        if cloaked_ok.is_ok() && cloaked != 0 {
            return None;
        }
        let mut class_buf = [0u16; 256];
        let class_len = unsafe { GetClassNameW(hwnd, &mut class_buf) };
        if class_len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            if class_name == "Progman" || class_name == "WorkerW" {
                return None;
            }
        }
        let mut frame = RECT::default();
        if unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut frame as *mut RECT as *mut _,
                std::mem::size_of::<RECT>() as u32,
            )
        }
        .is_ok()
        {
            return Some(rect_from(frame));
        }
        if unsafe { GetWindowRect(hwnd, &mut frame) }.is_ok() {
            return Some(rect_from(frame));
        }
        None
    }

    fn rect_from(rect: RECT) -> Rect {
        Rect {
            x: rect.left,
            y: rect.top,
            width: (rect.right - rect.left).max(0),
            height: (rect.bottom - rect.top).max(0),
        }
    }
}

#[cfg(windows)]
pub fn capture_snap_targets() -> Vec<Rect> {
    windows_impl::capture_snap_targets()
}

#[cfg(not(windows))]
pub fn capture_snap_targets() -> Vec<Rect> {
    Vec::new()
}
