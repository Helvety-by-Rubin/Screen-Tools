#![cfg(target_os = "macos")]

// Global chord taps need Accessibility (CGEventTap). Capture itself uses xcap.
// Until the tap is wired, macOS users start sessions from the sidebar or tray menu.
