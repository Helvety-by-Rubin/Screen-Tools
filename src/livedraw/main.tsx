import { useEffect, useRef, useState } from "react"
import ReactDOM from "react-dom/client"

import { endLiveDraw, livedrawBootstrap, overlayPollCancel } from "@/lib/api"
import {
  boundsOfPoints,
  drawAnimatedFilledPath,
  drawAnimatedPath,
  drawSnapRect,
  drawSparklePulse,
  type Point,
} from "@/lib/chrome"
import type { LiveDrawInit, LiveDrawModifier, Rect } from "@/lib/types"
import "@/index.css"

type Tool = "free" | "rect" | "arrow" | "line" | "circle" | "ellipse" | "sparkle"

type Stroke = {
  tool: Tool
  points: Point[]
  rect?: Rect
}

function modifierDown(event: PointerEvent | React.PointerEvent, modifier: LiveDrawModifier) {
  switch (modifier) {
    case "shift":
      return event.shiftKey
    case "control":
      return event.ctrlKey
    case "alt":
      return event.altKey
    case "win":
      return event.metaKey
    case "none":
      return false
    default: {
      const exhaustive: never = modifier
      return exhaustive
    }
  }
}

function Overlay() {
  const [session, setSession] = useState<LiveDrawInit | null>(null)
  const strokesRef = useRef<Stroke[]>([])
  const currentRef = useRef<Stroke | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const startedAt = useRef(performance.now())
  const sparkle = useRef<Point | null>(null)

  useEffect(() => {
    document.documentElement.classList.add("dark")
    document.body.style.background = "transparent"
    void livedrawBootstrap().then(setSession)
    const timer = window.setInterval(() => {
      void overlayPollCancel().then((cancel) => {
        if (cancel) {
          void endLiveDraw()
        }
      })
    }, 80)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void endLiveDraw()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("keydown", onKey)
    }
  }, [])

  useEffect(() => {
    if (!session) {
      return
    }
    let frame = 0
    const tick = () => {
      const canvas = canvasRef.current
      if (canvas) {
        const ctx = canvas.getContext("2d")
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          const elapsed = performance.now() - startedAt.current
          for (const stroke of strokesRef.current) {
            paintStroke(ctx, stroke, session, elapsed)
          }
          if (currentRef.current) {
            paintStroke(ctx, currentRef.current, session, elapsed)
          }
          if (sparkle.current && session.sparkleEnabled) {
            drawSparklePulse(ctx, sparkle.current.x, sparkle.current.y, elapsed, session.intensity)
          }
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [session])

  if (!session) {
    return null
  }

  function toolFromEvent(event: React.PointerEvent): Tool {
    if (!session) {
      return "free"
    }
    if (event.button === 2) {
      if (modifierDown(event, session.shapeModifiers.circleRight)) {
        return "circle"
      }
      if (modifierDown(event, session.shapeModifiers.ellipseRight)) {
        return "ellipse"
      }
      return session.sparkleEnabled ? "sparkle" : "free"
    }
    if (modifierDown(event, session.shapeModifiers.rectangle)) {
      return "rect"
    }
    if (modifierDown(event, session.shapeModifiers.arrow)) {
      return "arrow"
    }
    if (modifierDown(event, session.shapeModifiers.straightLine)) {
      return "line"
    }
    return session.freeDrawEnabled ? "free" : "rect"
  }

  function pointFromEvent(event: React.PointerEvent): Point {
    const canvas = canvasRef.current
    if (!canvas) {
      return { x: 0, y: 0 }
    }
    const bounds = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * canvas.width,
      y: ((event.clientY - bounds.top) / bounds.height) * canvas.height,
    }
  }

  return (
    <canvas
      ref={canvasRef}
      width={session.width}
      height={session.height}
      className="size-full cursor-crosshair bg-transparent"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        const tool = toolFromEvent(event)
        const point = pointFromEvent(event)
        if (tool === "sparkle") {
          sparkle.current = point
          return
        }
        currentRef.current = {
          tool,
          points: [point],
          rect: { x: point.x, y: point.y, width: 0, height: 0 },
        }
      }}
      onPointerMove={(event) => {
        const point = pointFromEvent(event)
        if (sparkle.current) {
          sparkle.current = point
        }
        const stroke = currentRef.current
        if (!stroke) {
          return
        }
        if (stroke.tool === "free") {
          stroke.points.push(point)
          return
        }
        const origin = stroke.points[0]
        stroke.points = [origin, point]
        stroke.rect = {
          x: Math.min(origin.x, point.x),
          y: Math.min(origin.y, point.y),
          width: Math.abs(point.x - origin.x),
          height: Math.abs(point.y - origin.y),
        }
      }}
      onPointerUp={() => {
        sparkle.current = null
        const stroke = currentRef.current
        if (stroke) {
          strokesRef.current.push(stroke)
          currentRef.current = null
        }
      }}
    />
  )
}

function paintStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  session: LiveDrawInit,
  elapsed: number,
) {
  const thickness = session.strokeThickness

  if (stroke.tool === "free" && stroke.points.length > 1) {
    const bounds = boundsOfPoints(stroke.points)
    drawAnimatedPath(
      ctx,
      (context) => buildSmoothPolyline(context, stroke.points),
      bounds,
      elapsed,
      session.intensity,
      thickness,
    )
    return
  }

  if (
    (stroke.tool === "rect" || stroke.tool === "ellipse" || stroke.tool === "circle") &&
    stroke.rect
  ) {
    const rect = stroke.tool === "circle" ? square(stroke.rect) : stroke.rect
    if (rect.width < 1 && rect.height < 1) {
      return
    }
    if (stroke.tool === "rect") {
      drawSnapRect(ctx, rect, elapsed, session.intensity, 4, thickness)
    } else {
      drawAnimatedPath(
        ctx,
        (context) => {
          context.beginPath()
          context.ellipse(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
            Math.abs(rect.width / 2),
            Math.abs(rect.height / 2),
            0,
            0,
            Math.PI * 2,
          )
        },
        rect,
        elapsed,
        session.intensity,
        thickness,
      )
    }
    return
  }

  if ((stroke.tool === "line" || stroke.tool === "arrow") && stroke.points.length >= 2) {
    const start = stroke.points[0]
    const end = stroke.points[stroke.points.length - 1]
    if (Math.hypot(end.x - start.x, end.y - start.y) < 1) {
      return
    }
    const bounds = boundsOfPoints([start, end])

    if (stroke.tool === "arrow") {
      drawAnimatedFilledPath(
        ctx,
        (context) => buildTaperedArrowPath(context, end, start, thickness),
        bounds,
        elapsed,
        session.intensity,
        thickness,
      )
      return
    }

    drawAnimatedPath(
      ctx,
      (context) => {
        context.beginPath()
        context.moveTo(start.x, start.y)
        context.lineTo(end.x, end.y)
      },
      bounds,
      elapsed,
      session.intensity,
      thickness,
    )
  }
}

function buildTaperedArrowPath(
  ctx: CanvasRenderingContext2D,
  tail: Point,
  tip: Point,
  thickness: number,
) {
  const dx = tip.x - tail.x
  const dy = tip.y - tail.y
  const len = Math.hypot(dx, dy)
  if (len < 0.5) {
    return
  }
  const ux = dx / len
  const uy = dy / len
  const nx = -uy
  const ny = ux

  const effective = Math.max(1, thickness)
  const idealHeadLen = Math.max(18, effective * 4.8)
  const headLength = Math.min(len * 0.55, idealHeadLen)
  const scale = headLength / idealHeadLen
  const headHalfW = Math.max(10, effective * 3.1) * scale
  const tailHalfW = Math.max(0.75, effective * 0.25) * scale
  const neckHalfW = Math.max(
    tailHalfW + 1.6 * scale,
    Math.min(headHalfW * 0.62, effective * 1.95 * scale),
  )

  const baseX = tip.x - ux * headLength
  const baseY = tip.y - uy * headLength
  const shaftLen = Math.max(0, len - headLength)
  const segments = Math.min(20, Math.max(6, Math.round(shaftLen / 14)))

  const topPts: Point[] = []
  const botPts: Point[] = []
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    const easedT = Math.pow(t, 1.15)
    const hw = tailHalfW + (neckHalfW - tailHalfW) * easedT
    const x = tail.x + (baseX - tail.x) * t
    const y = tail.y + (baseY - tail.y) * t
    topPts.push({ x: x + nx * hw, y: y + ny * hw })
    botPts.push({ x: x - nx * hw, y: y - ny * hw })
  }

  ctx.beginPath()
  ctx.moveTo(topPts[0].x, topPts[0].y)
  for (let i = 1; i < topPts.length; i += 1) {
    ctx.lineTo(topPts[i].x, topPts[i].y)
  }
  ctx.lineTo(baseX + nx * headHalfW, baseY + ny * headHalfW)
  ctx.lineTo(tip.x, tip.y)
  ctx.lineTo(baseX - nx * headHalfW, baseY - ny * headHalfW)
  for (let i = botPts.length - 1; i >= 0; i -= 1) {
    ctx.lineTo(botPts[i].x, botPts[i].y)
  }
  ctx.closePath()
}

function buildSmoothPolyline(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y)
    return
  }
  for (let i = 1; i < points.length - 1; i += 1) {
    const midX = (points[i].x + points[i + 1].x) / 2
    const midY = (points[i].y + points[i + 1].y) / 2
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY)
  }
  const last = points[points.length - 1]
  ctx.lineTo(last.x, last.y)
}

function square(rect: Rect): Rect {
  const size = Math.max(rect.width, rect.height)
  return { x: rect.x, y: rect.y, width: size, height: size }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<Overlay />)
