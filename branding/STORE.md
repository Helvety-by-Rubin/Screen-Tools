# Store listing kit

Screen Tools ships GitHub installers (NSIS, DMG, AppImage). Microsoft Store, Mac App Store, and Flathub submissions need accounts, signing certificates, and screenshots of the running app. Those are not in this repository.

Brand master: `branding/helvety-mark.svg` (canonical Helvety H). Icons in `src-tauri/icons/` are generated with:

```bash
npx tauri icon branding/helvety-mark.svg
```

Then regenerate NSIS bitmaps from `src-tauri/icons/icon.png` (150×57 header, 164×314 sidebar).

## Microsoft Store (MSIX)

The Store version is an MSIX package. Microsoft signs it after certification, so it needs no certificate of our own, and the Store installs updates.

1. Register at [storedeveloper.microsoft.com](https://storedeveloper.microsoft.com) and reserve the name **Screen Tools by Helvety**. Product type: **MSIX or PWA app**.
2. Copy `Package/Identity/Name`, `Package/Identity/Publisher`, and `PublisherDisplayName` from **Product identity** in Partner Center into `src-tauri/msix/Package.appxmanifest`. The values there now are placeholders, and Partner Center rejects a package that does not match.
3. Build the package on Windows:

   ```bash
   npm run tauri:store
   ```

   The unsigned `.msix` is written to `src-tauri/target/msix/`. Upload it in Partner Center. It cannot be installed by double-clicking.
4. Give the reason for the `runFullTrust` capability: Screen Tools is a desktop app that captures the screen, listens for global hotkeys, and draws over other windows. The `microphone` capability is for the optional sound of a Screen Video, which is off by default.
5. Capture real 16:9 screenshots at 1366×768 or larger of gallery, overlay, editor, Screen Video, Live Draw, and Live Cursor. Do not invent marketing screenshots. `branding/store/StoreLogo-300.png` is the 1:1 logo.
6. Complete the age rating questionnaire and enter the privacy policy URL (`https://helvety.com/privacy`).

The Store does not accept versions that start with 0, so the package's major version is one higher than the app's: 0.10.0 becomes 1.10.0.0, and 1.0.0 becomes 2.0.0.0. The app still shows its own version.

The Store version turns off the in-app updater and uses a Windows startup task instead of the registry to start at sign-in. The task is on by default, and Windows keeps it off once the user turns it off in Task Manager or Settings. The package does not contain WebView2, which Windows 11 includes. Icons in `src-tauri/msix/Assets/` are generated with `npx @microsoft/winappcli manifest update-assets branding/helvety-mark.svg --manifest src-tauri/msix/Package.appxmanifest`.

To test locally with Developer Mode on, copy the manifest as `AppxManifest.xml` into `src-tauri/target/msix/package/` and run `Add-AppxPackage -Register` on it.

## GitHub installer

The NSIS installer on GitHub is not signed with Authenticode, so SmartScreen warns about it. Its Store counterpart does not have this problem.

The installed app folder, installer files, and `productName` keep the older name `Helvety Screen Tools`. Do not rename them: updates would install a second copy next to the first.

## macOS

GitHub DMG is unsigned until Developer ID secrets exist in CI.

- `src-tauri/Info.plist` — Screen Recording usage string
- `src-tauri/entitlements.plist` — hardened-runtime entitlements for WKWebView (JIT, library validation disabled)
- Notarization (`APPLE_ID`, `APPLE_CERTIFICATE`, `APPLE_PASSWORD` / API key) is not configured
- Mac App Store is a separate sandbox track and is out of scope here

## Linux

GitHub ships AppImage. AppStream metadata is at `src-tauri/linux/com.helvety.screentools.metainfo.xml` (copied into the AppImage). A Debian desktop template lives at `src-tauri/linux/helvety-screen-tools.desktop` for a future `.deb` bundle. Flathub needs a flatpak manifest, runtime, and screenshots — not in this repo.

## In-app updates

Installed copies update from `latest.json` on the latest GitHub release. Every update is signed with a Tauri updater key, which is separate from Authenticode and Apple signing.

1. Generate the key pair once, with a password, outside the repository:

   ```bash
   npx tauri signer generate -w <path outside the repository>/screen-tools-updater.key
   ```

2. Put the content of the `.pub` file in `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.
3. Add the GitHub Actions secrets `TAURI_SIGNING_PRIVATE_KEY` (content of the private key file) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. Back up the private key and password. Without them, installed copies can never be updated again.

The release workflow stops before building if the key is missing or the tag does not match the app version. The release is marked as latest only after all platforms and `latest.json` are uploaded.

## Signing secrets (not in git)

- Tauri updater private key and password
- Windows Authenticode certificate, only for the GitHub installer
- Apple Developer ID Application + notarization
- Partner Center and Apple Developer enrollment
