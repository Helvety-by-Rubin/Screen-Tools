import { IS_WINDOWS } from "@/lib/platform"
import type { AppSettings, SessionKind } from "@/lib/types"

/** The hotkey that starts a tool, or nothing while it is off or not available. */
export function activeHotkey(settings: AppSettings, kind: SessionKind) {
  if (!IS_WINDOWS || !settings.globalHotkeyListenersEnabled) {
    return undefined
  }
  const [enabled, hotkey] = {
    screenshot: [settings.captureHotkeyEnabled, settings.screenshotHotkey] as const,
    screenVideo: [settings.screenVideoEnabled, settings.screenVideoHotkey] as const,
    liveDraw: [settings.liveDrawEnabled, settings.liveDrawHotkey] as const,
    liveCursor: [settings.liveCursorEnabled, settings.liveCursorHotkey] as const,
  }[kind]
  return enabled ? hotkey.display : undefined
}
