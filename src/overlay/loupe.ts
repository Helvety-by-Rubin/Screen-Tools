import type { Point } from "@/lib/chrome"
import type { Rect } from "@/lib/types"

/** Edge length of the square pixel patches served by `overlay_pixels`. */
const PATCH_SIZE = 64
/** Captured pixels shown on each side of the cursor. */
const HALF_CELLS = 9
const CELL_PX = 8
const CAPTION_PX = 26
const CURSOR_GAP_PX = 22

/** Unscaled pixels from the capture. The overlay's own background is a lossy preview. */
export type PixelPatch = { canvas: HTMLCanvasElement; x: number; y: number }

export function patchFromBytes(bytes: ArrayBuffer, centerX: number, centerY: number): PixelPatch | null {
  if (bytes.byteLength !== PATCH_SIZE * PATCH_SIZE * 4) return null
  const canvas = document.createElement("canvas")
  canvas.width = PATCH_SIZE
  canvas.height = PATCH_SIZE
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes), PATCH_SIZE, PATCH_SIZE), 0, 0)
  return { canvas, x: centerX - PATCH_SIZE / 2, y: centerY - PATCH_SIZE / 2 }
}

export function patchCovers(patch: PixelPatch | null, x: number, y: number): boolean {
  return (
    patch !== null &&
    x - HALF_CELLS >= patch.x &&
    y - HALF_CELLS >= patch.y &&
    x + HALF_CELLS <= patch.x + PATCH_SIZE &&
    y + HALF_CELLS <= patch.y + PATCH_SIZE
  )
}

/**
 * Magnifies the pixels around the cursor. The center lines run along the pixel edge where a
 * selection would start or end, and the caption shows the size of the capture.
 */
export function drawLoupe(
  ctx: CanvasRenderingContext2D,
  options: {
    preview: HTMLImageElement | HTMLCanvasElement
    patch: PixelPatch | null
    /** The image pixel under the cursor. */
    x: number
    y: number
    /** The cursor on the canvas, which differs from the image pixel while zoomed in. */
    cursor: Point
    zoom: number
    capture: Rect
    /** Canvas pixels per CSS pixel, so the loupe keeps its size on scaled displays. */
    uiScale: number
    accent: string
  },
) {
  const { preview, patch, x, y, cursor, zoom, capture, uiScale, accent } = options
  const { width, height } = ctx.canvas
  const cell = Math.max(1, Math.round(CELL_PX * uiScale))
  const size = cell * HALF_CELLS * 2
  const caption = Math.round(CAPTION_PX * uiScale)
  const gap = Math.round(CURSOR_GAP_PX * uiScale)
  const line = Math.max(1, Math.round(uiScale))

  // Below and right of the cursor, flipped where that would leave the monitor.
  const left = cursor.x + gap + size > width ? cursor.x - gap - size : cursor.x + gap
  const top =
    cursor.y + gap + size + caption > height ? cursor.y - gap - size - caption : cursor.y + gap
  const originX = x - HALF_CELLS
  const originY = y - HALF_CELLS

  const frame = new Path2D()
  frame.roundRect(left, top, size, size + caption, 10 * uiScale)

  ctx.save()
  ctx.save()
  ctx.clip(frame)
  ctx.fillStyle = "#000"
  ctx.fillRect(left, top, size, size + caption)

  ctx.save()
  ctx.beginPath()
  ctx.rect(left, top, size, size)
  ctx.clip()
  ctx.imageSmoothingEnabled = false
  for (const source of [
    { image: preview, x: 0, y: 0, width, height },
    ...(patch ? [{ image: patch.canvas, x: patch.x, y: patch.y, width: PATCH_SIZE, height: PATCH_SIZE }] : []),
  ]) {
    ctx.drawImage(
      source.image,
      left + (source.x - originX) * cell,
      top + (source.y - originY) * cell,
      source.width * cell,
      source.height * cell,
    )
  }
  ctx.restore()

  ctx.fillStyle = accent
  ctx.fillRect(left + size / 2 - line / 2, top, line, size)
  ctx.fillRect(left, top + size / 2 - line / 2, size, line)

  ctx.fillStyle = "#fff"
  ctx.font = `500 ${Math.round(13 * uiScale)}px "Geist Variable", system-ui, sans-serif`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  const zoomLabel = zoom > 1 ? ` · ${zoom.toFixed(1)}×` : ""
  ctx.fillText(`${capture.width} × ${capture.height}${zoomLabel}`, left + size / 2, top + size + caption / 2)
  ctx.restore()

  ctx.strokeStyle = accent
  ctx.lineWidth = line * 2
  ctx.stroke(frame)
  ctx.restore()
}
