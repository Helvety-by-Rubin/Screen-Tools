import type { Rect } from "@/lib/types"

export type EditorTool =
  | "canvas"
  | "text"
  | "arrow"
  | "border"
  | "highlight"
  | "blur"
  | "magnifier"
  | "crop"
  | "resize"
  | "color"

export type ArrowFormStyle = "Tapered" | "Straight"
export type MagnifierShape = "Circle" | "Rectangle"
export type MagnifierPart = "source" | "loupe"

export type LayerBase = {
  id: string
  visible: boolean
}

export type TextLayer = LayerBase & {
  type: "text"
  x: number
  y: number
  wrapWidth: number
  text: string
  color: string
  fontFamily: string
  size: number
  bold: boolean
  italic: boolean
  hasBorder: boolean
  borderColor: string
  borderThickness: number
  hasShadow: boolean
}

export type BorderLayer = LayerBase & {
  type: "border"
  rect: Rect
  color: string
  thickness: number
  cornerRadius: number
  hasShadow: boolean
}

export type BlurLayer = LayerBase & {
  type: "blur"
  rect: Rect
  radius: number
  feather: number
  cornerRadius: number
}

export type HighlightLayer = LayerBase & {
  type: "highlight"
  rect: Rect
  cornerRadius: number
}

export type ArrowLayer = LayerBase & {
  type: "arrow"
  startX: number
  startY: number
  endX: number
  endY: number
  midX: number
  midY: number
  color: string
  thickness: number
  formStyle: ArrowFormStyle
  hasBorder: boolean
  borderColor: string
  borderThickness: number
  hasShadow: boolean
}

export type MagnifierLayer = LayerBase & {
  type: "magnifier"
  source: Rect
  loupe: Rect
  shape: MagnifierShape
  zoom: number
  color: string
  thickness: number
  hasShadow: boolean
}

export type Layer =
  | TextLayer
  | BorderLayer
  | BlurLayer
  | HighlightLayer
  | ArrowLayer
  | MagnifierLayer

export type RectHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"
export type ArrowHandle = "start" | "mid" | "end"

export type ActiveHandle =
  | { kind: "rect"; handle: RectHandle }
  | { kind: "arrow"; handle: ArrowHandle }
  | { kind: "magnifier"; part: MagnifierPart; handle: RectHandle }
  | { kind: "crop"; handle: RectHandle }

export type SampledColor = {
  hex: string
  r: number
  g: number
  b: number
  x: number
  y: number
}

export type Point = {
  x: number
  y: number
}

export type CropAspectPreset = "free" | "16:9" | "4:3" | "1:1"

export const COLOR_PRESETS: { name: string; hex: string }[] = [
  { name: "Helvety Fuchsia", hex: "#FF0066" },
  { name: "Crimson Red", hex: "#EF4444" },
  { name: "Amber Orange", hex: "#F97316" },
  { name: "Sun Yellow", hex: "#FACC15" },
  { name: "Emerald Green", hex: "#22C55E" },
  { name: "Cyan", hex: "#06B6D4" },
  { name: "Cobalt Blue", hex: "#3B82F6" },
  { name: "Violet", hex: "#8B5CF6" },
  { name: "White", hex: "#FFFFFF" },
  { name: "Neutral Gray", hex: "#94A3B8" },
  { name: "Charcoal", hex: "#1E293B" },
  { name: "Black", hex: "#000000" },
]

export const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: "Geist", value: "Geist Variable" },
  { label: "Segoe UI", value: "Segoe UI" },
  { label: "Inter / System", value: "system-ui" },
  { label: "Arial", value: "Arial" },
  { label: "Georgia", value: "Georgia" },
  { label: "Consolas / Mono", value: "Consolas" },
]

export const EDITOR_LIMITS = {
  minZoom: 0.1,
  maxZoom: 8,
  zoomStep: 1.25,
  wheelZoomStep: 1.12,
  minDragSize: 6,
  minRegionSize: 10,
  fontSizeMin: 12,
  fontSizeMax: 160,
  thicknessMin: 1,
  thicknessMax: 32,
  outlineThicknessMin: 1,
  outlineThicknessMax: 12,
  cornerRadiusMin: 0,
  cornerRadiusMax: 100,
  blurRadiusMin: 1,
  blurRadiusMax: 40,
  blurFeatherMin: 0,
  blurFeatherMax: 40,
  highlightDimMin: 5,
  highlightDimMax: 85,
  magnifierZoomMin: 1.5,
  magnifierZoomMax: 4.0,
  straightSnapPx: 6,
} as const

/**
 * Normalizes both 6-digit `#RRGGBB` and legacy WinUI 8-digit `#AARRGGBB` hex strings
 * into clean CSS `#RRGGBB` format.
 */
export function normalizeHexColor(value: string | undefined, fallback = "#FF0066"): string {
  if (!value) {
    return fallback
  }
  const trimmed = value.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase()
  }
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) {
    // Legacy WinUI format is #AARRGGBB; strip leading alpha byte to get #RRGGBB.
    return `#${trimmed.slice(3, 9).toUpperCase()}`
  }
  return fallback
}

export function normalizeArrowStyle(value: string | undefined): ArrowFormStyle {
  return value === "Straight" ? "Straight" : "Tapered"
}

export function normalizeMagnifierShape(value: string | undefined): MagnifierShape {
  return value === "Square" || value === "Rectangle" ? "Rectangle" : "Circle"
}

export type SaveOptions = {
  copy: boolean
  /** Replace the opened image instead of saving a new one next to it. */
  overwrite: boolean
}
