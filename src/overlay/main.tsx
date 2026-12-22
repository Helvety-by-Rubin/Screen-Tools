import { useEffect, useRef, useState } from "react"
import ReactDOM from "react-dom/client"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"

import {
  commitSelection,
  errorMessage,
  overlayBootstrap,
  overlayPixels,
  overlayPollCancel,
} from "@/lib/api"
import { dimOutside, drawCrosshair, drawSnapRect, hitSnap, sampleAccentColor } from "@/lib/chrome"
import type { MonitorOverlay, OverlayInit, Rect } from "@/lib/types"
import "@/index.css"

import { drawLoupe, patchCovers, patchFromBytes, type PixelPatch } from "./loupe"

function OverlayApp() {
  const [session, setSession] = useState<OverlayInit | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const cursorRef = useRef({ x: 0, y: 0 })
  const pointerInsideRef = useRef(false)
  const patchRef = useRef<PixelPatch | null>(null)
  const patchLoadingRef = useRef(false)
  const dragRef = useRef<{ start: Rect; current: Rect } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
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
      imageRef.current = image
    }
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
          ctx.clearRect(0, 0, width, height)
          if (imageRef.current) {
            ctx.drawImage(imageRef.current, 0, 0, width, height)
          }
          const scaleX = width / session.monitor.width
          const scaleY = height / session.monitor.height
          const elapsed = performance.now() - startedAt.current
          const cursor = cursorRef.current
          const drag = dragRef.current
          const snap = hitSnap(session.monitor.snapTargets, Math.round(cursor.x), Math.round(cursor.y))
          const selection = drag
            ? normalize(drag.start, drag.current)
            : snap
          const cssRect = selection
            ? {
                x: selection.x * scaleX,
                y: selection.y * scaleY,
                width: selection.width * scaleX,
                height: selection.height * scaleY,
              }
            : null
          dimOutside(ctx, width, height, cssRect)
          drawCrosshair(ctx, cursor.x, cursor.y, width, height, elapsed, session.intensity)
          if (cssRect && cssRect.width > 2 && cssRect.height > 2) {
            drawSnapRect(ctx, cssRect, elapsed, session.intensity)
          }
          if (pointerInsideRef.current && imageRef.current) {
            const x = Math.round(cursor.x)
            const y = Math.round(cursor.y)
            loadPatch(session.monitor.label, x, y)
            drawLoupe(ctx, {
              preview: imageRef.current,
              patch: patchRef.current,
              x,
              y,
              capture: captureRect(session.monitor, drag ? normalize(drag.start, drag.current) : null, snap),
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

  function toImagePoint(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) {
      return { x: 0, y: 0, imageX: 0, imageY: 0 }
    }
    const bounds = canvas.getBoundingClientRect()
    const x = ((event.clientX - bounds.left) / bounds.width) * canvas.width
    const y = ((event.clientY - bounds.top) / bounds.height) * canvas.height
    return {
      x,
      y,
      imageX: Math.round(x),
      imageY: Math.round(y),
    }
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
      setSaveError(errorMessage(error, "Could not save the screenshot."))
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
          const point = toImagePoint(event)
          cursorRef.current = { x: point.x, y: point.y }
          pointerInsideRef.current = true
          if (dragRef.current) {
            dragRef.current = {
              start: dragRef.current.start,
              current: { x: point.imageX, y: point.imageY, width: 0, height: 0 },
            }
          }
        }}
        onPointerLeave={() => {
          pointerInsideRef.current = false
        }}
        onPointerDown={(event) => {
          const point = toImagePoint(event)
          dragRef.current = {
            start: { x: point.imageX, y: point.imageY, width: 0, height: 0 },
            current: { x: point.imageX, y: point.imageY, width: 0, height: 0 },
          }
        }}
        onPointerUp={(event) => {
          const point = toImagePoint(event)
          const drag = dragRef.current
          const dragged = drag
            ? normalize(drag.start, { x: point.imageX, y: point.imageY, width: 0, height: 0 })
            : null
          const snap = hitSnap(monitor.snapTargets, point.imageX, point.imageY)
          const rect = captureRect(monitor, dragged, snap)
          const mode = event.button === 2 ? "rightCommitContinue" : "leftCommitExit"
          dragRef.current = null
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
          <p>Click a window or monitor · drag a region</p>
          <p className="text-white/70">Left-click: save, copy, and close · Right-click: save and take another · Esc: cancel</p>
          {status ? <p className="mt-2 text-white/80">{status}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

/** What releasing the button captures: the dragged region, else the window, else the monitor. */
function captureRect(monitor: MonitorOverlay, dragged: Rect | null, snap: Rect | null): Rect {
  if (dragged && (dragged.width > 4 || dragged.height > 4)) {
    return dragged
  }
  return snap ?? { x: 0, y: 0, width: monitor.width, height: monitor.height }
}

function normalize(start: Rect, current: Rect): Rect {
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
