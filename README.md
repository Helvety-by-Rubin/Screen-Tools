# Screen Tools

Cross-platform screenshot capture, Screen Video and Live Cursor (Windows only for now), Live Draw overlay, and built-in PNG editor by [Helvety](https://helvety.com) for Windows, macOS, and Linux. Freeze the desktop, snap a window (Windows only for now) or drag a region, annotate the capture, record a short video to share, draw over the live screen, or make your cursor easy to follow.

Screen Tools targets **Windows, macOS, and Linux** with a Rust + [Tauri 2](https://v2.tauri.app/) backend and a React + [shadcn/ui](https://ui.shadcn.com/) frontend.

**License:** [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`). You may use, copy, and modify this software if derivative works stay under the same license.

## Features

- **Screenshot:** global hotkey (default `Shift+S+S+S`, Windows only for now) freezes every monitor, dims outside the selection, snaps to windows (Windows only for now), and supports drag-region. A magnifier at the cursor shows the exact pixels and the size of the selection in screen pixels. Scroll to zoom in and out at the cursor for small details, also while dragging; middle-click zooms back out. The capture keeps its original resolution. Captures are named after the date and time, such as `261223_204512.png`. Left-click saves, copies, and exits. Right-click saves and stays in the session. Esc or the same hotkey cancels.
- **Screen Video (Windows only for now):** global hotkey (default `Shift+V+V+V`) freezes the screen to click a window or drag a region, like a screenshot. After a 3-second countdown it records that part of the screen, including the cursor, until you press Esc, use the hotkey again, or stop it from the sidebar or tray menu. The countdown and the frame around the area are not in the video. It records what the computer plays and, if you turn it on, your microphone. Both use the Windows default device unless you choose another in Settings. The result is a small H.264 MP4 file with AAC sound (30 frames per second, scaled down to about 1920×1200 pixels if larger) that plays in Teams, Slack, Signal, Discord, and browsers. It is saved with the screenshots and copied, so you can paste it into a chat. The area stays in place when a window moves. Live Cursor stays visible in the video. Esc during the countdown cancels.
- **Overlay chrome:** hue-shifting gradient border, dashed chase, and pulse. Intensity: Subtle / Balanced / Bold.
- **Live Draw:** global hotkey (default `Shift+D+D+D`, Windows only for now) opens a transparent overlay on the live desktop. Modifier-driven rectangle, arrow, line, circle, ellipse, freehand, and sparkle hold. Scroll to change the size of the next stroke, `Shift`+scroll its animation speed, `Ctrl`+scroll its color saturation; middle-click resets all three. Esc or the same hotkey rewinds the drawing and closes the overlay.
- **Live Cursor (Windows only for now):** global hotkey (default `Shift+F+F+F`) turns on a larger cursor in the same animated colors, with a glow around it and animations that show what the mouse does: waves to the left for a left-click, waves to the right for a right-click, a full ring for the wheel button, and arrows up or down when you scroll. An optional comet tail follows the cursor (off by default). It stays on while you use other apps, until you press Esc (can be turned off in Settings) or the hotkey again, or stop it from the sidebar or tray menu. In Settings, choose a new cursor in animated colors or one color, with its size, or keep your normal cursor and add only the effects. It pauses during a screenshot and while Live Draw is open. Apps that draw their own cursor keep it, and click and scroll animations do not show over apps that run as administrator.
- **Gallery:** screenshots and videos grouped by day, week, and month, in a grid, large grid, or list. A timeline on the left jumps between periods, from today back through past years. Filter by date or type, and sort. Click or the pencil button opens the editor, a click on a video plays it, holding the mouse button, the rename button, or F2 renames the capture, Space previews at full size, right-click offers copy, rename, show in folder, and delete. Select several captures with Ctrl+click, Shift+click, Ctrl+A, or the checkboxes to copy or delete them together. Delete goes to the Recycle Bin on Windows and is permanent, after a confirmation, on macOS and Linux.
- **Compact window:** the button next to minimize, maximize, and close (in the sidebar on macOS and Linux) shrinks the app to a small window with just your captures, newest first. Click one to open it in the editor, or use the Copy button on it to paste it somewhere. It opens after every capture; in Settings, choose the full window or the one you used last instead. After a capture it goes back to the tray after 3 seconds, or about 5 seconds after you last click, scroll, or type in it. It starts at the bottom right of the main screen and stays where you last dragged it; resetting all settings moves it back.
- **Editor:** Select, Text, Arrow, Border, Highlight, Blur, Magnifier, Crop, Resize, and Color sampler; zoom, draggable layers, in-place text editing, `Alt`+scroll to change the main slider of the current tool or selected layer (such as thickness), undo/redo (including crop and resize), a prompt before closing with unsaved edits, a Copy button, and flattened PNG export as a new file or over the original.
- **Window layout:** the app and editor open at 75% of the monitor up to a maximum size, centered, and remember their size and position.
- **Start buttons:** start a screenshot, Screen Video, Live Draw, or Live Cursor from the sidebar, which also shows the current hotkeys. **Minimize** gets the app out of the way first, **Keep open** leaves it on screen, for example to capture it or draw on it.
- **Welcome tour:** the first start shows what each tool does, its hotkey, and how to leave it, with a button to try it right away. Start it again in Settings under General.
- **Tray and startup:** start a screenshot, Screen Video, Live Draw, or Live Cursor from the tray menu, close to tray, current-user autostart (on by default, no administrator rights; turn it off in the welcome tour, in Settings, or in the operating system, and it stays off), single instance.
- **Updates:** checks GitHub for a new version after launch and every six hours, and shows a button in the sidebar when there is one. Click it to download, install, and restart. Nothing is downloaded or installed until you click, and automatic checks can be turned off in Settings. Portable copies link to the download page instead.
- **Portable mode:** if a `portable` file sits next to the executable, settings, logs, cache, and default captures go to `./data`.

## Install without admin

| Channel | Platform | Notes |
| --- | --- | --- |
| Portable ZIP | Windows | Extract anywhere and run `helvety-screen-tools.exe`. Uses the OS WebView2 runtime (included on current Windows 10/11). The ZIP includes a `portable` marker. |
| NSIS installer | Windows | Per-user install under `%LOCALAPPDATA%`. Does not require Administrator. Silent install: `*-setup.exe /S`. |
| DMG | macOS 12+, Apple Silicon | Not notarized yet, so macOS may ask you to confirm opening it. Open or copy to `~/Applications`. Screen Video, Live Cursor, and global hotkeys are not available yet; start sessions from the sidebar or tray menu. |
| AppImage | Linux | `chmod +x` and run. No root. |

Versions without the update button (0.4.0 and earlier) need one manual install to get it.

Microsoft Store, Mac App Store, and Flathub are not published yet. In-repo icons, NSIS chrome, macOS privacy strings, and AppStream metadata are in place; listing and signing steps are in [branding/STORE.md](branding/STORE.md).

## Development

Requirements: Node 22+, Rust stable, platform WebView (WebView2 / WebKitGTK / WKWebView).

```bash
npm install
npm run tauri dev
```

```bash
npm run typecheck
npm run build
cd src-tauri && cargo fmt --check && cargo test && cargo clippy --all-targets -- -D warnings
```

## Linux and Wayland

Screen Video, Live Cursor, global hotkeys, and window snapping are not implemented on Linux yet; start sessions from the sidebar or tray menu and drag a region. X11 supports freeze capture and overlay windows. On **Wayland**:

- Screen capture uses the desktop portal; a silent “freeze the whole virtual desktop” may not be available.
- Always-on-top transparent overlays depend on the compositor.

Those gaps are known. X11 is the supported Linux path today. Details: [docs/linux.md](docs/linux.md).

## Platform permissions

- **Windows:** low-level keyboard hook for global hotkeys, and a low-level mouse hook for click and scroll animations while Live Cursor is on; the microphone only during a Screen Video, and only if you turned it on; no admin.
- **macOS:** Screen Recording if the OS prompts for capture. Screen Video, Live Cursor, and global hotkeys are not available yet.
- **Linux:** see Wayland notes above.

## Project layout

- `src/` — React UI (main window, overlay, Live Draw, editor)
- `src-tauri/` — Rust backend (capture, hotkeys, tray, compose, settings)
- `src-tauri/icons/` — Helvety app icons (ico, icns, png) generated from `branding/helvety-mark.svg`
- `branding/` — master mark and store listing kit ([STORE.md](branding/STORE.md))
- `overlay.html`, `recording.html`, `livedraw.html`, `editor.html` — dedicated webview entries

## Links

- Product page: [helvety.com/solutions/helvety-screen-tools](https://helvety.com/solutions/helvety-screen-tools)
- Releases: [GitHub Releases](https://github.com/Helvety-by-Rubin/Screen-Tools/releases)
- Website: [helvety.com](https://helvety.com)
- Legal: [Privacy Policy](https://helvety.com/privacy) · [Terms of Service](https://helvety.com/terms) · [Impressum](https://helvety.com/impressum)
- Contact: [contact@helvety.com](mailto:contact@helvety.com)

Engineered, Designed & Made in Switzerland. Copyright (C) 2026 Helvety by Rubin.
