import type { Rect } from "@/lib/types"

import {
  EDITOR_LIMITS,
  type ActiveHandle,
  type ArrowLayer,
  type Layer,
  type MagnifierLayer,
  type MagnifierPart,
  type Point,
  type RectHandle,
  type TextLayer,
} from "./types"

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function distance(x0: number, y0: number, x1: number, y1: number): number {
  return Math.hypot(x1 - x0, y1 - y0)
}

export function normalizeRect(x0: number, y0: number, x1: number, y1: number): Rect {
  return {
    x: Math.round(Math.min(x0, x1)),
    y: Math.round(Math.min(y0, y1)),
    width: Math.round(Math.abs(x1 - x0)),
    height: Math.round(Math.abs(y1 - y0)),
  }
}

export function normalizeSquareRect(x0: number, y0: number, x1: number, y1: number): Rect {
  const dx = x1 - x0
  const dy = y1 - y0
  const side = Math.max(Math.abs(dx), Math.abs(dy))
  const endX = x0 + (dx >= 0 ? side : -side)
  const endY = y0 + (dy >= 0 ? side : -side)
  return normalizeRect(x0, y0, endX, endY)
}

export function clampPointToImage(point: Point, imageWidth: number, imageHeight: number): Point {
  return {
    x: clamp(point.x, 0, Math.max(0, imageWidth)),
    y: clamp(point.y, 0, Math.max(0, imageHeight)),
  }
}

export function clampRectToImage(
  rect: Rect,
  imageWidth: number,
  imageHeight: number,
  minSize: number = EDITOR_LIMITS.minRegionSize,
): Rect {
  const safeMinW = Math.min(minSize, Math.max(1, imageWidth))
  const safeMinH = Math.min(minSize, Math.max(1, imageHeight))
  const width = Math.round(clamp(rect.width, safeMinW, Math.max(safeMinW, imageWidth)))
  const height = Math.round(clamp(rect.height, safeMinH, Math.max(safeMinH, imageHeight)))
  const x = Math.round(clamp(rect.x, 0, Math.max(0, imageWidth - width)))
  const y = Math.round(clamp(rect.y, 0, Math.max(0, imageHeight - height)))
  return { x, y, width, height }
}

export function rectContains(rect: Rect, x: number, y: number, pad = 0): boolean {
  return (
    x >= rect.x - pad &&
    y >= rect.y - pad &&
    x <= rect.x + rect.width + pad &&
    y <= rect.y + rect.height + pad
  )
}

export function ellipseContains(rect: Rect, x: number, y: number, pad = 0): boolean {
  const rx = rect.width / 2 + pad
  const ry = rect.height / 2 + pad
  if (rx <= 0 || ry <= 0) {
    return false
  }
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const nx = (x - cx) / rx
  const ny = (y - cy) / ry
  return nx * nx + ny * ny <= 1
}

export function effectiveCornerRadius(rect: Rect, requested: number): number {
  const maxAllowed = Math.max(0, Math.floor(Math.min(rect.width, rect.height) / 2))
  return clamp(Math.round(requested), 0, maxAllowed)
}

// ---------------------------------------------------------------------------
// Text wrapping & bounds measurement
// ---------------------------------------------------------------------------

let measureCtx: CanvasRenderingContext2D | null = null

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx) {
    return measureCtx
  }
  if (typeof document === "undefined") {
    return null
  }
  const canvas = document.createElement("canvas")
  measureCtx = canvas.getContext("2d")
  return measureCtx
}

export function textCanvasFont(layer: Pick<TextLayer, "bold" | "italic" | "size" | "fontFamily">): string {
  const style = layer.italic ? "italic" : "normal"
  const weight = layer.bold ? "700" : "400"
  return `${style} ${weight} ${layer.size}px "${layer.fontFamily}", "Geist Variable", sans-serif`
}

export function wrapTextLines(
  layer: Pick<TextLayer, "text" | "wrapWidth" | "size" | "bold" | "italic" | "fontFamily">,
): string[] {
  const ctx = getMeasureContext()
  const maxWidth = Math.max(24, layer.wrapWidth)
  const paragraphs = (layer.text || "").replace(/\r\n/g, "\n").split("\n")
  if (!ctx) {
    return paragraphs.length > 0 ? paragraphs : [""]
  }
  ctx.font = textCanvasFont(layer)
  const lines: string[] = []

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push("")
      continue
    }
    const words = para.split(/(\s+)/)
    let current = ""
    for (const token of words) {
      if (!token) {
        continue
      }
      const candidate = current + token
      if (ctx.measureText(candidate).width <= maxWidth || current.length === 0) {
        // If a single word itself exceeds maxWidth, break by character
        if (current.length === 0 && ctx.measureText(token).width > maxWidth) {
          let chunk = ""
          for (const ch of token) {
            if (chunk.length > 0 && ctx.measureText(chunk + ch).width > maxWidth) {
              lines.push(chunk)
              chunk = ch
            } else {
              chunk += ch
            }
          }
          current = chunk
        } else {
          current = candidate
        }
      } else {
        lines.push(current.trimEnd())
        current = token.trimStart()
      }
    }
    lines.push(current)
  }

  return lines.length > 0 ? lines : [""]
}

export function measureTextBounds(layer: TextLayer): Rect {
  const lines = wrapTextLines(layer)
  const lineHeight = Math.max(1, layer.size * 1.28)
  const ctx = getMeasureContext()
  let maxLineWidth = Math.max(24, layer.size * 0.6)
  if (ctx) {
    ctx.font = textCanvasFont(layer)
    for (const line of lines) {
      const w = ctx.measureText(line).width
      if (w > maxLineWidth) {
        maxLineWidth = w
      }
    }
  }
  const width = Math.max(24, Math.ceil(Math.min(layer.wrapWidth, Math.max(maxLineWidth, 24))))
  const height = Math.max(Math.ceil(lineHeight), Math.ceil(lines.length * lineHeight))
  return {
    x: Math.round(layer.x),
    y: Math.round(layer.y),
    width,
    height,
  }
}

// ---------------------------------------------------------------------------
// Arrow quadratic Bézier math (matching legacy ArrowLayer & ArrowRendering)
// ---------------------------------------------------------------------------

export function arrowChordMid(arrow: Pick<ArrowLayer, "startX" | "startY" | "endX" | "endY">): Point {
  return {
    x: (arrow.startX + arrow.endX) * 0.5,
    y: (arrow.startY + arrow.endY) * 0.5,
  }
}

export function arrowControlPoint(
  arrow: Pick<ArrowLayer, "startX" | "startY" | "endX" | "endY" | "midX" | "midY">,
): Point {
  const chord = arrowChordMid(arrow)
  return {
    x: 2 * arrow.midX - chord.x,
    y: 2 * arrow.midY - chord.y,
  }
}

export function isArrowStraight(
  arrow: Pick<ArrowLayer, "startX" | "startY" | "endX" | "endY" | "midX" | "midY">,
): boolean {
  const chord = arrowChordMid(arrow)
  const dx = arrow.midX - chord.x
  const dy = arrow.midY - chord.y
  return dx * dx + dy * dy <= 0.25
}

export function evaluateQuadratic(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  t: number,
): Point {
  const u = 1 - t
  return {
    x: u * u * p0x + 2 * u * t * p1x + t * t * p2x,
    y: u * u * p0y + 2 * u * t * p1y + t * t * p2y,
  }
}

export function evaluateQuadraticTangent(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  t: number,
): Point {
  const u = 1 - t
  return {
    x: 2 * u * (p1x - p0x) + 2 * t * (p2x - p1x),
    y: 2 * u * (p1y - p0y) + 2 * t * (p2y - p1y),
  }
}

export function perpendicularDistanceToLine(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 0.0001) {
    return Math.hypot(px - x1, py - y1)
  }
  return Math.abs(dx * (py - y1) - dy * (px - x1)) / len
}

export function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq < 0.0001) {
    return Math.hypot(px - x1, py - y1)
  }
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1)
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

function distanceToArrowCurve(arrow: ArrowLayer, px: number, py: number): number {
  const cp = arrowControlPoint(arrow)
  let prev = evaluateQuadratic(arrow.startX, arrow.startY, cp.x, cp.y, arrow.endX, arrow.endY, 0)
  let minD = Number.POSITIVE_INFINITY
  const samples = 20
  for (let i = 1; i <= samples; i++) {
    const pt = evaluateQuadratic(
      arrow.startX,
      arrow.startY,
      cp.x,
      cp.y,
      arrow.endX,
      arrow.endY,
      i / samples,
    )
    const d = distanceToSegment(px, py, prev.x, prev.y, pt.x, pt.y)
    if (d < minD) {
      minD = d
    }
    prev = pt
  }
  return minD
}

// ---------------------------------------------------------------------------
// Magnifier geometry helpers
// ---------------------------------------------------------------------------

export function createLoupeFromSource(
  source: Rect,
  zoom: number,
  imageWidth: number,
  imageHeight: number,
): Rect {
  const safeZoom = clamp(zoom, EDITOR_LIMITS.magnifierZoomMin, EDITOR_LIMITS.magnifierZoomMax)
  const loupeW = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(source.width * safeZoom))
  const loupeH = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(source.height * safeZoom))
  const offsetX = Math.round(source.width * 0.35)
  const offsetY = Math.round(source.height * 0.35)
  let loupeX = source.x + source.width + offsetX
  let loupeY = source.y + offsetY
  if (loupeX + loupeW > imageWidth) {
    loupeX = Math.max(0, source.x - loupeW - offsetX)
  }
  if (loupeY + loupeH > imageHeight) {
    loupeY = Math.max(0, source.y - loupeH - offsetY)
  }
  return clampRectToImage({ x: loupeX, y: loupeY, width: loupeW, height: loupeH }, imageWidth, imageHeight)
}

export function rebuildLoupeForSource(
  source: Rect,
  currentLoupe: Rect,
  zoom: number,
  imageWidth: number,
  imageHeight: number,
): Rect {
  const safeZoom = clamp(zoom, EDITOR_LIMITS.magnifierZoomMin, EDITOR_LIMITS.magnifierZoomMax)
  const width = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(source.width * safeZoom))
  const height = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(source.height * safeZoom))
  // Keep loupe centered around its previous center
  const cx = currentLoupe.x + currentLoupe.width / 2
  const cy = currentLoupe.y + currentLoupe.height / 2
  return clampRectToImage(
    {
      x: Math.round(cx - width / 2),
      y: Math.round(cy - height / 2),
      width,
      height,
    },
    imageWidth,
    imageHeight,
  )
}

export function hitTestMagnifierPart(layer: MagnifierLayer, x: number, y: number, pad = 4): MagnifierPart | null {
  const inLoupe =
    layer.shape === "Circle"
      ? ellipseContains(layer.loupe, x, y, pad)
      : rectContains(layer.loupe, x, y, pad)
  if (inLoupe) {
    return "loupe"
  }
  const inSource =
    layer.shape === "Circle"
      ? ellipseContains(layer.source, x, y, pad)
      : rectContains(layer.source, x, y, pad)
  if (inSource) {
    return "source"
  }
  return null
}

export function intersectRayWithEllipse(center: Point, dirX: number, dirY: number, rect: Rect): Point {
  const rx = Math.max(0.5, rect.width / 2)
  const ry = Math.max(0.5, rect.height / 2)
  const a = (dirX * dirX) / (rx * rx) + (dirY * dirY) / (ry * ry)
  if (a < 1e-7) {
    return center
  }
  const t = Math.sqrt(1 / a)
  return { x: center.x + dirX * t, y: center.y + dirY * t }
}

export function intersectRayWithRect(center: Point, dirX: number, dirY: number, rect: Rect): Point {
  const left = rect.x
  const top = rect.y
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height
  let bestT = Number.POSITIVE_INFINITY

  if (Math.abs(dirX) > 1e-7) {
    const tLeft = (left - center.x) / dirX
    if (tLeft > 0) {
      const y = center.y + dirY * tLeft
      if (y >= top && y <= bottom) bestT = Math.min(bestT, tLeft)
    }
    const tRight = (right - center.x) / dirX
    if (tRight > 0) {
      const y = center.y + dirY * tRight
      if (y >= top && y <= bottom) bestT = Math.min(bestT, tRight)
    }
  }
  if (Math.abs(dirY) > 1e-7) {
    const tTop = (top - center.y) / dirY
    if (tTop > 0) {
      const x = center.x + dirX * tTop
      if (x >= left && x <= right) bestT = Math.min(bestT, tTop)
    }
    const tBottom = (bottom - center.y) / dirY
    if (tBottom > 0) {
      const x = center.x + dirX * tBottom
      if (x >= left && x <= right) bestT = Math.min(bestT, tBottom)
    }
  }
  if (!Number.isFinite(bestT)) {
    return center
  }
  return { x: center.x + dirX * bestT, y: center.y + dirY * bestT }
}

export function getMagnifierConnectorEndpoints(
  layer: MagnifierLayer,
): { sourcePoint: Point; loupePoint: Point } | null {
  const isCircle = layer.shape === "Circle"
  const sourceCenter = {
    x: layer.source.x + layer.source.width / 2,
    y: layer.source.y + layer.source.height / 2,
  }
  const loupeCenter = {
    x: layer.loupe.x + layer.loupe.width / 2,
    y: layer.loupe.y + layer.loupe.height / 2,
  }
  const dx = loupeCenter.x - sourceCenter.x
  const dy = loupeCenter.y - sourceCenter.y
  const len = Math.hypot(dx, dy)
  if (len < 0.001) {
    return null
  }
  const dirX = dx / len
  const dirY = dy / len
  const sourcePoint = isCircle
    ? intersectRayWithEllipse(sourceCenter, dirX, dirY, layer.source)
    : intersectRayWithRect(sourceCenter, dirX, dirY, layer.source)
  const loupePoint = isCircle
    ? intersectRayWithEllipse(loupeCenter, -dirX, -dirY, layer.loupe)
    : intersectRayWithRect(loupeCenter, -dirX, -dirY, layer.loupe)

  const segDx = loupePoint.x - sourcePoint.x
  const segDy = loupePoint.y - sourcePoint.y
  const segLen = Math.hypot(segDx, segDy)
  if (segLen < 2) {
    return null
  }
  // Hide connector if geometry overlaps and inverts direction
  if (segDx * dx + segDy * dy <= 0) {
    return null
  }
  return { sourcePoint, loupePoint }
}

// ---------------------------------------------------------------------------
// Layer bounds, hit testing, handle layout, and transforms
// ---------------------------------------------------------------------------

export function getLayerBounds(layer: Layer): Rect {
  switch (layer.type) {
    case "text":
      return measureTextBounds(layer)
    case "border":
    case "blur":
    case "highlight":
      return layer.rect
    case "arrow": {
      const cp = arrowControlPoint(layer)
      const minX = Math.min(layer.startX, layer.endX, layer.midX, cp.x)
      const minY = Math.min(layer.startY, layer.endY, layer.midY, cp.y)
      const maxX = Math.max(layer.startX, layer.endX, layer.midX, cp.x)
      const maxY = Math.max(layer.startY, layer.endY, layer.midY, cp.y)
      const pad = Math.max(10, Math.ceil(layer.thickness * 3))
      return {
        x: Math.floor(minX) - pad,
        y: Math.floor(minY) - pad,
        width: Math.max(1, Math.ceil(maxX) - Math.floor(minX) + pad * 2),
        height: Math.max(1, Math.ceil(maxY) - Math.floor(minY) + pad * 2),
      }
    }
    case "magnifier": {
      const left = Math.min(layer.source.x, layer.loupe.x)
      const top = Math.min(layer.source.y, layer.loupe.y)
      const right = Math.max(layer.source.x + layer.source.width, layer.loupe.x + layer.loupe.width)
      const bottom = Math.max(layer.source.y + layer.source.height, layer.loupe.y + layer.loupe.height)
      return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
    }
  }
}

export function hitTestLayer(layer: Layer, x: number, y: number, displayScale: number): boolean {
  if (!layer.visible) {
    return false
  }
  const hitPad = Math.max(4, 8 / Math.max(displayScale, 0.1))
  switch (layer.type) {
    case "text": {
      const bounds = measureTextBounds(layer)
      return rectContains(bounds, x, y, hitPad)
    }
    case "border":
    case "blur":
    case "highlight":
      return rectContains(layer.rect, x, y, hitPad)
    case "arrow": {
      const radius = Math.max(
        hitPad + 4,
        layer.formStyle === "Tapered" ? layer.thickness * 2.4 + 4 : layer.thickness + 4,
      )
      const d = isArrowStraight(layer)
        ? distanceToSegment(x, y, layer.startX, layer.startY, layer.endX, layer.endY)
        : distanceToArrowCurve(layer, x, y)
      return d <= radius
    }
    case "magnifier":
      return hitTestMagnifierPart(layer, x, y, hitPad) !== null
  }
}

export function getRectHandlePositions(rect: Rect): Record<RectHandle, Point> {
  const x0 = rect.x
  const x1 = rect.x + rect.width / 2
  const x2 = rect.x + rect.width
  const y0 = rect.y
  const y1 = rect.y + rect.height / 2
  const y2 = rect.y + rect.height
  return {
    nw: { x: x0, y: y0 },
    n: { x: x1, y: y0 },
    ne: { x: x2, y: y0 },
    e: { x: x2, y: y1 },
    se: { x: x2, y: y2 },
    s: { x: x1, y: y2 },
    sw: { x: x0, y: y2 },
    w: { x: x0, y: y1 },
  }
}

export function hitTestRectHandles(
  rect: Rect,
  x: number,
  y: number,
  hitRadius: number,
  allowedHandles?: RectHandle[],
): RectHandle | null {
  const handles = getRectHandlePositions(rect)
  const keys = allowedHandles ?? (["nw", "ne", "se", "sw", "n", "e", "s", "w"] as RectHandle[])
  for (const key of keys) {
    const pt = handles[key]
    if (distance(x, y, pt.x, pt.y) <= hitRadius) {
      return key
    }
  }
  return null
}

export function hitTestLayerHandle(
  layer: Layer,
  x: number,
  y: number,
  displayScale: number,
): ActiveHandle | null {
  const hitRadius = Math.max(7, 10 / Math.max(displayScale, 0.1))
  switch (layer.type) {
    case "arrow": {
      if (distance(x, y, layer.endX, layer.endY) <= hitRadius) {
        return { kind: "arrow", handle: "end" }
      }
      if (distance(x, y, layer.startX, layer.startY) <= hitRadius) {
        return { kind: "arrow", handle: "start" }
      }
      if (distance(x, y, layer.midX, layer.midY) <= hitRadius) {
        return { kind: "arrow", handle: "mid" }
      }
      return null
    }
    case "border":
    case "blur":
    case "highlight": {
      const handle = hitTestRectHandles(layer.rect, x, y, hitRadius)
      return handle ? { kind: "rect", handle } : null
    }
    case "text": {
      const bounds = measureTextBounds(layer)
      // Text supports horizontal wrap-width handles (e / w) and corner font-scale handles
      const handle = hitTestRectHandles(bounds, x, y, hitRadius, ["e", "w", "se", "ne", "sw", "nw"])
      return handle ? { kind: "rect", handle } : null
    }
    case "magnifier": {
      const loupeHandle = hitTestRectHandles(layer.loupe, x, y, hitRadius, ["nw", "ne", "se", "sw"])
      if (loupeHandle) {
        return { kind: "magnifier", part: "loupe", handle: loupeHandle }
      }
      const sourceHandle = hitTestRectHandles(layer.source, x, y, hitRadius, ["nw", "ne", "se", "sw"])
      if (sourceHandle) {
        return { kind: "magnifier", part: "source", handle: sourceHandle }
      }
      return null
    }
  }
}

export function resizeRectByHandle(
  origin: Rect,
  handle: RectHandle,
  dx: number,
  dy: number,
  imageWidth: number,
  imageHeight: number,
  keepSquare = false,
): Rect {
  let left = origin.x
  let top = origin.y
  let right = origin.x + origin.width
  let bottom = origin.y + origin.height

  if (handle.includes("w")) left += dx
  if (handle.includes("e")) right += dx
  if (handle.includes("n")) top += dy
  if (handle.includes("s")) bottom += dy

  const minSize = EDITOR_LIMITS.minRegionSize
  if (right - left < minSize) {
    if (handle.includes("w")) left = right - minSize
    else right = left + minSize
  }
  if (bottom - top < minSize) {
    if (handle.includes("n")) top = bottom - minSize
    else bottom = top + minSize
  }

  if (keepSquare) {
    const side = Math.max(minSize, Math.round(Math.max(right - left, bottom - top)))
    if (handle.includes("w")) left = right - side
    else right = left + side
    if (handle.includes("n")) top = bottom - side
    else bottom = top + side
  }

  return clampRectToImage(
    {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.round(right - left),
      height: Math.round(bottom - top),
    },
    imageWidth,
    imageHeight,
    minSize,
  )
}

export function translateLayer(
  layer: Layer,
  dx: number,
  dy: number,
  imageWidth: number,
  imageHeight: number,
  magnifierPart?: MagnifierPart,
): Layer {
  switch (layer.type) {
    case "text": {
      const bounds = measureTextBounds(layer)
      const x = Math.round(clamp(layer.x + dx, 0, Math.max(0, imageWidth - bounds.width)))
      const y = Math.round(clamp(layer.y + dy, 0, Math.max(0, imageHeight - bounds.height)))
      return { ...layer, x, y }
    }
    case "border":
    case "blur":
    case "highlight": {
      const rect = {
        ...layer.rect,
        x: Math.round(clamp(layer.rect.x + dx, 0, Math.max(0, imageWidth - layer.rect.width))),
        y: Math.round(clamp(layer.rect.y + dy, 0, Math.max(0, imageHeight - layer.rect.height))),
      }
      return { ...layer, rect }
    }
    case "arrow": {
      const nextStartX = clamp(layer.startX + dx, 0, imageWidth)
      const nextStartY = clamp(layer.startY + dy, 0, imageHeight)
      const appliedDx = nextStartX - layer.startX
      const appliedDy = nextStartY - layer.startY
      return {
        ...layer,
        startX: layer.startX + appliedDx,
        startY: layer.startY + appliedDy,
        endX: clamp(layer.endX + appliedDx, 0, imageWidth),
        endY: clamp(layer.endY + appliedDy, 0, imageHeight),
        midX: clamp(layer.midX + appliedDx, 0, imageWidth),
        midY: clamp(layer.midY + appliedDy, 0, imageHeight),
      }
    }
    case "magnifier": {
      const shiftClamped = (r: Rect): Rect => ({
        ...r,
        x: Math.round(clamp(r.x + dx, 0, Math.max(0, imageWidth - r.width))),
        y: Math.round(clamp(r.y + dy, 0, Math.max(0, imageHeight - r.height))),
      })
      if (magnifierPart === "source") {
        return { ...layer, source: shiftClamped(layer.source) }
      }
      if (magnifierPart === "loupe") {
        return { ...layer, loupe: shiftClamped(layer.loupe) }
      }
      return {
        ...layer,
        source: shiftClamped(layer.source),
        loupe: shiftClamped(layer.loupe),
      }
    }
  }
}

export function applyHandleResizeToLayer(
  origin: Layer,
  activeHandle: ActiveHandle,
  point: Point,
  startPoint: Point,
  imageWidth: number,
  imageHeight: number,
): Layer {
  const dx = point.x - startPoint.x
  const dy = point.y - startPoint.y

  if (activeHandle.kind === "arrow" && origin.type === "arrow") {
    const clamped = clampPointToImage(point, imageWidth, imageHeight)
    const wasStraight = isArrowStraight(origin)
    if (activeHandle.handle === "start") {
      const next: ArrowLayer = { ...origin, startX: clamped.x, startY: clamped.y }
      if (wasStraight) {
        const mid = arrowChordMid(next)
        next.midX = mid.x
        next.midY = mid.y
      }
      return next
    }
    if (activeHandle.handle === "end") {
      const next: ArrowLayer = { ...origin, endX: clamped.x, endY: clamped.y }
      if (wasStraight) {
        const mid = arrowChordMid(next)
        next.midX = mid.x
        next.midY = mid.y
      }
      return next
    }
    // Dragging the mid handle bends the arrow; snaps to straight when within 6px of chord
    const perpDist = perpendicularDistanceToLine(
      clamped.x,
      clamped.y,
      origin.startX,
      origin.startY,
      origin.endX,
      origin.endY,
    )
    if (perpDist <= EDITOR_LIMITS.straightSnapPx) {
      const mid = arrowChordMid(origin)
      return { ...origin, midX: mid.x, midY: mid.y }
    }
    return { ...origin, midX: clamped.x, midY: clamped.y }
  }

  if (activeHandle.kind === "rect") {
    if (origin.type === "border" || origin.type === "blur" || origin.type === "highlight") {
      const rect = resizeRectByHandle(origin.rect, activeHandle.handle, dx, dy, imageWidth, imageHeight)
      return { ...origin, rect }
    }
    if (origin.type === "text") {
      const bounds = measureTextBounds(origin)
      if (activeHandle.handle === "e") {
        const nextWrap = Math.round(clamp(bounds.width + dx, 48, Math.max(48, imageWidth - origin.x)))
        return { ...origin, wrapWidth: nextWrap }
      }
      if (activeHandle.handle === "w") {
        const right = origin.x + bounds.width
        const nextX = Math.round(clamp(origin.x + dx, 0, Math.max(0, right - 48)))
        return { ...origin, x: nextX, wrapWidth: Math.max(48, right - nextX) }
      }
      // Corner drag scales font size proportionally
      const scaleFactor = Math.max(0.25, (bounds.height + (activeHandle.handle.includes("n") ? -dy : dy)) / Math.max(1, bounds.height))
      const nextSize = Math.round(
        clamp(origin.size * scaleFactor, EDITOR_LIMITS.fontSizeMin, EDITOR_LIMITS.fontSizeMax),
      )
      return { ...origin, size: nextSize }
    }
  }

  if (activeHandle.kind === "magnifier" && origin.type === "magnifier") {
    const keepSquare = origin.shape === "Circle"
    if (activeHandle.part === "source") {
      const nextSource = resizeRectByHandle(
        origin.source,
        activeHandle.handle,
        dx,
        dy,
        imageWidth,
        imageHeight,
        keepSquare,
      )
      const nextLoupe = rebuildLoupeForSource(
        nextSource,
        origin.loupe,
        origin.zoom,
        imageWidth,
        imageHeight,
      )
      return { ...origin, source: nextSource, loupe: nextLoupe }
    }
    const nextLoupe = resizeRectByHandle(
      origin.loupe,
      activeHandle.handle,
      dx,
      dy,
      imageWidth,
      imageHeight,
      keepSquare,
    )
    const srcW = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(nextLoupe.width / origin.zoom))
    const srcH = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(nextLoupe.height / origin.zoom))
    const srcCx = origin.source.x + origin.source.width / 2
    const srcCy = origin.source.y + origin.source.height / 2
    const nextSource = clampRectToImage(
      {
        x: Math.round(srcCx - srcW / 2),
        y: Math.round(srcCy - srcH / 2),
        width: keepSquare ? Math.min(srcW, srcH) : srcW,
        height: keepSquare ? Math.min(srcW, srcH) : srcH,
      },
      imageWidth,
      imageHeight,
    )
    return { ...origin, source: nextSource, loupe: nextLoupe }
  }

  return origin
}

export function cursorForHandle(handle: ActiveHandle | null): string {
  if (!handle) {
    return "default"
  }
  if (handle.kind === "arrow") {
    return "grab"
  }
  const h = handle.handle
  if (h === "nw" || h === "se") return "nwse-resize"
  if (h === "ne" || h === "sw") return "nesw-resize"
  if (h === "n" || h === "s") return "ns-resize"
  return "ew-resize"
}
