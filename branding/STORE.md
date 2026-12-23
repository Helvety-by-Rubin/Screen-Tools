# Store listing kit

Screen Tools ships GitHub installers (NSIS, DMG, AppImage). Microsoft Store, Mac App Store, and Flathub submissions need accounts, signing certificates, and screenshots of the running app. Those are not in this repository.

Brand master: `branding/helvety-mark.svg` (canonical Helvety H). Icons in `src-tauri/icons/` are generated with:

```bash
npx tauri icon branding/helvety-mark.svg
```

Then regenerate NSIS bitmaps from `src-tauri/icons/icon.png` (150×57 header, 164×314 sidebar).

## Microsoft Store (EXE / MSI product)

Tauri 2 does not emit MSIX. Partner Center product type is **EXE or MSI app**.

1. Enroll as a Microsoft Partner Center developer and reserve the name **Screen Tools by Helvety**.
2. Publisher display name must not equal the product name. Bundle publisher is `Helvety by Rubin`.
3. Build the Store installer (offline WebView2, no download during install):

   ```bash
   npm run tauri:store
   ```

4. Code-sign the NSIS `-setup.exe` with an Authenticode certificate from a Trusted Root CA.
5. Host the signed installer at a stable HTTPS URL. The Store links to that file; it must not change after submission without a new listing update.
6. Silent install argument in Partner Center: `/S` (uppercase). Example: `Helvety Screen Tools_0.8.0_x64-setup.exe /S`.
7. Listing assets in `branding/store/`:
   - `StoreLogo-300.png` — 1:1 logo
   - `Square44x44Logo.png`, `Square150x150Logo.png`, `Square310x310Logo.png` — tiles
8. Capture real 16:9 screenshots at 1366×768 or larger of gallery, overlay, editor, Live Draw, and Live Cursor. Do not invent marketing screenshots.
9. Age rating questionnaire, privacy policy URL (`https://helvety.com/privacy`), and publisher verification.

GitHub NSIS builds keep `downloadBootstrapper` WebView2 so machines without the runtime can install it. Only the Store overlay uses `offlineInstaller`.

Store copies keep the in-app updater. Microsoft never updates EXE or MSI apps for existing users ([Publish update to your MSI/EXE app](https://learn.microsoft.com/windows/apps/publish/publish-your-app/msi/publish-update-to-your-app-on-store)), so without it they would stay on their first version. It installs the regular GitHub build over the Store build; both use the same installer, settings, and install folder, and the WebView2 runtime is already present by then. Submit each release to the Store as well, so new customers start on the latest version.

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
- Windows Authenticode PFX / Azure Trusted Signing
- Apple Developer ID Application + notarization
- Partner Center and Apple Developer enrollment
