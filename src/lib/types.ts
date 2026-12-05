export type ScreenshotBorderIntensity = "subtle" | "balanced" | "bold"
export type ScreenshotQualityMode = "fast" | "optimized" | "heavy"
export type LiveDrawModifier = "shift" | "control" | "win" | "alt" | "none"
export type GallerySection = "today" | "yesterday" | "lastWeek" | "older"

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
  performanceModeEnabled: boolean
}

export type AppSettings = {
  saveFolderPath: string | null
  screenshotHotkey: HotkeySettings
  liveDrawHotkey: HotkeySettings
  screenshotBorderIntensity: ScreenshotBorderIntensity
  screenshotQualityMode: ScreenshotQualityMode
  showScreenshotOverlayInstructions: boolean
  minimizeToTrayOnClose: boolean
  runAtStartup: boolean
  globalHotkeyListenersEnabled: boolean
  captureHotkeyEnabled: boolean
  liveDrawEnabled: boolean
  liveDrawStrokeThickness: number
  liveDrawFreeDrawEnabled: boolean
  liveDrawSparkleEnabled: boolean
  liveDrawShapeModifiers: LiveDrawShapeModifiers
  editor: EditorUiSettings
}

export type GalleryItem = {
  path: string
  fileName: string
  modifiedDisplay: string
  relativeAge: string
  section: GallerySection
  modifiedUnix: number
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
}

export type SelectionCommitMode = "leftCommitExit" | "rightCommitContinue" | "cancel"

export type LiveDrawInit = {
  x: number
  y: number
  width: number
  height: number
  strokeThickness: number
  freeDrawEnabled: boolean
  sparkleEnabled: boolean
  intensity: ScreenshotBorderIntensity
  shapeModifiers: LiveDrawShapeModifiers
}

export type ComposeEffects = {
  blurRegions: EffectRegion[]
  blurRadius: number
  blurInvert: boolean
  highlightRegions: EffectRegion[]
  highlightDimPercent: number
  highlightInvert: boolean
}

export type EffectRegion = Rect & {
  cornerRadius: number
  feather: number
}

export type ComposeResult = {
  previewDataUrl: string
  width: number
  height: number
}

export type RouteId =
  | "gallery"
  | "settings-general"
  | "settings-screenshot"
  | "settings-livedraw"
  | "about"
