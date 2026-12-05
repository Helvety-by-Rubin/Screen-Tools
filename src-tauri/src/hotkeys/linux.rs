#![cfg(target_os = "linux")]

// X11 can grab keys; Wayland generally cannot without compositor protocols.
// Screen freeze and overlays work best on X11. See README for Wayland limits.
