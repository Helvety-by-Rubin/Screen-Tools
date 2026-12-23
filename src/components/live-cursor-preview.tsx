import { useEffect, useRef } from "react"

import { cn } from "cn"

import type { Point } from "@/lib/chrome"
import {
  drawLiveCursor,
  isEffectOver,
  isNewScroll,
  moveTail,
  type PreviewButton,
  type PreviewEffect,
  type TailPoint,
} from "@/lib/live-cursor"
import type { AppSettings } from "@/lib/types"

const BUTTONS: readonly (PreviewButton | undefined)[] = ["left", "middle", "right"]

/** Shows the cursor with the current settings; it follows the pointer and reacts to the buttons and wheel. */
export function LiveCursorPreview({ settings, className }: { settings: AppSettings; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const settingsRef = useRef(settings)
  const pointer = useRef<Point | null>(null)
  const held = useRef<PreviewButton | null>(null)
  const effects = useRef<PreviewEffect[]>([])
  const tail = useRef<TailPoint[]>([])

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  useEffect(() => {
    let frame = 0
    const tick = (now: number) => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext("2d")
      if (canvas && ctx) {
        const { clientWidth: width, clientHeight: height } = canvas
        const ratio = window.devicePixelRatio
        const [pixelWidth, pixelHeight] = [Math.round(width * ratio), Math.round(height * ratio)]
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth
          canvas.height = pixelHeight
        }
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
        ctx.clearRect(0, 0, width, height)
        effects.current = effects.current.filter((effect) => !isEffectOver(effect, now))
        tail.current = moveTail(
          tail.current,
          settingsRef.current.liveCursorTailEnabled ? pointer.current : null,
          now,
        )
        drawLiveCursor(
          ctx,
          settingsRef.current,
          pointer.current ?? { x: width / 2, y: height / 2 },
          effects.current,
          held.current,
          tail.current,
          now,
        )
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  function pointFromEvent(event: React.PointerEvent<HTMLCanvasElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
  }

  function release() {
    held.current = null
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Live Cursor preview"
      className={cn("h-56 w-full cursor-none rounded-lg bg-background ring-1 ring-border", className)}
      onContextMenu={(event) => event.preventDefault()}
      onPointerMove={(event) => {
        pointer.current = pointFromEvent(event)
      }}
      // The wheel button would start scrolling the page.
      onMouseDown={(event) => {
        if (event.button === 1) {
          event.preventDefault()
        }
      }}
      onPointerDown={(event) => {
        const kind = BUTTONS[event.button]
        if (!kind) {
          return
        }
        pointer.current = pointFromEvent(event)
        if (settings.liveCursorPulsesEnabled) {
          held.current = kind
          effects.current.push({ kind, center: pointer.current, startedAt: performance.now() })
        }
      }}
      onPointerUp={release}
      onPointerLeave={() => {
        release()
        pointer.current = null
      }}
      onWheel={(event) => {
        if (!settings.liveCursorScrollEnabled || event.deltaY === 0) {
          return
        }
        const bounds = event.currentTarget.getBoundingClientRect()
        const effect: PreviewEffect = {
          kind: event.deltaY < 0 ? "scrollUp" : "scrollDown",
          center: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
          startedAt: performance.now(),
        }
        if (isNewScroll(effects.current, effect)) {
          effects.current.push(effect)
        }
      }}
    />
  )
}
