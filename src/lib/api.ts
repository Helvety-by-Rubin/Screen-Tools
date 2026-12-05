import { invoke } from "@tauri-apps/api/core"

import type {
  AppSettings,
  ComposeEffects,
  ComposeResult,
  GalleryItem,
  Rect,
} from "@/lib/types"

export function getSettings() {
  return invoke<AppSettings>("get_settings")
}

export function saveSettings(settings: AppSettings) {
  return invoke<AppSettings>("save_settings", { settings })
}

export function resetSettings() {
  return invoke<AppSettings>("reset_settings")
}

export function pickSaveFolder() {
  return invoke<string | null>("pick_save_folder")
}

export function ensureSaveFolder() {
  return invoke<string>("ensure_save_folder")
}

export function listCaptures() {
  return invoke<GalleryItem[]>("list_captures")
}

export function captureThumbnail(path: string) {
  return invoke<string>("capture_thumbnail", { path })
}

export function deleteCapture(path: string) {
  return invoke<void>("delete_capture", { path })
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

export function startHotkeyListen(kind: "screenshot" | "liveDraw") {
  return invoke<void>("start_hotkey_listen", { kind })
}

export function cancelHotkeyListen() {
  return invoke<void>("cancel_hotkey_listen")
}

export function overlayPollCancel() {
  return invoke<boolean>("overlay_poll_cancel")
}

export function overlayBootstrap(label: string) {
  return invoke<import("@/lib/types").OverlayInit>("overlay_bootstrap", { label })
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

export function triggerScreenshot() {
  return invoke<void>("trigger_screenshot")
}

export function triggerLiveDraw() {
  return invoke<void>("trigger_live_draw")
}

export function endLiveDraw() {
  return invoke<void>("end_live_draw")
}

export function loadEditorImage(path: string) {
  return invoke<ComposeResult>("load_editor_image", { path })
}

export function composeEffects(path: string, effects: ComposeEffects) {
  return invoke<ComposeResult>("compose_effects", { path, effects })
}

export function sampleColor(path: string, effects: ComposeEffects, x: number, y: number) {
  return invoke<string>("sample_color", { path, effects, x, y })
}

export function estimateExport(
  path: string,
  effects: ComposeEffects,
  crop: Rect | null,
  scalePercent: number,
) {
  return invoke<number>("estimate_export", { path, effects, crop, scalePercent })
}

export function saveEditorExport(
  path: string,
  dataUrl: string,
  suffix: string,
  copy: boolean,
) {
  return invoke<string>("save_editor_export", { path, dataUrl, suffix, copy })
}

export function appVersion() {
  return invoke<string>("app_version")
}

export function isPortableInstall() {
  return invoke<boolean>("is_portable_install")
}
