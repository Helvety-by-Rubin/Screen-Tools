import { convertFileSrc, invoke } from "@tauri-apps/api/core"

import type {
  AppSettings,
  ComposeResult,
  DeleteOutcome,
  EditorUiSettings,
  GalleryItem,
  LiveDrawBrush,
  RecordingInit,
  SessionKind,
  SoundDevices,
  UpdateStatus,
} from "@/lib/types"

export function getSettings() {
  return invoke<AppSettings>("get_settings")
}

export function saveSettings(settings: AppSettings) {
  return invoke<AppSettings>("save_settings", { settings })
}

export function resetSettings() {
  return invoke<void>("reset_settings")
}

export function pickSaveFolder() {
  return invoke<string | null>("pick_save_folder")
}

export function getSaveFolder() {
  return invoke<string>("get_save_folder")
}

export function listCaptures() {
  return invoke<GalleryItem[]>("list_captures")
}

export function captureThumbnail(path: string) {
  return invoke<string>("capture_thumbnail", { path })
}

export function deleteCaptures(paths: string[]) {
  return invoke<DeleteOutcome>("delete_captures", { paths })
}

export function renameCapture(path: string, name: string) {
  return invoke<string>("rename_capture", { path, name })
}

export function openSaveFolder() {
  return invoke<void>("open_save_folder")
}

export function revealCaptures(paths: string[]) {
  return invoke<void>("reveal_captures", { paths })
}

export function copyCaptureFiles(paths: string[]) {
  return invoke<void>("copy_capture_files", { paths })
}

export function copyImageFile(path: string) {
  return invoke<void>("copy_image_file", { path })
}

export function copyText(text: string) {
  return invoke<void>("copy_text", { text })
}

export function openEditor(path: string) {
  return invoke<void>("open_editor", { path })
}

export function startHotkeyListen() {
  return invoke<void>("start_hotkey_listen")
}

export function cancelHotkeyListen() {
  return invoke<void>("cancel_hotkey_listen")
}

/** Live Cursor and a recording are stopped instead when they are already on. */
export function startSession(kind: SessionKind, minimizeApp: boolean) {
  return invoke<void>("start_session", { kind, minimizeApp })
}

/** Whether the main window shows only the last captures. */
export function isCompact() {
  return invoke<boolean>("is_compact")
}

/** Shrinks the main window to its compact form, or brings back the full one. */
export function setCompact(compact: boolean) {
  return invoke<void>("set_compact", { compact })
}

/** Stops the compact window from hiding by itself after a capture. */
export function keepWindowOpen() {
  return invoke<void>("keep_window_open")
}

export function isLiveCursorOn() {
  return invoke<boolean>("is_live_cursor_on")
}

export function isScreenVideoOn() {
  return invoke<boolean>("is_screen_video_on")
}

/** The devices a video can record sound from. */
export function listSoundDevices() {
  return invoke<SoundDevices>("list_sound_devices")
}

export function recordingBootstrap() {
  return invoke<RecordingInit>("recording_bootstrap")
}

/** Tauri commands reject with a plain string, not an `Error`. */
export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message
  return typeof error === "string" && error ? error : fallback
}

export function overlayPollCancel() {
  return invoke<boolean>("overlay_poll_cancel")
}

export function overlayBootstrap(label: string) {
  return invoke<import("@/lib/types").OverlayInit>("overlay_bootstrap", { label })
}

export function overlayPixels(label: string, x: number, y: number) {
  return invoke<ArrayBuffer>("overlay_pixels", { label, x, y })
}

export function overlayFrame(label: string) {
  return invoke<ArrayBuffer>("overlay_frame", { label })
}

export function livedrawBootstrap() {
  return invoke<import("@/lib/types").LiveDrawInit>("livedraw_bootstrap")
}

export function commitSelection(commit: {
  mode: "leftCommitExit" | "rightCommitContinue" | "cancel"
  monitorLabel: string
  x: number
  y: number
  width: number
  height: number
}) {
  return invoke<string | null>("commit_selection", { commit })
}

export function saveLiveDrawBrush(brush: LiveDrawBrush) {
  return invoke<void>("save_live_draw_brush", { brush })
}

export function saveEditorSettings(editor: EditorUiSettings) {
  return invoke<void>("save_editor_settings", { editor })
}

export function endLiveDraw() {
  return invoke<void>("end_live_draw")
}

export function loadEditorImage(path: string) {
  return invoke<ComposeResult>("load_editor_image", { path })
}

/** The address a video element can play the file from. */
export async function videoSource(path: string) {
  await invoke<void>("allow_video_playback", { path })
  return convertFileSrc(path)
}

/** The welcome tour needs the full window while it is open. */
export function setTourOpen(open: boolean) {
  return invoke<void>("set_tour_open", { open })
}

/** Copies the edited picture without saving it. */
export function copyEditorImage(dataUrl: string) {
  return invoke<void>("copy_editor_image", { dataUrl })
}

export function saveEditorExport(
  path: string,
  dataUrl: string,
  suffix: string,
  copy: boolean,
  overwrite: boolean,
) {
  return invoke<{ path: string; copied: boolean }>("save_editor_export", {
    path,
    dataUrl,
    suffix,
    copy,
    overwrite,
  })
}

export function appVersion() {
  return invoke<string>("app_version")
}

export function isPortableInstall() {
  return invoke<boolean>("is_portable_install")
}

/** The Microsoft Store updates this copy, so the app does not check for updates itself. */
export function isStoreInstall() {
  return invoke<boolean>("is_store_install")
}

export function getUpdateStatus() {
  return invoke<UpdateStatus>("get_update_status")
}

export function checkForUpdates() {
  return invoke<UpdateStatus>("check_for_updates")
}

export function installUpdate() {
  return invoke<void>("install_update")
}
