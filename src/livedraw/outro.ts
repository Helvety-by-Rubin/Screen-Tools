import { type Point, sampleAccentColor } from "@/lib/chrome"
import type { ScreenshotBorderIntensity } from "@/lib/types"

/** How long one stroke takes to unwind. */
const UNWIND_MS = 380
/** Delay between the first and the last stroke, however many there are. */
const STAGGER_MS = 80
/** How long the glow and the last sparks take to die down. */
const AFTERGLOW_MS = 200
export const OUTRO_MS = UNWIND_MS + STAGGER_MS + AFTERGLOW_MS

const SAMPLE_SPACING = 4
const SPARK_SPACING = 16
const MAX_SPARKS_PER_STEP = 4
const MAX_SPARKS = 500

/** A path as a polyline with the distance from the start to each point. */
export type Outline = { points: Point[]; distances: number[]; length: number }

type Spark = {
  x: number
  y: number
  vx: number
  vy: number
  bornAt: number
  life: number
  size: number
  color: string
}

export function outlineOf(points: readonly Point[]): Outline {
  const distances: number[] = []
  let length = 0
  points.forEach((point, index) => {
    if (index > 0) {
      length += Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y)
    }
    distances.push(length)
  })
  return { points: [...points], distances, length }
}

/** Follows the same curve as the smoothed freehand path. */
export function smoothPoints(points: readonly Point[]): Point[] {
  if (points.length < 3) {
    return [...points]
  }
  const result: Point[] = [points[0]]
  let from = points[0]
  for (let i = 1; i < points.length - 1; i += 1) {
    const control = points[i]
    const to = { x: (control.x + points[i + 1].x) / 2, y: (control.y + points[i + 1].y) / 2 }
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / SAMPLE_SPACING))
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps
      const u = 1 - t
      result.push({
        x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
        y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
      })
    }
    from = to
  }
  result.push(points[points.length - 1])
  return result
}

export function ellipsePoints(cx: number, cy: number, rx: number, ry: number): Point[] {
  const steps = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / SAMPLE_SPACING))
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = (index / steps) * Math.PI * 2
    return { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry }
  })
}

export function pointAt(outline: Outline, distance: number): Point {
  const { points, distances } = outline
  const next = distances.findIndex((value) => value >= distance)
  if (next === -1) {
    return points[points.length - 1]
  }
  if (next === 0) {
    return points[0]
  }
  const start = distances[next - 1]
  const t = (distance - start) / (distances[next] - start || 1)
  const a = points[next - 1]
  const b = points[next]
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/** Builds the part of the outline up to `distance`. */
export function traceUntil(ctx: CanvasRenderingContext2D, outline: Outline, distance: number) {
  ctx.beginPath()
  ctx.moveTo(outline.points[0].x, outline.points[0].y)
  for (let i = 1; i < outline.points.length && outline.distances[i] < distance; i += 1) {
    ctx.lineTo(outline.points[i].x, outline.points[i].y)
  }
  const head = pointAt(outline, distance)
  ctx.lineTo(head.x, head.y)
}

/** When a stroke unwinds. The newest stroke goes first, like rewinding the drawing. */
export function unwindDelay(index: number, count: number): number {
  return count > 1 ? ((count - 1 - index) / (count - 1)) * STAGGER_MS : 0
}

/** The share of the stroke that is still there, from 1 to 0. */
export function remainingShare(elapsed: number): number {
  const t = Math.min(1, Math.max(0, elapsed / UNWIND_MS))
  const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  return 1 - eased
}

/** Brightness of the comet head: flares up, then dies down after the stroke is gone. */
export function headStrength(elapsed: number): number {
  if (elapsed <= 0) {
    return 0
  }
  if (elapsed <= UNWIND_MS) {
    return Math.min(1, elapsed / (UNWIND_MS * 0.25))
  }
  return Math.max(0, 1 - (elapsed - UNWIND_MS) / AFTERGLOW_MS)
}

export function drawCometHead(
  ctx: CanvasRenderingContext2D,
  at: Point,
  strength: number,
  thickness: number,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  saturation: number,
) {
  if (strength <= 0) {
    return
  }
  const radius = (16 + thickness * 2.4) * strength
  const glow = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius)
  glow.addColorStop(0, "rgba(255, 255, 255, 1)")
  glow.addColorStop(0.18, "rgba(255, 255, 255, 0.9)")
  glow.addColorStop(0.42, sampleAccentColor(elapsedMs, intensity, 0.5, 0.2, saturation))
  glow.addColorStop(1, sampleAccentColor(elapsedMs, intensity, 0, 0.2, saturation))
  ctx.save()
  ctx.globalAlpha = strength
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export class Sparks {
  private sparks: Spark[] = []

  /** Throws sparks along the way the head moved since the last frame. */
  emit(
    from: Point,
    to: Point,
    now: number,
    thickness: number,
    elapsedMs: number,
    intensity: ScreenshotBorderIntensity,
    saturation: number,
  ) {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const distance = Math.hypot(dx, dy)
    if (distance === 0) {
      return
    }
    const count = Math.min(
      MAX_SPARKS_PER_STEP,
      Math.ceil(distance / SPARK_SPACING),
      MAX_SPARKS - this.sparks.length,
    )
    for (let i = 0; i < count; i += 1) {
      const along = Math.random()
      const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 2.4
      const speed = 0.05 + Math.random() * 0.22
      this.sparks.push({
        x: from.x + dx * along,
        y: from.y + dy * along,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        bornAt: now,
        life: AFTERGLOW_MS * (0.5 + Math.random() * 0.5),
        size: 1 + Math.random() * Math.min(2.5, 0.8 + thickness * 0.15),
        color:
          Math.random() < 0.3
            ? "#ffffff"
            : sampleAccentColor(elapsedMs, intensity, 1, Math.random() * 0.42, saturation),
      })
    }
  }

  draw(ctx: CanvasRenderingContext2D, now: number) {
    this.sparks = this.sparks.filter((spark) => now - spark.bornAt < spark.life)
    ctx.save()
    ctx.lineCap = "round"
    for (const spark of this.sparks) {
      const age = now - spark.bornAt
      const fade = 1 - age / spark.life
      const x = spark.x + spark.vx * age
      const y = spark.y + spark.vy * age
      ctx.globalAlpha = fade
      ctx.strokeStyle = spark.color
      ctx.lineWidth = spark.size * (0.4 + 0.6 * fade)
      ctx.beginPath()
      ctx.moveTo(x - spark.vx * 28 * fade, y - spark.vy * 28 * fade)
      ctx.lineTo(x, y)
      ctx.stroke()
    }
    ctx.restore()
  }
}
