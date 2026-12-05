#![cfg(target_os = "macos")]

// Global chord taps need Accessibility (CGEventTap). Capture itself uses xcap.
// Until the tap is wired, macOS users can still trigger sessions from the main window
// and record chords while the app is focused.
