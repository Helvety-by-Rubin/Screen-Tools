import { useEffect, useRef, useState } from "react"
import ReactDOM from "react-dom/client"

import { endLiveDraw, livedrawBootstrap, overlayPollCancel } from "@/lib/api"
import { drawSnapRect } from "@/lib/chrome"
import type { LiveDrawInit, LiveDrawModifier, Rect } from "@/lib/types"
import "@/index.css"

type Tool = "free" | "rect" | "arrow" | "line" | "circle" | "ellipse" | "sparkle"

type Stroke = {
  tool: Tool
  points: { x: number; y: number }[]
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
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [current, setCurrent] = useState<Stroke | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const startedAt = useRef(performance.now())
  const sparkle = useRef<{ x: number; y: number } | null>(null)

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
    let frame = 0
    const tick = () => {
      const canvas = canvasRef.current
      if (canvas && session) {
        const ctx = canvas.getContext("2d")
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          const elapsed = performance.now() - startedAt.current
          for (const stroke of [...strokes, current].filter(Boolean) as Stroke[]) {
            paintStroke(ctx, stroke, session, elapsed)
          }
          if (sparkle.current && session.sparkleEnabled) {
            const pulse = 12 + Math.sin(elapsed / 160) * 10
            ctx.beginPath()
            ctx.arc(sparkle.current.x, sparkle.current.y, pulse, 0, Math.PI * 2)
            ctx.strokeStyle = "hsla(330 90% 70% / 0.8)"
            ctx.lineWidth = 2
            ctx.stroke()
          }
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [current, session, strokes])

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

  function pointFromEvent(event: React.PointerEvent) {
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
        setCurrent({ tool, points: [point], rect: { x: point.x, y: point.y, width: 0, height: 0 } })
      }}
      onPointerMove={(event) => {
        const point = pointFromEvent(event)
        if (sparkle.current) {
          sparkle.current = point
        }
        setCurrent((stroke) => {
          if (!stroke) {
            return stroke
          }
          if (stroke.tool === "free") {
            return { ...stroke, points: [...stroke.points, point] }
          }
          const origin = stroke.points[0]
          return {
            ...stroke,
            points: [origin, point],
            rect: {
              x: Math.min(origin.x, point.x),
              y: Math.min(origin.y, point.y),
              width: Math.abs(point.x - origin.x),
              height: Math.abs(point.y - origin.y),
            },
          }
        })
      }}
      onPointerUp={() => {
        sparkle.current = null
        setCurrent((stroke) => {
          if (stroke) {
            setStrokes((all) => [...all, stroke])
          }
          return null
        })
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
  ctx.lineWidth = session.strokeThickness
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.strokeStyle = "#ff4d8d"
  if (stroke.tool === "free" && stroke.points.length > 1) {
    ctx.beginPath()
    ctx.moveTo(stroke.points[0].x, stroke.points[0].y)
    for (const point of stroke.points.slice(1)) {
      ctx.lineTo(point.x, point.y)
    }
    ctx.stroke()
    return
  }
  if ((stroke.tool === "rect" || stroke.tool === "ellipse" || stroke.tool === "circle") && stroke.rect) {
    const rect =
      stroke.tool === "circle"
        ? square(stroke.rect)
        : stroke.rect
    if (stroke.tool === "rect") {
      drawSnapRect(ctx, rect, elapsed, session.intensity, 4)
    } else {
      ctx.beginPath()
      ctx.ellipse(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
        Math.abs(rect.width / 2),
        Math.abs(rect.height / 2),
        0,
        0,
        Math.PI * 2,
      )
      ctx.stroke()
    }
    return
  }
  if ((stroke.tool === "line" || stroke.tool === "arrow") && stroke.points.length >= 2) {
    const start = stroke.points[0]
    const end = stroke.points[stroke.points.length - 1]
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
    if (stroke.tool === "arrow") {
      const angle = Math.atan2(end.y - start.y, end.x - start.x)
      ctx.beginPath()
      ctx.moveTo(end.x, end.y)
      ctx.lineTo(end.x - 16 * Math.cos(angle - 0.4), end.y - 16 * Math.sin(angle - 0.4))
      ctx.moveTo(end.x, end.y)
      ctx.lineTo(end.x - 16 * Math.cos(angle + 0.4), end.y - 16 * Math.sin(angle + 0.4))
      ctx.stroke()
    }
  }
}

function square(rect: Rect): Rect {
  const size = Math.max(rect.width, rect.height)
  return { x: rect.x, y: rect.y, width: size, height: size }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<Overlay />)
