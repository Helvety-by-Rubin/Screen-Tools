import type { Rect, ScreenshotBorderIntensity } from "@/lib/types"

export type IntensityProfile = {
  stroke: number
  chase: number
  glow: number
  hueSpeed: number
  dashSpeed: number
}

const PROFILES: Record<ScreenshotBorderIntensity, IntensityProfile> = {
  subtle: { stroke: 2, chase: 1.5, glow: 4, hueSpeed: 14, dashSpeed: 48 },
  balanced: { stroke: 3, chase: 2.5, glow: 6, hueSpeed: 18, dashSpeed: 70 },
  bold: { stroke: 4, chase: 3, glow: 8, hueSpeed: 22, dashSpeed: 92 },
}

const PALETTE = [336, 344, 352, 2, 12]

export function intensityProfile(intensity: ScreenshotBorderIntensity): IntensityProfile {
  return PROFILES[intensity]
}

export function drawSnapRect(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  elapsedMs: number,
  intensity: ScreenshotBorderIntensity,
  radius = 0,
) {
  const profile = intensityProfile(intensity)
  const hueShift = (elapsedMs / 1000) * profile.hueSpeed
  const dashOffset = -((elapsedMs / 1000) * profile.dashSpeed)
  const pulse = 0.85 + Math.sin(elapsedMs / 420) * 0.15
  roundRect(ctx, rect, radius)
  ctx.save()
  ctx.globalAlpha = 0.35 * pulse
  ctx.lineWidth = profile.glow
  ctx.strokeStyle = gradient(ctx, rect, hueShift, 0.45)
  ctx.stroke()
  ctx.restore()

  roundRect(ctx, rect, radius)
  ctx.lineWidth = profile.stroke
  ctx.strokeStyle = gradient(ctx, rect, hueShift, 1)
  ctx.stroke()

  roundRect(ctx, rect, radius)
  ctx.setLineDash([10, 14])
  ctx.lineDashOffset = dashOffset
  ctx.lineWidth = profile.chase
  ctx.strokeStyle = "rgba(255,255,255,0.85)"
  ctx.stroke()
  ctx.setLineDash([])
}

export function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  elapsedMs: number,
) {
  const alpha = 0.35 + Math.sin(elapsedMs / 280) * 0.15
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.setLineDash([6, 8])
  ctx.strokeStyle = "hsl(330 80% 65%)"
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

function gradient(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  hueShift: number,
  alpha: number,
) {
  const gradientFill = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height)
  PALETTE.forEach((hue, index) => {
    gradientFill.addColorStop(
      index / (PALETTE.length - 1),
      `hsla(${(hue + hueShift) % 360} 90% 62% / ${alpha})`,
    )
  })
  return gradientFill
}

function roundRect(ctx: CanvasRenderingContext2D, rect: Rect, radius: number) {
  const r = Math.min(radius, rect.width / 2, rect.height / 2)
  ctx.beginPath()
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, r)
}

export function hitSnap(targets: Rect[], x: number, y: number): Rect | null {
  return targets.find((target) =>
    x >= target.x && y >= target.y && x < target.x + target.width && y < target.y + target.height,
  ) ?? null
}
