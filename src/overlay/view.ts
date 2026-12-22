import type { Point } from "@/lib/chrome"
import type { Rect } from "@/lib/types"

const MAX_ZOOM = 8
/** Zoom per wheel pixel; one mouse notch (100) is about 22%. */
const WHEEL_ZOOM_RATE = 0.002
const WHEEL_LINE_PX = 40

/** The part of the frozen monitor on screen: its top-left image pixel and its magnification. */
export type View = { zoom: number; x: number; y: number }

export const FULL_VIEW: View = { zoom: 1, x: 0, y: 0 }

export function toImage(view: View, point: Point): Point {
  return { x: view.x + point.x / view.zoom, y: view.y + point.y / view.zoom }
}

export function toScreen(view: View, rect: Rect): Rect {
  return {
    x: (rect.x - view.x) * view.zoom,
    y: (rect.y - view.y) * view.zoom,
    width: rect.width * view.zoom,
    height: rect.height * view.zoom,
  }
}

/** Zooms around the cursor, which keeps its image pixel unless the monitor edge is in the way. */
export function zoomByWheel(
  view: View,
  event: WheelEvent,
  cursor: Point,
  width: number,
  height: number,
): View {
  // Shift turns vertical scrolling into horizontal scrolling on some platforms.
  const delta = event.deltaY || event.deltaX
  const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? delta : delta * WHEEL_LINE_PX
  const zoom = clamp(view.zoom * Math.exp(-pixels * WHEEL_ZOOM_RATE), 1, MAX_ZOOM)
  const anchor = toImage(view, cursor)
  return {
    zoom,
    x: clamp(anchor.x - cursor.x / zoom, 0, width - width / zoom),
    y: clamp(anchor.y - cursor.y / zoom, 0, height - height / zoom),
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
