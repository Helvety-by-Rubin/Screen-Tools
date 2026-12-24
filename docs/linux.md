# Linux notes

Screen Tools is built with Tauri 2. Distribution is a per-user **AppImage** — no root, no system package.

AppStream metadata (`src-tauri/linux/com.helvety.screentools.metainfo.xml`) is copied into the AppImage under `/usr/share/metainfo/`. A Debian `.desktop` template lives at `src-tauri/linux/helvety-screen-tools.desktop` for a future `.deb` bundle; GitHub releases do not ship `.deb` today. Flathub is not set up — see [branding/STORE.md](../branding/STORE.md).

## X11

This is the supported Linux path:

- Multi-monitor freeze capture via `xcap`
- Always-on-top overlay windows
- Window snapping is not implemented yet; drag a region instead
- Screen Video and Live Cursor are not available yet
- Global hotkeys are not implemented yet; start a screenshot or Live Draw from the sidebar or tray menu

## Wayland

Wayland compositors restrict what a regular app can do:

- Screenshots usually go through `xdg-desktop-portal`, which is a picker rather than a silent virtual-desktop freeze
- Other clients’ window bounds are often hidden, so window snapping, once implemented, may not work
- Global hotkeys, once implemented, will need a compositor protocol or a portal
- Transparent, always-on-top Live Draw overlays are compositor-specific

If you are on Wayland and capture fails, try an X11 session.
