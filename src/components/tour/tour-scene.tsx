import { useEffect, useRef } from "react"

import { dimOutside, drawAnimatedPath, drawSnapRect, type Point } from "@/lib/chrome"
import type { Rect, ScreenshotBorderIntensity } from "@/lib/types"

type SceneKind = "screenshot" | "screenVideo" | "liveDraw"

/** The scenes are drawn at this size and scaled to fit. */
const WIDTH = 480
const HEIGHT = 144
const LOOP_MS = 5200
/** Where the loop stands still for people who prefer reduced motion. */
const STILL_MS = 3300

const WINDOWS: readonly Rect[] = [
  { x: 40, y: 20, width: 176, height: 104 },
  { x: 250, y: 32, width: 190, height: 88 },
]
const SELECTION: Rect = { x: 232, y: 18, width: 224, height: 112 }

const SCRIBBLE: readonly Point[] = Array.from({ length: 40 }, (_, index) => ({
  x: 56 + index * 3,
  y: 78 + Math.sin(index / 3.1) * 22,
}))
const BOX: Rect = { x: 206, y: 36, width: 104, height: 72 }
const ARROW = { from: { x: 432, y: 108 }, to: { x: 342, y: 48 } }

/** A short looping picture of what a tool does, in the app's own animated colors. */
export function TourScene({
  kind,
  intensity,
  label,
}: {
  kind: SceneKind
  intensity: ScreenshotBorderIntensity
  label: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const startedAt = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext("2d")
      if (canvas && ctx) {
        const ratio = window.devicePixelRatio
        const width = Math.round(canvas.clientWidth * ratio)
        const height = Math.round(canvas.clientHeight * ratio)
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width
          canvas.height = height
        }
        const scale = Math.max(width / WIDTH, height / HEIGHT)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, width, height)
        ctx.setTransform(
          scale,
          0,
          0,
          scale,
          (width - WIDTH * scale) / 2,
          (height - HEIGHT * scale) / 2,
        )
        const elapsed = still ? STILL_MS : now - startedAt
        paintDesktop(ctx)
        const paint = PAINTERS[kind]
        paint(ctx, elapsed % LOOP_MS, elapsed, intensity)
      }
      if (!still) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [kind, intensity])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      className="h-36 w-full rounded-lg bg-background ring-1 ring-border"
    />
  )
}

const PAINTERS = {
  screenshot: paintScreenshot,
  screenVideo: paintScreenVideo,
  liveDraw: paintLiveDraw,
}

/** Eased progress from 0 to 1 between two moments of the loop. */
function progress(time: number, from: number, to: number) {
  const t = Math.min(1, Math.max(0, (time - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

function mix(from: Point, to: Point, t: number): Point {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
}

function paintDesktop(ctx: CanvasRenderingContext2D) {
  for (const { x, y, width, height } of WINDOWS) {
    ctx.fillStyle = "#2b2b30"
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, 6)
    ctx.fill()
    ctx.fillStyle = "#4a4a52"
    for (let dot = 0; dot < 3; dot += 1) {
      ctx.beginPath()
      ctx.arc(x + 10 + dot * 8, y + 9, 2.2, 0, Math.PI * 2)
      ctx.fill()
    }
    for (let line = 0; line < 4; line += 1) {
      ctx.beginPath()
      ctx.roundRect(x + 12, y + 26 + line * 15, (width - 24) * [0.9, 0.7, 0.82, 0.5][line], 5, 2.5)
      ctx.fill()
    }
  }
}

function paintScreenshot(
  ctx: CanvasRenderingContext2D,
  time: number,
  elapsed: number,
  intensity: ScreenshotBorderIntensity,
) {
  const start = { x: SELECTION.x, y: SELECTION.y }
  const end = { x: SELECTION.x + SELECTION.width, y: SELECTION.y + SELECTION.height }
  const dragged = progress(time, 1100, 2700)
  const pointer = time < 1100 ? mix({ x: 120, y: 110 }, start, progress(time, 300, 1000)) : mix(start, end, dragged)
  const rect = { ...start, width: pointer.x - start.x, height: pointer.y - start.y }
  const selecting = dragged > 0.01

  ctx.save()
  ctx.globalAlpha = progress(time, 0, 300) * (1 - progress(time, 4700, LOOP_MS))
  dimOutside(ctx, WIDTH, HEIGHT, selecting ? rect : null)
  ctx.restore()

  if (selecting && time < 4700) drawSnapRect(ctx, rect, elapsed, intensity)
  // The click that saves the capture.
  const flash = progress(time, 4000, 4100) * (1 - progress(time, 4100, 4500))
  if (flash > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${flash * 0.35})`
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  }
  paintPointer(ctx, pointer)
}

function paintScreenVideo(
  ctx: CanvasRenderingContext2D,
  time: number,
  elapsed: number,
  intensity: ScreenshotBorderIntensity,
) {
  const { x, y, width, height } = SELECTION
  const dragged = progress(time, 300, 1300)
  const rect = { x, y, width: width * dragged, height: height * dragged }
  const pointer = { x: x + rect.width, y: y + rect.height }
  const recording = time > 3000

  if (recording) {
    ctx.strokeStyle = "#ef4444"
    ctx.lineWidth = 2
    ctx.strokeRect(x, y, width, height)
    paintPointer(ctx, mix(pointer, { x: 330, y: 70 }, progress(time, 3200, 4600)))
    ctx.globalAlpha = Math.floor(time / 500) % 2 === 0 ? 1 : 0.35
    ctx.fillStyle = "#ef4444"
    ctx.beginPath()
    ctx.arc(x + width - 14, y + 14, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
    return
  }
  dimOutside(ctx, WIDTH, HEIGHT, dragged > 0.01 ? rect : null)
  if (dragged > 0.01) drawSnapRect(ctx, rect, elapsed, intensity)
  if (time > 1500) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.75)"
    ctx.beginPath()
    ctx.arc(x + width / 2, y + height / 2, 24, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = "#ffffff"
    ctx.font = "500 26px 'Geist Variable', sans-serif"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(String(3 - Math.floor((time - 1500) / 501)), x + width / 2, y + height / 2 + 1)
  }
  paintPointer(ctx, pointer)
}

function paintLiveDraw(
  ctx: CanvasRenderingContext2D,
  time: number,
  elapsed: number,
  intensity: ScreenshotBorderIntensity,
) {
  // Esc pulls every stroke back to where it began, like the real thing.
  const kept = 1 - progress(time, 4400, 4900)
  const scribble = progress(time, 200, 1300) * kept
  const box = progress(time, 1600, 2200) * kept
  const arrow = progress(time, 2500, 3100) * kept

  const points = SCRIBBLE.slice(0, Math.ceil(scribble * SCRIBBLE.length))
  if (points.length > 1) {
    stroke(ctx, SCRIBBLE, elapsed, intensity, (path) => {
      points.forEach((point, index) =>
        index === 0 ? path.moveTo(point.x, point.y) : path.lineTo(point.x, point.y),
      )
    })
  }
  if (box > 0.01) {
    drawSnapRect(ctx, { ...BOX, width: BOX.width * box, height: BOX.height * box }, elapsed, intensity, 2, 4)
  }
  if (arrow > 0.05) {
    const tip = mix(ARROW.from, ARROW.to, arrow)
    const angle = Math.atan2(ARROW.to.y - ARROW.from.y, ARROW.to.x - ARROW.from.x)
    stroke(ctx, [ARROW.from, ARROW.to], elapsed, intensity, (path) => {
      path.moveTo(ARROW.from.x, ARROW.from.y)
      path.lineTo(tip.x, tip.y)
      for (const side of [-0.5, 0.5]) {
        path.moveTo(tip.x, tip.y)
        path.lineTo(tip.x - Math.cos(angle + side) * 16, tip.y - Math.sin(angle + side) * 16)
      }
    })
  }
  if (kept === 1) {
    paintPointer(ctx, liveDrawPointer(time, scribble, box, arrow))
  }
}

function liveDrawPointer(time: number, scribble: number, box: number, arrow: number): Point {
  const scribbleEnd = SCRIBBLE[SCRIBBLE.length - 1]
  const boxStart = { x: BOX.x, y: BOX.y }
  const boxEnd = { x: BOX.x + BOX.width, y: BOX.y + BOX.height }
  if (time < 1300) return SCRIBBLE[Math.floor(scribble * (SCRIBBLE.length - 1))]
  if (time < 1600) return mix(scribbleEnd, boxStart, progress(time, 1300, 1600))
  if (time < 2200) return mix(boxStart, boxEnd, box)
  if (time < 2500) return mix(boxEnd, ARROW.from, progress(time, 2200, 2500))
  return mix(ARROW.from, ARROW.to, arrow)
}

function stroke(
  ctx: CanvasRenderingContext2D,
  extent: readonly Point[],
  elapsed: number,
  intensity: ScreenshotBorderIntensity,
  build: (path: CanvasRenderingContext2D) => void,
) {
  const xs = extent.map((point) => point.x)
  const ys = extent.map((point) => point.y)
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  drawAnimatedPath(
    ctx,
    (context) => {
      context.beginPath()
      build(context)
    },
    { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
    elapsed,
    intensity,
    4,
  )
}

function paintPointer(ctx: CanvasRenderingContext2D, { x, y }: Point) {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(0, 15)
  ctx.lineTo(4, 11.5)
  ctx.lineTo(10.5, 11)
  ctx.closePath()
  ctx.fillStyle = "#ffffff"
  ctx.strokeStyle = "#000000"
  ctx.lineWidth = 1
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
