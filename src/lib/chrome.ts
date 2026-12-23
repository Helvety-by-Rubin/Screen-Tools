import type { Rect, ScreenshotBorderIntensity } from "@/lib/types"

export type Point = { x: number; y: number }

export type IntensityProfile = {
  stroke: number
  chase: number
  glow: number
  colorSpeed: number
  angleSpeed: number
  pulseSpeed: number
  dashSpeed: number
  glowAlpha: number
  bloomAlpha: number
  chaseAlpha: number
}

type Rgb = readonly [number, number, number]

// Curated cyclic aurora palette: fuchsia -> warm gold -> cyan -> electric blue -> violet -> fuchsia
const PALETTE: readonly Rgb[] = [
  [255, 56, 146],
  [255, 198, 72],
  [56, 214, 232],
  [76, 132, 255],
  [184, 84, 255],
]

const GRADIENT_STOP_OFFSETS = [0, 0.105, 0.21, 0.315, 0.42] as const

const PROFILES: Record<ScreenshotBorderIntensity, IntensityProfile> = {
  subtle: {
    stroke: 1.85,
    chase: 1.0,
    glow: 4.8,
    colorSpeed: 1 / 16,
    angleSpeed: 0.45,
    pulseSpeed: 1.9,
    dashSpeed: 38,
    glowAlpha: 0.22,
    bloomAlpha: 0.34,
    chaseAlpha: 0.62,
  },
  balanced: {
    stroke: 2.5,
    chase: 1.35,
    glow: 7.4,
    colorSpeed: 1 / 12,
    angleSpeed: 0.62,
    pulseSpeed: 2.4,
    dashSpeed: 54,
    glowAlpha: 0.28,
    bloomAlpha: 0.42,
    chaseAlpha: 0.78,
  },
  bold: {
    stroke: 3.3,
    chase: 1.85,
    glow: 10.6,
    colorSpeed: 1 / 9,
    angleSpeed: 0.8,
    pulseSpeed: 2.9,
    dashSpeed: 72,
    glowAlpha: 0.36,
    bloomAlpha: 0.52,
    chaseAlpha: 0.9,
  },
}

export function intensityProfile(intensity: ScreenshotBorderIntensity): IntensityProfile {
  return PROFILES[intensity]
}

export function sampleAccentColor(
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  alpha = 1,
  phaseOffset = 0,
  saturation = 1,
): string {
  const profile = intensityProfile(intensity)
  const phase = (elapsedMs / 1000) * profile.colorSpeed + phaseOffset
  const [r, g, b] = samplePaletteRgb(phase, saturation)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** The palette as a static bottom-to-top CSS gradient. */
export function paletteGradient(saturation = 1): string {
  const stops = PALETTE.map((color) => `rgb(${desaturate(color, saturation).join(", ")})`)
  return `linear-gradient(to top, ${stops.join(", ")})`
}

export function drawAnimatedPath(
  ctx: CanvasRenderingContext2D,
  buildPath: (ctx: CanvasRenderingContext2D) => void,
  bounds: Rect,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  strokeWidth?: number,
  saturation = 1,
  { color, opacity = 1 }: { color?: string; opacity?: number } = {},
) {
  const profile = intensityProfile(intensity)
  const baseWidth = Math.max(1, strokeWidth !== undefined ? strokeWidth * 0.85 : profile.stroke)

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.strokeStyle = color ?? createAnimatedGradient(ctx, bounds, elapsedMs, profile, saturation)
  for (const { width, alpha } of strokeLayers(profile, baseWidth, elapsedMs)) {
    buildPath(ctx)
    ctx.globalAlpha = opacity * alpha
    ctx.lineWidth = width
    ctx.stroke()
  }
  buildPath(ctx)
  strokeChase(ctx, profile, baseWidth, elapsedMs, opacity)
  ctx.restore()
}

/** The halo, the bloom, and the line itself. */
function strokeLayers(profile: IntensityProfile, baseWidth: number, elapsedMs: number) {
  const pulse = pulseAt(profile, elapsedMs)
  const widthScale = Math.max(1, baseWidth / 3)
  return [
    {
      width: baseWidth + profile.glow * (1.28 + 0.36 * pulse) * Math.min(widthScale, 1.9),
      alpha: profile.glowAlpha * (0.55 + 0.45 * pulse),
    },
    {
      width: baseWidth + profile.glow * (0.58 + 0.2 * pulse) * Math.min(widthScale, 1.6),
      alpha: profile.bloomAlpha * (0.7 + 0.3 * pulse),
    },
    { width: baseWidth * (0.96 + 0.08 * pulse), alpha: 1 },
  ]
}

/** Strokes the current path with the white dashes that run along it. */
function strokeChase(
  ctx: CanvasRenderingContext2D,
  profile: IntensityProfile,
  baseWidth: number,
  elapsedMs: number,
  opacity: number,
) {
  const widthScale = Math.max(1, baseWidth / 3)
  ctx.setLineDash([Math.max(10, baseWidth * 3), Math.max(16, baseWidth * 5)])
  ctx.lineDashOffset = -((elapsedMs / 1000) * profile.dashSpeed)
  ctx.globalAlpha = opacity * profile.chaseAlpha * (0.72 + 0.28 * pulseAt(profile, elapsedMs))
  ctx.lineWidth = Math.max(1, Math.min(profile.chase * Math.sqrt(widthScale), baseWidth * 0.36))
  ctx.strokeStyle = "#ffffff"
  ctx.stroke()
}

/** Swings between 0 and 1. */
export function pulseAt(profile: IntensityProfile, elapsedMs: number) {
  return 0.5 + 0.5 * Math.sin((elapsedMs / 1000) * profile.pulseSpeed)
}

/** The layers of `drawAnimatedPath` as filled shapes, for lines that get thinner. */
export function drawAnimatedRibbon(
  ctx: CanvasRenderingContext2D,
  buildOutline: (ctx: CanvasRenderingContext2D, width: number) => void,
  buildLine: (ctx: CanvasRenderingContext2D) => void,
  bounds: Rect,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  baseWidth: number,
  color?: string,
) {
  const profile = intensityProfile(intensity)
  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.fillStyle = color ?? createAnimatedGradient(ctx, bounds, elapsedMs, profile, 1)
  for (const { width, alpha } of strokeLayers(profile, baseWidth, elapsedMs)) {
    buildOutline(ctx, width)
    ctx.globalAlpha = alpha
    ctx.fill()
  }
  buildLine(ctx)
  strokeChase(ctx, profile, baseWidth, elapsedMs, 1)
  ctx.restore()
}

export function drawAnimatedFilledPath(
  ctx: CanvasRenderingContext2D,
  buildPath: (ctx: CanvasRenderingContext2D) => void,
  bounds: Rect,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  strokeWidth?: number,
  saturation = 1,
) {
  const profile = intensityProfile(intensity)
  const seconds = elapsedMs / 1000
  const pulse = 0.5 + 0.5 * Math.sin(seconds * profile.pulseSpeed)
  const baseWidth = Math.max(1, strokeWidth !== undefined ? strokeWidth * 0.85 : profile.stroke)
  const widthScale = Math.max(1, baseWidth / 3)
  const outerHaloWidth = profile.glow * (1.28 + 0.36 * pulse) * Math.min(widthScale, 1.8)
  const innerBloomWidth = profile.glow * (0.58 + 0.2 * pulse) * Math.min(widthScale, 1.5)
  const chaseWidth = Math.max(1, Math.min(profile.chase * Math.sqrt(widthScale), baseWidth * 0.36))
  const dashLength = Math.max(10, baseWidth * 3)
  const gapLength = Math.max(16, baseWidth * 5)
  const dashOffset = -(seconds * profile.dashSpeed)
  const gradientFill = createAnimatedGradient(ctx, bounds, elapsedMs, profile, saturation)

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  buildPath(ctx)
  ctx.globalAlpha = profile.glowAlpha * (0.55 + 0.45 * pulse)
  ctx.lineWidth = outerHaloWidth
  ctx.strokeStyle = gradientFill
  ctx.stroke()

  buildPath(ctx)
  ctx.globalAlpha = profile.bloomAlpha * (0.7 + 0.3 * pulse)
  ctx.lineWidth = innerBloomWidth
  ctx.strokeStyle = gradientFill
  ctx.stroke()

  buildPath(ctx)
  ctx.globalAlpha = 1
  ctx.fillStyle = gradientFill
  ctx.fill()

  buildPath(ctx)
  ctx.setLineDash([dashLength, gapLength])
  ctx.lineDashOffset = dashOffset
  ctx.globalAlpha = profile.chaseAlpha * (0.72 + 0.28 * pulse)
  ctx.lineWidth = chaseWidth
  ctx.strokeStyle = "#ffffff"
  ctx.stroke()

  ctx.restore()
}

export function drawSnapRect(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  radius = 0,
  strokeWidth?: number,
  saturation = 1,
) {
  drawAnimatedPath(
    ctx,
    (context) => roundRect(context, rect, radius),
    rect,
    elapsedMs,
    intensity,
    strokeWidth,
    saturation,
  )
}

export function drawSparklePulse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  saturation = 1,
) {
  const profile = intensityProfile(intensity)
  const seconds = elapsedMs / 1000
  const pulse = 0.5 + 0.5 * Math.sin(seconds * profile.pulseSpeed * 1.4)
  const outerRadius = 16 + pulse * 14
  const innerRadius = 6 + (1 - pulse) * 6

  ctx.save()

  const radial = ctx.createRadialGradient(x, y, 0, x, y, outerRadius * 1.5)
  radial.addColorStop(0, sampleAccentColor(elapsedMs, intensity, 0.55, 0, saturation))
  radial.addColorStop(0.55, sampleAccentColor(elapsedMs, intensity, 0.2, 0.16, saturation))
  radial.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = radial
  ctx.beginPath()
  ctx.arc(x, y, outerRadius * 1.5, 0, Math.PI * 2)
  ctx.fill()

  ctx.beginPath()
  ctx.arc(x, y, outerRadius, 0, Math.PI * 2)
  ctx.strokeStyle = sampleAccentColor(elapsedMs, intensity, 0.75, 0, saturation)
  ctx.lineWidth = 2.2
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(x, y, innerRadius, 0, Math.PI * 2)
  ctx.strokeStyle = "rgba(255, 255, 255, 0.85)"
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.restore()
}

export function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity = "balanced",
) {
  const profile = intensityProfile(intensity)
  const pulse = 0.5 + 0.5 * Math.sin((elapsedMs / 1000) * profile.pulseSpeed)
  ctx.save()
  ctx.globalAlpha = 0.28 + pulse * 0.2
  ctx.setLineDash([6, 8])
  ctx.strokeStyle = sampleAccentColor(elapsedMs, intensity, 1)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x, 0)
  ctx.lineTo(x, height)
  ctx.moveTo(0, y)
  ctx.lineTo(width, y)
  ctx.stroke()
  ctx.restore()
}

export function dimOutside(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  hole: Rect | null,
) {
  ctx.fillStyle = "rgba(0,0,0,0.7)"
  if (!hole) {
    ctx.fillRect(0, 0, width, height)
    return
  }
  ctx.fillRect(0, 0, width, Math.max(0, hole.y))
  ctx.fillRect(0, hole.y, Math.max(0, hole.x), hole.height)
  ctx.fillRect(hole.x + hole.width, hole.y, Math.max(0, width - hole.x - hole.width), hole.height)
  ctx.fillRect(0, hole.y + hole.height, width, Math.max(0, height - hole.y - hole.height))
}

export function boundsOfPoints(points: readonly Point[]): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of points) {
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  }
}

export function hitSnap(targets: Rect[], x: number, y: number): Rect | null {
  return targets.find((target) =>
    x >= target.x && y >= target.y && x < target.x + target.width && y < target.y + target.height,
  ) ?? null
}

/** Mixes a color toward its own luminance, so grays keep the palette's light and dark. */
function desaturate([r, g, b]: Rgb, saturation: number): Rgb {
  const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const mix = (channel: number) => Math.round(gray + (channel - gray) * saturation)
  return [mix(r), mix(g), mix(b)]
}

function samplePaletteRgb(phase: number, saturation: number): Rgb {
  const wrapped = ((phase % 1) + 1) % 1
  const scaled = wrapped * PALETTE.length
  const i0 = Math.floor(scaled) % PALETTE.length
  const i1 = (i0 + 1) % PALETTE.length
  const t = scaled - Math.floor(scaled)
  const smooth = t * t * (3 - 2 * t)
  const c0 = PALETTE[i0]
  const c1 = PALETTE[i1]
  return desaturate(
    [
      c0[0] + (c1[0] - c0[0]) * smooth,
      c0[1] + (c1[1] - c0[1]) * smooth,
      c0[2] + (c1[2] - c0[2]) * smooth,
    ],
    saturation,
  )
}

function createAnimatedGradient(
  ctx: CanvasRenderingContext2D,
  bounds: Rect,
  elapsedMs: number,
  profile: IntensityProfile,
  saturation: number,
): CanvasGradient {
  const seconds = elapsedMs / 1000
  const basePhase = seconds * profile.colorSpeed
  const angle = seconds * profile.angleSpeed
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  const span = Math.max(Math.hypot(bounds.width, bounds.height) * 0.55, 90)
  const dx = Math.cos(angle) * span
  const dy = Math.sin(angle) * span
  return gradientBetween(ctx, { x: cx - dx, y: cy - dy }, { x: cx + dx, y: cy + dy }, basePhase, saturation)
}

/** The shifting palette between two points, for filled shapes. */
export function paletteGradientFill(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
): CanvasGradient {
  const phase = (elapsedMs / 1000) * intensityProfile(intensity).colorSpeed
  return gradientBetween(ctx, from, to, phase, 1)
}

function gradientBetween(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  basePhase: number,
  saturation: number,
): CanvasGradient {
  const gradientFill = ctx.createLinearGradient(from.x, from.y, to.x, to.y)
  GRADIENT_STOP_OFFSETS.forEach((offset, index) => {
    const [r, g, b] = samplePaletteRgb(basePhase + offset, saturation)
    gradientFill.addColorStop(
      index / (GRADIENT_STOP_OFFSETS.length - 1),
      `rgb(${r}, ${g}, ${b})`,
    )
  })
  return gradientFill
}

function roundRect(ctx: CanvasRenderingContext2D, rect: Rect, radius: number) {
  const r = Math.min(radius, rect.width / 2, rect.height / 2)
  ctx.beginPath()
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, r)
}
