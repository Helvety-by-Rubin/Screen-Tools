import { useEffect, useRef, useState } from "react"
import ReactDOM from "react-dom/client"

import { endLiveDraw, livedrawBootstrap, overlayPollCancel, saveLiveDrawBrush } from "@/lib/api"
import {
  boundsOfPoints,
  drawAnimatedFilledPath,
  drawAnimatedPath,
  drawSnapRect,
  drawSparklePulse,
  hitSnap,
  type Point,
} from "@/lib/chrome"
import { BRUSH_SETTINGS, type BrushSetting, stepBrush } from "@/lib/live-draw"
import type { LiveDrawBrush, LiveDrawInit, LiveDrawModifier, Rect } from "@/lib/types"
import { BrushIndicator } from "@/livedraw/brush-indicator"
import {
  drawCometHead,
  ellipsePoints,
  headStrength,
  type Outline,
  OUTRO_MS,
  outlineOf,
  pointAt,
  remainingShare,
  smoothPoints,
  Sparks,
  traceUntil,
  unwindDelay,
} from "@/livedraw/outro"
import "@/index.css"

type Tool = "free" | "rect" | "arrow" | "line" | "circle" | "ellipse" | "sparkle"

type Stroke = {
  tool: Tool
  points: Point[]
  rect?: Rect
  /** Fixed when the stroke starts, so later changes only affect new strokes. */
  brush: LiveDrawBrush
}

/** The closing animation: every stroke is pulled back to where it began. */
type Outro = {
  startedAt: number
  strokes: { stroke: Stroke; outline: Outline; delay: number; head: Point }[]
  sparks: Sparks
  done: () => void
}

type Indicator = {
  brush: LiveDrawBrush
  settings: readonly BrushSetting[]
  area: Rect
}

/** Smallest wheel delta that counts as a notch; touchpads send many smaller ones. */
const WHEEL_NOTCH = 40
const INDICATOR_MS = 1200
const SAVE_DELAY_MS = 300
/** Closes the overlay even if the closing animation gets no frames. */
const OUTRO_TIMEOUT_MS = OUTRO_MS + 500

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
  const brushRef = useRef<LiveDrawBrush | null>(null)
  const closing = useRef(false)
  const outroRef = useRef<Outro | null>(null)
  const saveTimer = useRef<number | null>(null)
  const indicatorTimer = useRef<number | undefined>(undefined)
  const [indicator, setIndicator] = useState<Indicator | null>(null)
  const [indicatorVisible, setIndicatorVisible] = useState(false)

  async function saveBrush() {
    if (saveTimer.current === null || !brushRef.current) {
      return
    }
    window.clearTimeout(saveTimer.current)
    saveTimer.current = null
    await saveLiveDrawBrush(brushRef.current).catch((error: unknown) => {
      console.error("Could not save the Live Draw brush", error)
    })
  }

  // Ending the session destroys this window, so a pending save has to go first. Windows
  // animates the closing window, which visibly moves anything still on it, so it has to be
  // empty by then.
  async function finish() {
    if (closing.current) {
      return
    }
    closing.current = true
    window.clearTimeout(indicatorTimer.current)
    setIndicatorVisible(false)
    await Promise.all([saveBrush(), playOutro()])
    setIndicator(null)
    await emptyFrameShown()
    await endLiveDraw()
  }

  function playOutro(): Promise<void> {
    const strokes = currentRef.current
      ? [...strokesRef.current, currentRef.current]
      : strokesRef.current
    const visible = strokes.flatMap((stroke) => {
      const outline = strokeOutline(stroke)
      return outline ? [{ stroke, outline }] : []
    })
    strokesRef.current = []
    currentRef.current = null
    sparkle.current = null
    if (visible.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const done = () => {
        outroRef.current = null
        resolve()
      }
      window.setTimeout(done, OUTRO_TIMEOUT_MS)
      outroRef.current = {
        startedAt: performance.now(),
        strokes: visible.map(({ stroke, outline }, index) => ({
          stroke,
          outline,
          delay: unwindDelay(index, visible.length),
          head: pointAt(outline, outline.length),
        })),
        sparks: new Sparks(),
        done,
      }
    })
  }

  function changeBrush(
    brush: LiveDrawBrush,
    settings: readonly BrushSetting[],
    area: Rect,
  ) {
    brushRef.current = brush
    setIndicator({ brush, settings, area })
    setIndicatorVisible(true)
    window.clearTimeout(indicatorTimer.current)
    indicatorTimer.current = window.setTimeout(() => setIndicatorVisible(false), INDICATOR_MS)
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
    }
    saveTimer.current = window.setTimeout(() => void saveBrush(), SAVE_DELAY_MS)
  }

  useEffect(() => {
    document.documentElement.classList.add("dark")
    document.body.style.background = "transparent"
    void livedrawBootstrap().then((init) => {
      brushRef.current = init.brush
      setSession(init)
    })
    const timer = window.setInterval(() => {
      void overlayPollCancel().then((cancel) => {
        if (cancel) {
          void finish()
        }
      })
    }, 80)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void finish()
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
    let pending = 0
    let pendingSetting: BrushSetting | null = null
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (closing.current) {
        return
      }
      const brush = brushRef.current
      // Shift turns vertical scrolling into horizontal scrolling on some platforms.
      const delta = event.deltaY || event.deltaX
      if (!brush || delta === 0) {
        return
      }
      const setting = event.ctrlKey ? "saturation" : event.shiftKey ? "speed" : "thickness"
      if (setting !== pendingSetting || Math.sign(delta) !== Math.sign(pending)) {
        pending = 0
        pendingSetting = setting
      }
      pending += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? delta : delta * WHEEL_NOTCH
      if (Math.abs(pending) < WHEEL_NOTCH) {
        return
      }
      const direction = pending < 0 ? 1 : -1
      pending = 0
      changeBrush(stepBrush(brush, setting, direction), [setting], monitorArea(session, event))
    }
    window.addEventListener("wheel", onWheel, { passive: false })
    return () => window.removeEventListener("wheel", onWheel)
  }, [session])

  useEffect(() => {
    if (!session) {
      return
    }
    let frame = 0
    let lastTick = performance.now()
    // Accumulated, so a speed change does not make a held sparkle jump.
    let sparkleElapsed = 0
    const tick = () => {
      const now = performance.now()
      const brush = brushRef.current ?? session.brush
      sparkleElapsed += (now - lastTick) * (brush.speed / 100)
      lastTick = now
      const canvas = canvasRef.current
      if (canvas) {
        const ctx = canvas.getContext("2d")
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          const elapsed = now - startedAt.current
          for (const stroke of strokesRef.current) {
            paintStroke(ctx, stroke, session, elapsed)
          }
          if (currentRef.current) {
            paintStroke(ctx, currentRef.current, session, elapsed)
          }
          if (outroRef.current) {
            paintOutro(ctx, outroRef.current, session, elapsed, now)
          }
          if (sparkle.current && session.sparkleEnabled) {
            drawSparklePulse(
              ctx,
              sparkle.current.x,
              sparkle.current.y,
              sparkleElapsed,
              session.intensity,
              brush.saturation / 100,
            )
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
    <>
      <canvas
        ref={canvasRef}
        width={session.width}
        height={session.height}
        className="size-full cursor-crosshair bg-transparent"
        onContextMenu={(event) => event.preventDefault()}
        // A second button pressed during a stroke only raises a mouse event.
        onMouseDown={(event) => {
          if (event.button === 1) {
            event.preventDefault()
            if (closing.current) {
              return
            }
            changeBrush(
              session.defaultBrush,
              BRUSH_SETTINGS,
              monitorArea(session, event),
            )
          }
        }}
        onPointerDown={(event) => {
          if (event.button === 1 || closing.current) {
            return
          }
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
            brush: brushRef.current ?? session.brush,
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
      {indicator ? (
        <BrushIndicator {...indicator} defaults={session.defaultBrush} visible={indicatorVisible} />
      ) : null}
    </>
  )
}

/** The monitor under the pointer, as fractions of the overlay window. */
function monitorArea(session: LiveDrawInit, pointer: { clientX: number; clientY: number }): Rect {
  const x = (pointer.clientX / window.innerWidth) * session.width
  const y = (pointer.clientY / window.innerHeight) * session.height
  const monitor = hitSnap(session.monitors, x, y) ?? session.monitors[0]
  return {
    x: monitor.x / session.width,
    y: monitor.y / session.height,
    width: monitor.width / session.width,
    height: monitor.height / session.height,
  }
}

function paintStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  session: LiveDrawInit,
  sessionElapsed: number,
) {
  const { thickness } = stroke.brush
  const saturation = stroke.brush.saturation / 100
  const elapsed = sessionElapsed * (stroke.brush.speed / 100)

  if (stroke.tool === "free" && stroke.points.length > 1) {
    const bounds = boundsOfPoints(stroke.points)
    drawAnimatedPath(
      ctx,
      (context) => buildSmoothPolyline(context, stroke.points),
      bounds,
      elapsed,
      session.intensity,
      thickness,
      saturation,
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
      drawSnapRect(ctx, rect, elapsed, session.intensity, 4, thickness, saturation)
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
        saturation,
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
        saturation,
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
      saturation,
    )
  }
}

/** The path a stroke unwinds along, or null when the stroke is too small to be painted. */
function strokeOutline(stroke: Stroke): Outline | null {
  const { tool, points, rect } = stroke
  let path: Point[] = []
  if (tool === "free") {
    path = smoothPoints(points)
  } else if (tool === "line" || tool === "arrow") {
    path = points
  } else if (tool === "rect" && rect) {
    const { x, y, width, height } = rect
    path = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
      { x, y },
    ]
  } else if ((tool === "circle" || tool === "ellipse") && rect) {
    const { x, y, width, height } = tool === "circle" ? square(rect) : rect
    path = ellipsePoints(x + width / 2, y + height / 2, width / 2, height / 2)
  }
  const outline = outlineOf(path)
  return outline.length < 1 ? null : outline
}

function paintOutro(
  ctx: CanvasRenderingContext2D,
  outro: Outro,
  session: LiveDrawInit,
  sessionElapsed: number,
  now: number,
) {
  const outroElapsed = now - outro.startedAt
  if (outroElapsed >= OUTRO_MS) {
    outro.done()
    return
  }
  for (const item of outro.strokes) {
    const { stroke, outline } = item
    const { thickness } = stroke.brush
    const saturation = stroke.brush.saturation / 100
    const elapsed = sessionElapsed * (stroke.brush.speed / 100)
    const own = outroElapsed - item.delay
    const share = remainingShare(own)
    if (share === 1) {
      paintStroke(ctx, stroke, session, sessionElapsed)
    } else if (share > 0 && stroke.tool === "arrow") {
      paintArrowUntil(ctx, stroke, outline, share, session, sessionElapsed)
    } else if (share > 0) {
      drawAnimatedPath(
        ctx,
        (context) => traceUntil(context, outline, outline.length * share),
        boundsOfPoints(outline.points),
        elapsed,
        session.intensity,
        thickness,
        saturation,
      )
    }
    const head = pointAt(outline, outline.length * share)
    outro.sparks.emit(item.head, head, now, thickness, elapsed, session.intensity, saturation)
    item.head = head
    drawCometHead(ctx, head, headStrength(own), thickness, elapsed, session.intensity, saturation)
  }
  outro.sparks.draw(ctx, now)
}

/** Cuts the arrow across its shaft, so it keeps its shape while it disappears into the tip. */
function paintArrowUntil(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  outline: Outline,
  share: number,
  session: LiveDrawInit,
  sessionElapsed: number,
) {
  const [tip] = outline.points
  const tail = outline.points[outline.points.length - 1]
  // Room for the glow around the arrow.
  const margin = 40 + stroke.brush.thickness * 4
  const reach = outline.length + margin
  const angle = Math.atan2(tail.y - tip.y, tail.x - tip.x)
  ctx.save()
  ctx.translate(tip.x, tip.y)
  ctx.rotate(angle)
  ctx.beginPath()
  ctx.rect(-margin, -reach, margin + outline.length * share, reach * 2)
  ctx.rotate(-angle)
  ctx.translate(-tip.x, -tip.y)
  ctx.clip()
  paintStroke(ctx, stroke, session, sessionElapsed)
  ctx.restore()
}

/** Resolves once a frame painted after this call is on screen, or shortly after without one. */
function emptyFrameShown(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 150)
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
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
