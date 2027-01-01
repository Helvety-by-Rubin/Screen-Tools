export type ScreenshotBorderIntensity = "subtle" | "balanced" | "bold"
export type CaptureWindow = "compact" | "full" | "last"
export type ScreenshotQualityMode = "fast" | "optimized" | "heavy"
export type LiveDrawModifier = "shift" | "control" | "win" | "alt" | "none"

export type LiveCursorStyle = "animated" | "solid" | "system"

export type SessionKind = "screenshot" | "screenVideo" | "liveDraw" | "liveCursor"

export type HotkeySettings = {
  modifiers: number
  sequence: number[]
  display: string
}

export type LiveDrawShapeModifiers = {
  rectangle: LiveDrawModifier
  arrow: LiveDrawModifier
  straightLine: LiveDrawModifier
  circleRight: LiveDrawModifier
  ellipseRight: LiveDrawModifier
}

export type EditorUiSettings = {
  primaryColorHex: string
  primaryThickness: number
  textFont: string
  textSize: number
  textBoldEnabled: boolean
  textItalicEnabled: boolean
  textBorderEnabled: boolean
  textBorderColorHex: string
  textBorderThickness: number
  textShadowEnabled: boolean
  borderShadowEnabled: boolean
  arrowBorderEnabled: boolean
  arrowBorderColorHex: string
  arrowBorderThickness: number
  arrowShadowEnabled: boolean
  arrowFormStyle: string
  blurRadius: number
  blurFeather: number
  blurInvertMode: boolean
  highlightDimPercent: number
  highlightInvertMode: boolean
  regionCornerRadius: number
  magnifierShape: string
  magnifierZoom: number
  magnifierShadowEnabled: boolean
}

export type AppSettings = {
  saveFolderPath: string | null
  screenshotHotkey: HotkeySettings
  liveDrawHotkey: HotkeySettings
  screenshotBorderIntensity: ScreenshotBorderIntensity
  screenshotQualityMode: ScreenshotQualityMode
  showScreenshotOverlayInstructions: boolean
  minimizeToTrayOnClose: boolean
  /** What opens after a screenshot or video. */
  captureWindow: CaptureWindow
  runAtStartup: boolean
  checkForUpdates: boolean
  globalHotkeyListenersEnabled: boolean
  captureHotkeyEnabled: boolean
  liveDrawEnabled: boolean
  liveDrawStrokeThickness: number
  liveDrawAnimationSpeed: number
  liveDrawColorSaturation: number
  liveDrawFreeDrawEnabled: boolean
  liveDrawSparkleEnabled: boolean
  liveDrawShapeModifiers: LiveDrawShapeModifiers
  liveCursorHotkey: HotkeySettings
  liveCursorEnabled: boolean
  liveCursorEscapeEnabled: boolean
  liveCursorStyle: LiveCursorStyle
  liveCursorColorHex: string
  liveCursorSize: number
  liveCursorGlowEnabled: boolean
  liveCursorPulsesEnabled: boolean
  liveCursorScrollEnabled: boolean
  liveCursorTailEnabled: boolean
  screenVideoHotkey: HotkeySettings
  screenVideoEnabled: boolean
  screenVideoComputerAudio: boolean
  /** The default device if null, like for the microphone. */
  screenVideoComputerAudioDevice: string | null
  screenVideoMicrophone: boolean
  screenVideoMicrophoneDevice: string | null
  editor: EditorUiSettings
}

export type GalleryItem = {
  path: string
  fileName: string
  modifiedDisplay: string
  relativeAge: string
  modifiedUnix: number
  sizeBytes: number
  width: number
  height: number
  edited: boolean
  /** Only videos have a length. */
  durationMs: number | null
}

export type DeleteOutcome = {
  deleted: number
  failed: string[]
  error: string | null
}

export type Rect = {
  x: number
  y: number
  width: number
  height: number
}

export type MonitorOverlay = {
  label: string
  x: number
  y: number
  width: number
  height: number
  scaleFactor: number
  previewDataUrl: string
  snapTargets: Rect[]
}

export type OverlayInit = {
  monitor: MonitorOverlay
  showInstructions: boolean
  intensity: ScreenshotBorderIntensity
  /** Whether the area is for a screenshot or a video. */
  kind: SessionKind
}

export type RecordingInit = {
  /** Relative to the monitor, in screen pixels. */
  area: Rect
  monitor: Rect
  intensity: ScreenshotBorderIntensity
  computerAudio: boolean
  microphone: boolean
}

export type SoundDevice = {
  id: string
  name: string
}

export type SoundDevices = {
  outputs: SoundDevice[]
  microphones: SoundDevice[]
}

export type SessionNotice = {
  level: "success" | "warning" | "error"
  message: string
}

/** Look of the next Live Draw stroke; speed and saturation are percentages. */
export type LiveDrawBrush = {
  thickness: number
  speed: number
  saturation: number
}

export type LiveDrawInit = {
  x: number
  y: number
  width: number
  height: number
  /** Monitor areas relative to the overlay's top-left corner. */
  monitors: Rect[]
  brush: LiveDrawBrush
  defaultBrush: LiveDrawBrush
  freeDrawEnabled: boolean
  sparkleEnabled: boolean
  intensity: ScreenshotBorderIntensity
  shapeModifiers: LiveDrawShapeModifiers
}

export type ComposeResult = {
  previewDataUrl: string
  width: number
  height: number
}

export type UpdateStatus =
  | { state: "idle" }
  | { state: "available"; version: string; manual: boolean }
  | { state: "downloading"; version: string; percent: number | null }
  | { state: "ready"; version: string }
  | { state: "installing"; version: string }

export type RouteId =
  | "gallery"
  | "settings-general"
  | "settings-screenshot"
  | "settings-screenvideo"
  | "settings-livedraw"
  | "settings-livecursor"
  | "about"
