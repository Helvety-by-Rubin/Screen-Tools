import {
  boundsOfPoints,
  drawAnimatedPath,
  drawAnimatedRibbon,
  intensityProfile,
  paletteGradientFill,
  type Point,
  pulseAt,
  sampleAccentColor,
} from "@/lib/chrome"
import type { AppSettings } from "@/lib/types"
import { smoothPoints } from "@/livedraw/outro"

/** The limits match the validation in `src-tauri/src/settings.rs`. */
export const CURSOR_SIZE_RANGE = { min: 100, max: 400, step: 25 }

export type PreviewButton = "left" | "middle" | "right"
export type PreviewEffect = {
  kind: PreviewButton | "scrollUp" | "scrollDown"
  center: Point
  startedAt: number
}
/** Oldest first. */
export type TailPoint = Point & { at: number }

// The drawing below matches `src-tauri/src/live_cursor`, which draws the real cursor.
const EFFECT_MS = 520
const SCROLL_INTERVAL_MS = 160
const SECOND_WAVE_DELAY = 0.22
const SIDE_SWEEP = Math.PI * 0.8
const TAIL_MS = 380
const TAIL_MAX_LENGTH = 480
const ARROW: readonly Point[] = [
  { x: 2, y: 2 },
  { x: 2, y: 22.6 },
  { x: 6.8, y: 18.3 },
  { x: 10.1, y: 25.8 },
  { x: 13.9, y: 24.1 },
  { x: 10.6, y: 16.8 },
  { x: 17, y: 16.4 },
]

function ringRadius(settings: AppSettings) {
  return 20 + (8 * (settings.liveCursorStyle === "system" ? 100 : settings.liveCursorSize)) / 100
}

function solidColor(settings: AppSettings) {
  return settings.liveCursorStyle === "solid" ? settings.liveCursorColorHex : undefined
}

export function isEffectOver(effect: PreviewEffect, now: number) {
  return now - effect.startedAt >= EFFECT_MS
}

/** Whether scrolling shows another arrow, or only continues the last one. */
export function isNewScroll(effects: readonly PreviewEffect[], next: PreviewEffect) {
  return !effects.some(
    ({ kind, startedAt }) =>
      kind === next.kind && next.startedAt - startedAt < SCROLL_INTERVAL_MS,
  )
}

/** Adds the cursor, if there is one, and drops the points the tail has left behind. */
export function moveTail(tail: readonly TailPoint[], head: Point | null, now: number): TailPoint[] {
  const next = tail.filter(({ at }) => now - at < TAIL_MS)
  if (!head) {
    return next
  }
  const last = next[next.length - 1]
  if (last && last.x === head.x && last.y === head.y) {
    next.pop()
  }
  return [...next, { ...head, at: now }]
}

export function drawLiveCursor(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  tip: Point,
  effects: readonly PreviewEffect[],
  held: PreviewButton | null,
  tail: readonly TailPoint[],
  now: number,
) {
  const radius = ringRadius(settings)
  const profile = intensityProfile(settings.screenshotBorderIntensity)
  const breath = 1 + 0.04 * pulseAt(profile, now)
  if (settings.liveCursorGlowEnabled) {
    drawGlow(ctx, settings, tip, radius * 1.5, now)
  }
  if (held) {
    const ring = radius * 0.7
    drawStyledPath(
      ctx,
      settings,
      (context) => buildButtonPath(context, tip, ring, held),
      tip,
      ring * 2,
      now,
      1,
    )
    drawWhiteLine(ctx, tip, radius * 0.45, held, 1)
  } else if (settings.liveCursorGlowEnabled) {
    // The full ring makes room for the waves, so the side of a click stays clear.
    const clicks = effects.filter(({ kind }) => kind !== "scrollUp" && kind !== "scrollDown")
    const progress =
      clicks.length > 0 ? (now - clicks[clicks.length - 1].startedAt) / EFFECT_MS : 1
    drawStyledPath(
      ctx,
      settings,
      (context) => buildButtonPath(context, tip, radius * breath, "middle"),
      tip,
      radius * breath * 2,
      now,
      Math.min(1, progress) ** 2,
    )
  }
  for (const effect of effects) {
    drawEffect(ctx, settings, effect, radius, now)
  }
  drawTail(ctx, settings, tail, radius * 0.22, now)
  drawArrow(ctx, settings, tip, now)
}

function drawEffect(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  { kind, center, startedAt }: PreviewEffect,
  radius: number,
  now: number,
) {
  const progress = (now - startedAt) / EFFECT_MS
  if (kind === "scrollUp" || kind === "scrollDown") {
    drawScrollArrows(ctx, settings, center, radius, kind === "scrollUp" ? -1 : 1, progress, now)
    return
  }
  drawWave(ctx, settings, center, radius, kind, progress, now)
  if (kind !== "middle") {
    const second = (progress - SECOND_WAVE_DELAY) / (1 - SECOND_WAVE_DELAY)
    drawWave(ctx, settings, center, radius * 0.7, kind, second, now)
  }
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  center: Point,
  radius: number,
  button: PreviewButton,
  progress: number,
  now: number,
) {
  if (progress < 0 || progress >= 1) {
    return
  }
  const current = radius * (0.4 + 1.3 * easeOut(progress))
  const opacity = 1 - progress * progress
  drawStyledPath(
    ctx,
    settings,
    (context) => buildButtonPath(context, center, current, button),
    center,
    current * 2,
    now,
    opacity,
  )
  if (button === "middle") {
    drawWhiteLine(ctx, center, current * 0.6, button, opacity * 0.6)
  }
}

/** Two arrow heads that move up (`direction` -1) or down (1). */
function drawScrollArrows(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  center: Point,
  radius: number,
  direction: number,
  progress: number,
  now: number,
) {
  if (progress < 0 || progress >= 1) {
    return
  }
  const halfWidth = radius * 0.4
  const base = direction * radius * 0.26
  // Scrolling down starts below the cursor, whose height follows from the ring radius.
  const start = Math.max(radius * 1.55, direction > 0 ? (radius - 20) * 3.25 + radius * 0.35 : 0)
  for (const index of [0, 1]) {
    const tip = center.y + direction * (start + radius * (0.6 * easeOut(progress) + 0.4 * index))
    drawStyledPath(
      ctx,
      settings,
      (context) => {
        context.beginPath()
        context.moveTo(center.x - halfWidth, tip - base)
        context.lineTo(center.x, tip)
        context.lineTo(center.x + halfWidth, tip - base)
      },
      { x: center.x, y: tip },
      halfWidth * 2,
      now,
      (1 - progress * progress) * (1 - 0.4 * index),
    )
  }
}

function drawTail(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  tail: readonly TailPoint[],
  width: number,
  now: number,
) {
  const points = limitLength(smoothPoints([...tail].reverse()), TAIL_MAX_LENGTH)
  if (points.length < 2) {
    return
  }
  const shown = points.slice(0, Math.floor(points.length * 0.7))
  drawAnimatedRibbon(
    ctx,
    (context, layerWidth) => buildRibbon(context, points, layerWidth),
    (context) => {
      context.beginPath()
      for (const point of shown) {
        context.lineTo(point.x, point.y)
      }
    },
    boundsOfPoints(points),
    now,
    settings.screenshotBorderIntensity,
    width,
    solidColor(settings),
  )
}

/** The outline of a line that starts round and `width` wide and ends in a point. */
function buildRibbon(ctx: CanvasRenderingContext2D, points: readonly Point[], width: number) {
  const last = points.length - 1
  const side = (index: number, sign: number) => {
    const before = points[Math.max(0, index - 1)]
    const after = points[Math.min(last, index + 1)]
    const length = Math.hypot(after.x - before.x, after.y - before.y) || 1
    const half = ((sign * width) / 2) * (1 - index / last)
    ctx.lineTo(
      points[index].x - ((after.y - before.y) / length) * half,
      points[index].y + ((after.x - before.x) / length) * half,
    )
  }
  ctx.beginPath()
  points.forEach((_, index) => side(index, 1))
  for (let index = last - 1; index >= 0; index -= 1) {
    side(index, -1)
  }
  const angle = Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x)
  ctx.arc(points[0].x, points[0].y, width / 2, angle - Math.PI / 2, angle + Math.PI / 2, true)
  ctx.closePath()
}

function limitLength(points: readonly Point[], maxLength: number): Point[] {
  let length = 0
  const end = points.findIndex((point, index) => {
    if (index > 0) {
      length += Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y)
    }
    return length > maxLength
  })
  return end === -1 ? [...points] : points.slice(0, end)
}

/** The left or right side of a circle, or all of it for the wheel button. */
function buildButtonPath(
  ctx: CanvasRenderingContext2D,
  center: Point,
  radius: number,
  button: PreviewButton,
) {
  const middle = button === "left" ? Math.PI : 0
  const half = button === "middle" ? Math.PI : SIDE_SWEEP / 2
  ctx.beginPath()
  ctx.arc(center.x, center.y, radius, middle - half, middle + half)
}

/** Starts fast and settles. */
function easeOut(progress: number) {
  return Math.sin((progress * Math.PI) / 2)
}

/** `center` and `extent` place the colors. */
function drawStyledPath(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  buildPath: (ctx: CanvasRenderingContext2D) => void,
  center: Point,
  extent: number,
  now: number,
  opacity: number,
) {
  drawAnimatedPath(
    ctx,
    buildPath,
    { x: center.x - extent / 2, y: center.y - extent / 2, width: extent, height: extent },
    now,
    settings.screenshotBorderIntensity,
    undefined,
    1,
    { color: solidColor(settings), opacity },
  )
}

function drawWhiteLine(
  ctx: CanvasRenderingContext2D,
  center: Point,
  radius: number,
  button: PreviewButton,
  opacity: number,
) {
  buildButtonPath(ctx, center, radius, button)
  ctx.lineCap = "round"
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 * opacity})`
  ctx.lineWidth = 1.5
  ctx.stroke()
}

function drawGlow(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  center: Point,
  radius: number,
  now: number,
) {
  const intensity = settings.screenshotBorderIntensity
  const { glowAlpha } = intensityProfile(intensity)
  const solid = solidColor(settings)
  const color = (alpha: number, phase: number) =>
    solid
      ? `${solid}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`
      : sampleAccentColor(now, intensity, alpha, phase)
  const radial = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius)
  radial.addColorStop(0, color(glowAlpha, 0))
  radial.addColorStop(0.55, color(glowAlpha * 0.45, 0.16))
  radial.addColorStop(1, color(0, 0.16))
  ctx.fillStyle = radial
  ctx.beginPath()
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
  ctx.fill()
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  settings: AppSettings,
  tip: Point,
  now: number,
) {
  const system = settings.liveCursorStyle === "system"
  const scale = system ? 0.8 : settings.liveCursorSize / 100
  ctx.save()
  ctx.translate(tip.x, tip.y)
  ctx.scale(scale, scale)
  ctx.translate(-ARROW[0].x, -ARROW[0].y)
  ctx.lineJoin = "round"
  ctx.beginPath()
  for (const point of ARROW) {
    ctx.lineTo(point.x, point.y)
  }
  ctx.closePath()
  if (system) {
    ctx.strokeStyle = "#000000"
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = "#ffffff"
  } else {
    ctx.strokeStyle = "rgba(0, 0, 0, 0.35)"
    ctx.lineWidth = 3.8
    ctx.stroke()
    ctx.strokeStyle = "#ffffff"
    ctx.lineWidth = 2.4
    ctx.stroke()
    const reach = 15 * Math.SQRT1_2
    ctx.fillStyle =
      solidColor(settings) ??
      paletteGradientFill(
        ctx,
        { x: 14 - reach, y: 14 - reach },
        { x: 14 + reach, y: 14 + reach },
        now,
        settings.screenshotBorderIntensity,
      )
  }
  ctx.fill()
  ctx.restore()
}
