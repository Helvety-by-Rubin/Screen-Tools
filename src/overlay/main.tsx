import { useEffect, useRef, useState } from "react"
import ReactDOM from "react-dom/client"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"

import {
  commitSelection,
  errorMessage,
  overlayBootstrap,
  overlayFrame,
  overlayPixels,
  overlayPollCancel,
} from "@/lib/api"
import {
  dimOutside,
  drawCrosshair,
  drawSnapRect,
  hitSnap,
  sampleAccentColor,
  type Point,
} from "@/lib/chrome"
import type { MonitorOverlay, OverlayInit, Rect } from "@/lib/types"
import "@/index.css"

import { drawLoupe, patchCovers, patchFromBytes, type PixelPatch } from "./loupe"
import { FULL_VIEW, toImage, toScreen, zoomByWheel, type View } from "./view"

function OverlayApp() {
  const [session, setSession] = useState<OverlayInit | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  /** In canvas pixels; the view maps them to image pixels. */
  const cursorRef = useRef({ x: 0, y: 0 })
  const viewRef = useRef<View>(FULL_VIEW)
  const pointerInsideRef = useRef(false)
  const patchRef = useRef<PixelPatch | null>(null)
  const patchLoadingRef = useRef(false)
  const dragRef = useRef<{ start: Point } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null)
  const startedAt = useRef(performance.now())

  useEffect(() => {
    document.documentElement.classList.add("dark")
    const windowLabel = getCurrentWebviewWindow().label
    void overlayBootstrap(windowLabel).then(setSession)
    const timer = window.setInterval(() => {
      void overlayPollCancel().then((cancel) => {
        if (cancel) {
          void commitSelection({
            mode: "cancel",
            monitorLabel: windowLabel,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
          })
        }
      })
    }, 80)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void commitSelection({
          mode: "cancel",
          monitorLabel: windowLabel,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
        })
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
    const image = new Image()
    image.src = session.monitor.previewDataUrl
    image.onload = () => {
      // The exact pixels may already be there.
      imageRef.current ??= image
    }
  }, [session])

  useEffect(() => {
    if (!session) {
      return
    }
    const { label, width, height } = session.monitor
    let frameRequested = false
    // The preview is lossy, which shows as soon as it is enlarged.
    const loadFrame = () => {
      if (frameRequested) return
      frameRequested = true
      void overlayFrame(label)
        .then((bytes) => {
          const frame = document.createElement("canvas")
          frame.width = width
          frame.height = height
          const ctx = frame.getContext("2d")
          if (!ctx) return
          ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes), width, height), 0, 0)
          imageRef.current = frame
        })
        .catch(() => {
          // The preview stays usable; the next zoom tries again.
          frameRequested = false
        })
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const canvas = canvasRef.current
      if (!canvas) return
      cursorRef.current = canvasPoint(canvas, event)
      viewRef.current = zoomByWheel(viewRef.current, event, cursorRef.current, width, height)
      if (viewRef.current.zoom > 1) loadFrame()
    }
    window.addEventListener("wheel", onWheel, { passive: false })
    return () => window.removeEventListener("wheel", onWheel)
  }, [session])

  useEffect(() => {
    if (!session) {
      return
    }
    // One request at a time; the frame after it lands asks again if the cursor moved on.
    const loadPatch = (label: string, x: number, y: number) => {
      if (patchLoadingRef.current || patchCovers(patchRef.current, x, y)) return
      patchLoadingRef.current = true
      void overlayPixels(label, x, y)
        .then((bytes) => {
          patchRef.current = patchFromBytes(bytes, x, y)
        })
        .catch(() => {
          // The magnifier keeps showing the preview.
        })
        .finally(() => {
          patchLoadingRef.current = false
        })
    }
    let frame = 0
    const tick = () => {
      const canvas = canvasRef.current
      if (canvas) {
        const ctx = canvas.getContext("2d")
        if (ctx) {
          const width = canvas.width
          const height = canvas.height
          const view = viewRef.current
          ctx.clearRect(0, 0, width, height)
          if (imageRef.current) {
            // Close up, hard pixel edges show where a selection starts and ends.
            ctx.imageSmoothingEnabled = view.zoom < 2
            ctx.drawImage(
              imageRef.current,
              view.x,
              view.y,
              width / view.zoom,
              height / view.zoom,
              0,
              0,
              width,
              height,
            )
          }
          const elapsed = performance.now() - startedAt.current
          const cursor = cursorRef.current
          const { x, y } = roundPoint(toImage(view, cursor))
          const drag = dragRef.current
          const dragged = drag ? normalize(drag.start, { x, y }) : null
          const snap = hitSnap(session.monitor.snapTargets, x, y)
          const selection = dragged ?? snap
          const screenRect = selection ? toScreen(view, selection) : null
          dimOutside(ctx, width, height, screenRect)
          drawCrosshair(ctx, cursor.x, cursor.y, width, height, elapsed, session.intensity)
          if (screenRect && screenRect.width > 2 && screenRect.height > 2) {
            drawSnapRect(ctx, screenRect, elapsed, session.intensity)
          }
          if (pointerInsideRef.current && imageRef.current) {
            loadPatch(session.monitor.label, x, y)
            drawLoupe(ctx, {
              preview: imageRef.current,
              patch: patchRef.current,
              x,
              y,
              cursor: roundPoint(cursor),
              zoom: view.zoom,
              capture: captureRect(session.monitor, dragged, snap, view.zoom),
              uiScale: width / Math.max(1, canvas.clientWidth),
              accent: sampleAccentColor(elapsed, session.intensity, 1),
            })
          }
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [session])

  if (!session) {
    return <div className="flex size-full items-center justify-center bg-black text-white">Capturing…</div>
  }

  const monitor = session.monitor
  const video = session.kind === "screenVideo"

  function imagePoint(event: React.PointerEvent<HTMLCanvasElement>): Point {
    return roundPoint(toImage(viewRef.current, canvasPoint(event.currentTarget, event)))
  }

  function commit(mode: "leftCommitExit" | "rightCommitContinue", imageRect: Rect) {
    setSaveError(null)
    void commitSelection({
      mode,
      monitorLabel: monitor.label,
      x: imageRect.x,
      y: imageRect.y,
      width: imageRect.width,
      height: imageRect.height,
    }).then((path) => {
      if (mode === "rightCommitContinue" && path) {
        setStatus(`Saved ${path.split(/[/\\]/).pop()}`)
        window.setTimeout(() => setStatus(null), 1600)
      }
    }).catch((error: unknown) => {
      setSaveError(errorMessage(error, "Could not use the selection."))
    })
  }

  return (
    <div className="relative size-full cursor-crosshair overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        width={monitor.width}
        height={monitor.height}
        className="size-full"
        onPointerMove={(event) => {
          cursorRef.current = canvasPoint(event.currentTarget, event)
          pointerInsideRef.current = true
        }}
        onPointerLeave={() => {
          pointerInsideRef.current = false
        }}
        onPointerDown={(event) => {
          if (event.button === 1) {
            viewRef.current = FULL_VIEW
            return
          }
          cursorRef.current = canvasPoint(event.currentTarget, event)
          dragRef.current = { start: imagePoint(event) }
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current
          dragRef.current = null
          if (!drag || event.button === 1) {
            return
          }
          const point = imagePoint(event)
          const snap = hitSnap(monitor.snapTargets, point.x, point.y)
          const rect = captureRect(monitor, normalize(drag.start, point), snap, viewRef.current.zoom)
          const mode = event.button === 2 && !video ? "rightCommitContinue" : "leftCommitExit"
          commit(mode, rect)
        }}
        onContextMenu={(event) => event.preventDefault()}
      />
      {saveError ? (
        <div
          role="alert"
          className="pointer-events-none absolute top-8 left-1/2 w-[min(420px,90vw)] -translate-x-1/2 rounded-xl bg-black/80 p-4 text-sm text-white ring-1 ring-destructive"
        >
          <p>{saveError}</p>
          <p className="text-white/70">Try again, or press Esc to cancel.</p>
        </div>
      ) : null}
      {session.showInstructions ? (
        <div className="pointer-events-none absolute bottom-8 left-1/2 w-[min(420px,90vw)] -translate-x-1/2 rounded-xl bg-black/70 p-4 text-sm text-white ring-1 ring-white/10">
          <p>Click a window or monitor · drag a region · scroll to zoom</p>
          <p className="text-white/70">
            {video
              ? "Records after a short countdown · Esc: cancel"
              : "Left-click: save, copy, and close · Right-click: save and take another · Esc: cancel"}
          </p>
          {status ? <p className="mt-2 text-white/80">{status}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

/** What releasing the button captures: the dragged region, else the window, else the monitor. */
function captureRect(
  monitor: MonitorOverlay,
  dragged: Rect | null,
  snap: Rect | null,
  zoom: number,
): Rect {
  // Measured on screen, so zooming in allows smaller regions.
  if (dragged && (dragged.width * zoom > 4 || dragged.height * zoom > 4)) {
    return dragged
  }
  return snap ?? { x: 0, y: 0, width: monitor.width, height: monitor.height }
}

function canvasPoint(canvas: HTMLCanvasElement, event: { clientX: number; clientY: number }): Point {
  const bounds = canvas.getBoundingClientRect()
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * canvas.width,
    y: ((event.clientY - bounds.top) / bounds.height) * canvas.height,
  }
}

function roundPoint(point: Point): Point {
  return { x: Math.round(point.x), y: Math.round(point.y) }
}

function normalize(start: Point, current: Point): Rect {
  const x = Math.min(start.x, current.x)
  const y = Math.min(start.y, current.y)
  return {
    x,
    y,
    width: Math.abs(current.x - start.x),
    height: Math.abs(current.y - start.y),
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<OverlayApp />)
