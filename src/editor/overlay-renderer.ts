import type { Rect } from "@/lib/types"

import {
  arrowChordMid,
  getRectHandlePositions,
  isArrowStraight,
  measureTextBounds,
} from "./geometry"
import { renderSingleVectorLayer } from "./layer-renderer"
import type { ArrowLayer, EditorTool, Layer, MagnifierLayer, Point, RectHandle } from "./types"

const ACCENT_HEX = "#FF0066"

export type DragPreview =
  | { kind: "layer"; layer: Layer }
  | { kind: "region"; tool: "blur" | "highlight" | "text"; rect: Rect }
  | { kind: "crop"; rect: Rect }

export type ColorLoupeState = {
  point: Point
  hex: string
}

/**
 * Draws interactive editor chrome (live drag preview, crop overlay, selection handles,
 * arrow bend handles, color picker loupe) on top of the canvas. Never included in export.
 */
export function renderEditorOverlay(
  ctx: CanvasRenderingContext2D,
  options: {
    imageWidth: number
    imageHeight: number
    displayScale: number
    composedBase: HTMLCanvasElement
    tool: EditorTool
    selectedLayer: Layer | null
    editingTextId: string | null
    crop: Rect | null
    dragPreview: DragPreview | null
    colorLoupe: ColorLoupeState | null
  },
) {
  const {
    imageWidth,
    imageHeight,
    displayScale,
    composedBase,
    tool,
    selectedLayer,
    editingTextId,
    crop,
    dragPreview,
    colorLoupe,
  } = options

  // Scale factor to convert desired screen pixels -> canvas pixels
  const px = 1 / Math.max(displayScale, 0.08)

  // 1. Live drag preview
  if (dragPreview) {
    if (dragPreview.kind === "layer") {
      renderSingleVectorLayer(ctx, dragPreview.layer, composedBase)
    } else if (dragPreview.kind === "region") {
      drawRegionPreview(ctx, dragPreview.rect, dragPreview.tool, px)
    }
  }

  // 2. Crop overlay (either live drag crop or committed crop)
  const activeCrop = dragPreview?.kind === "crop" ? dragPreview.rect : crop
  if (activeCrop && activeCrop.width > 0 && activeCrop.height > 0) {
    drawCropOverlay(ctx, activeCrop, imageWidth, imageHeight, px, tool === "crop" || tool === "canvas")
  }

  // 3. Selection handles for selected layer
  if (selectedLayer && selectedLayer.visible && selectedLayer.id !== editingTextId) {
    drawLayerSelection(ctx, selectedLayer, px)
  }

  // 4. Floating color picker loupe when Color tool is active and hovering canvas
  if (tool === "color" && colorLoupe) {
    drawColorLoupe(ctx, composedBase, colorLoupe, imageWidth, imageHeight, px)
  }
}

function drawRegionPreview(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  tool: "blur" | "highlight" | "text",
  px: number,
) {
  ctx.save()
  if (tool === "blur") {
    ctx.fillStyle = "rgba(148, 163, 184, 0.28)"
  } else if (tool === "highlight") {
    ctx.fillStyle = "rgba(250, 204, 21, 0.22)"
  } else {
    ctx.fillStyle = "rgba(255, 0, 102, 0.12)"
  }
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  ctx.strokeStyle = "rgba(0, 0, 0, 0.65)"
  ctx.lineWidth = 2.5 * px
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height)
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1.5 * px
  ctx.setLineDash([6 * px, 4 * px])
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height)
  ctx.restore()
}

function drawCropOverlay(
  ctx: CanvasRenderingContext2D,
  crop: Rect,
  imageWidth: number,
  imageHeight: number,
  px: number,
  showHandles: boolean,
) {
  ctx.save()
  // Dim exterior outside crop rect using even-odd fill rule
  ctx.fillStyle = "rgba(0, 0, 0, 0.58)"
  ctx.beginPath()
  ctx.rect(0, 0, imageWidth, imageHeight)
  ctx.rect(crop.x, crop.y, crop.width, crop.height)
  ctx.fill("evenodd")

  // Rule-of-thirds interior guide lines
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)"
  ctx.lineWidth = 1 * px
  ctx.beginPath()
  for (let i = 1; i <= 2; i++) {
    const gx = crop.x + (crop.width * i) / 3
    const gy = crop.y + (crop.height * i) / 3
    ctx.moveTo(gx, crop.y)
    ctx.lineTo(gx, crop.y + crop.height)
    ctx.moveTo(crop.x, gy)
    ctx.lineTo(crop.x + crop.width, gy)
  }
  ctx.stroke()

  // Crisp frame border
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1.5 * px
  ctx.strokeRect(crop.x, crop.y, crop.width, crop.height)

  // Corner L-brackets & handles
  if (showHandles) {
    drawRectHandles(ctx, crop, px, ["nw", "n", "ne", "e", "se", "s", "sw", "w"], "#ffffff")
  }

  // Dimension badge
  const label = `${crop.width} × ${crop.height} px`
  const fontSize = Math.max(10, 11.5 * px)
  ctx.font = `600 ${fontSize}px "Geist Variable", sans-serif`
  const textW = ctx.measureText(label).width
  const padX = 7 * px
  const padY = 4 * px
  const boxW = textW + padX * 2
  const boxH = fontSize + padY * 2
  const boxX = Math.max(4 * px, Math.min(imageWidth - boxW - 4 * px, crop.x + 6 * px))
  const boxY = crop.y - boxH - 6 * px >= 4 * px ? crop.y - boxH - 6 * px : crop.y + 6 * px

  ctx.fillStyle = "rgba(15, 23, 42, 0.88)"
  ctx.beginPath()
  ctx.roundRect(boxX, boxY, boxW, boxH, 5 * px)
  ctx.fill()
  ctx.fillStyle = "#ffffff"
  ctx.textBaseline = "middle"
  ctx.fillText(label, boxX + padX, boxY + boxH / 2)

  ctx.restore()
}

function drawLayerSelection(ctx: CanvasRenderingContext2D, layer: Layer, px: number) {
  switch (layer.type) {
    case "arrow":
      drawArrowSelection(ctx, layer, px)
      break
    case "magnifier":
      drawMagnifierSelection(ctx, layer, px)
      break
    case "text": {
      const bounds = measureTextBounds(layer)
      drawSelectionFrame(ctx, bounds, px)
      drawRectHandles(ctx, bounds, px, ["nw", "ne", "se", "sw", "e", "w"], ACCENT_HEX)
      break
    }
    case "border":
    case "blur":
    case "highlight":
      drawSelectionFrame(ctx, layer.rect, px)
      drawRectHandles(ctx, layer.rect, px, ["nw", "n", "ne", "e", "se", "s", "sw", "w"], ACCENT_HEX)
      break
  }
}

function drawSelectionFrame(ctx: CanvasRenderingContext2D, rect: Rect, px: number) {
  ctx.save()
  ctx.strokeStyle = "rgba(0, 0, 0, 0.6)"
  ctx.lineWidth = 2.5 * px
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height)
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1.25 * px
  ctx.setLineDash([5 * px, 3 * px])
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height)
  ctx.restore()
}

function drawRectHandles(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  px: number,
  keys: RectHandle[],
  accent: string,
) {
  const handles = getRectHandlePositions(rect)
  const size = 8 * px
  const half = size / 2
  ctx.save()
  for (const key of keys) {
    const pt = handles[key]
    ctx.fillStyle = "#ffffff"
    ctx.strokeStyle = accent
    ctx.lineWidth = 1.75 * px
    ctx.beginPath()
    ctx.roundRect(pt.x - half, pt.y - half, size, size, 2 * px)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

function drawArrowSelection(ctx: CanvasRenderingContext2D, layer: ArrowLayer, px: number) {
  const straight = isArrowStraight(layer)
  const chord = arrowChordMid(layer)

  ctx.save()
  // Guide line from chord midpoint to bend handle when curved
  if (!straight) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)"
    ctx.lineWidth = 1 * px
    ctx.setLineDash([4 * px, 3 * px])
    ctx.beginPath()
    ctx.moveTo(chord.x, chord.y)
    ctx.lineTo(layer.midX, layer.midY)
    ctx.stroke()
    ctx.setLineDash([])
  }

  // Start & end endpoint handles (circles)
  drawCircleHandle(ctx, layer.startX, layer.startY, 5.5 * px, "#ffffff", ACCENT_HEX, px)
  drawCircleHandle(ctx, layer.endX, layer.endY, 5.5 * px, "#ffffff", ACCENT_HEX, px)

  // Midpoint bend handle (diamond)
  const r = 5.5 * px
  ctx.fillStyle = straight ? "#ffffff" : ACCENT_HEX
  ctx.strokeStyle = straight ? ACCENT_HEX : "#ffffff"
  ctx.lineWidth = 1.75 * px
  ctx.beginPath()
  ctx.moveTo(layer.midX, layer.midY - r)
  ctx.lineTo(layer.midX + r, layer.midY)
  ctx.lineTo(layer.midX, layer.midY + r)
  ctx.lineTo(layer.midX - r, layer.midY)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

function drawCircleHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  fill: string,
  stroke: string,
  px: number,
) {
  ctx.fillStyle = fill
  ctx.strokeStyle = stroke
  ctx.lineWidth = 1.75 * px
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

function drawMagnifierSelection(ctx: CanvasRenderingContext2D, layer: MagnifierLayer, px: number) {
  drawSelectionFrame(ctx, layer.source, px)
  drawRectHandles(ctx, layer.source, px, ["nw", "ne", "se", "sw"], "#38BDF8")
  drawSelectionFrame(ctx, layer.loupe, px)
  drawRectHandles(ctx, layer.loupe, px, ["nw", "ne", "se", "sw"], ACCENT_HEX)
}

function drawColorLoupe(
  ctx: CanvasRenderingContext2D,
  composedBase: HTMLCanvasElement,
  loupe: ColorLoupeState,
  imageWidth: number,
  imageHeight: number,
  px: number,
) {
  const sampleGrid = 9 // 9x9 source pixels
  const halfGrid = Math.floor(sampleGrid / 2)
  const cellPx = 10 * px
  const loupeRadius = (sampleGrid * cellPx) / 2
  const offset = loupeRadius + 18 * px

  // Position loupe neatly to the top-right (or flip if near image edge)
  let cx = loupe.point.x + offset
  let cy = loupe.point.y - offset
  if (cx + loupeRadius + 8 * px > imageWidth) {
    cx = loupe.point.x - offset
  }
  if (cy - loupeRadius - 8 * px < 0) {
    cy = loupe.point.y + offset
  }
  if (cy + loupeRadius + 24 * px > imageHeight) {
    cy = Math.max(loupeRadius + 8 * px, imageHeight - loupeRadius - 24 * px)
  }

  ctx.save()
  // Drop shadow
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)"
  ctx.shadowBlur = 12 * px
  ctx.shadowOffsetY = 4 * px
  ctx.fillStyle = "#0f172a"
  ctx.beginPath()
  ctx.arc(cx, cy, loupeRadius, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowColor = "transparent"

  // Magnified pixel grid clipped to circle
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, loupeRadius, 0, Math.PI * 2)
  ctx.clip()
  ctx.imageSmoothingEnabled = false
  const srcX = Math.floor(loupe.point.x) - halfGrid
  const srcY = Math.floor(loupe.point.y) - halfGrid
  ctx.drawImage(
    composedBase,
    srcX,
    srcY,
    sampleGrid,
    sampleGrid,
    cx - loupeRadius,
    cy - loupeRadius,
    sampleGrid * cellPx,
    sampleGrid * cellPx,
  )

  // Center pixel reticle
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1.5 * px
  ctx.strokeRect(cx - cellPx / 2, cy - cellPx / 2, cellPx, cellPx)
  ctx.strokeStyle = "#000000"
  ctx.lineWidth = 0.75 * px
  ctx.strokeRect(cx - cellPx / 2 - 1 * px, cy - cellPx / 2 - 1 * px, cellPx + 2 * px, cellPx + 2 * px)
  ctx.restore()

  // Outer ring tinted with sampled color
  ctx.strokeStyle = loupe.hex
  ctx.lineWidth = 3 * px
  ctx.beginPath()
  ctx.arc(cx, cy, loupeRadius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1 * px
  ctx.beginPath()
  ctx.arc(cx, cy, loupeRadius + 1.5 * px, 0, Math.PI * 2)
  ctx.stroke()

  // Hex pill below loupe
  const fontSize = 11 * px
  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`
  const labelW = ctx.measureText(loupe.hex).width + 14 * px
  const labelH = fontSize + 8 * px
  const labelX = cx - labelW / 2
  const labelY = cy + loupeRadius + 6 * px
  ctx.fillStyle = "rgba(15, 23, 42, 0.92)"
  ctx.beginPath()
  ctx.roundRect(labelX, labelY, labelW, labelH, 5 * px)
  ctx.fill()
  ctx.fillStyle = "#ffffff"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(loupe.hex, cx, labelY + labelH / 2)

  ctx.restore()
}
