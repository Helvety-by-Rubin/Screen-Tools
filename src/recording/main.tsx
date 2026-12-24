import { useEffect, useState } from "react"
import ReactDOM from "react-dom/client"
import { listen } from "@tauri-apps/api/event"
import { MicIcon, Volume2Icon } from "lucide-react"

import { recordingBootstrap } from "@/lib/api"
import { sampleAccentColor } from "@/lib/chrome"
import { formatDuration } from "@/lib/gallery"
import type { Rect, RecordingInit } from "@/lib/types"
import "@/index.css"


/** Room for the status next to the recorded area, in CSS pixels. */
const STATUS_SPACE = 44

/** The countdown and the frame around the area. None of it is part of the video. */
function RecordingApp() {
  const [init, setInit] = useState<RecordingInit | null>(null)
  /** Seconds until the recording starts; 0 while it runs. */
  const [phase, setPhase] = useState<number | null>(null)

  useEffect(() => {
    document.documentElement.classList.add("dark")
    // The countdown starts once the page has asked for its data.
    const unlisten = listen<number>("recording-phase", (event) => setPhase(event.payload))
    void unlisten.then(recordingBootstrap).then(setInit)
    return () => void unlisten.then((stop) => stop())
  }, [])

  if (!init || phase === null) return null

  const area = toCssPixels(init.area)
  const recording = phase === 0
  const accent = sampleAccentColor(0, init.intensity, 1)

  return (
    <div className="relative size-full overflow-hidden text-white">
      <div
        className="absolute"
        style={{
          left: area.x,
          top: area.y,
          width: area.width,
          height: area.height,
          // The outline lies outside the area, except where the monitor ends.
          outline: `2px solid ${recording ? "#ef4444" : accent}`,
          outlineOffset: fillsMonitor(area) ? -2 : 0,
          boxShadow: recording ? undefined : "0 0 0 100vmax rgb(0 0 0 / 0.45)",
        }}
      >
        {recording ? null : (
          <div className="flex size-full items-center justify-center">
            <span
              key={phase}
              className="flex size-24 max-h-full max-w-full animate-in items-center justify-center rounded-full bg-black/75 text-5xl font-medium tabular-nums ring-1 ring-white/20 duration-200 zoom-in-75 fade-in-0"
            >
              {phase}
            </span>
          </div>
        )}
      </div>
      <Status init={init} area={area} recording={recording} />
    </div>
  )
}

function Status({
  init,
  area,
  recording,
}: {
  init: RecordingInit
  area: Rect
  recording: boolean
}) {
  const below = window.innerHeight - area.y - area.height >= STATUS_SPACE
  const above = area.y >= STATUS_SPACE
  const top = below
    ? area.y + area.height + 8
    : above
      ? area.y - STATUS_SPACE + 8
      : area.y + area.height - STATUS_SPACE
  return (
    <div
      className="absolute flex h-7 -translate-x-1/2 items-center gap-2 rounded-full bg-black/80 px-3 text-xs whitespace-nowrap ring-1 ring-white/15"
      style={{
        // Stays on the monitor next to a narrow area at its edge.
        left: Math.min(Math.max(area.x + area.width / 2, 110), window.innerWidth - 110),
        top,
      }}
    >
      {recording ? <Elapsed /> : null}
      {init.computerAudio ? <Volume2Icon className="size-3.5" /> : null}
      {init.microphone ? <MicIcon className="size-3.5" /> : null}
      <span className="text-white/75">{recording ? "Esc: stop and save" : "Esc: cancel"}</span>
    </div>
  )
}

function Elapsed() {
  const [startedAt] = useState(() => performance.now())
  const [now, setNow] = useState(startedAt)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <>
      <span className="size-2 rounded-full bg-red-500" />
      <span className="tabular-nums">{formatDuration(now - startedAt)}</span>
    </>
  )
}

function toCssPixels(rect: Rect): Rect {
  const scale = window.devicePixelRatio
  return {
    x: rect.x / scale,
    y: rect.y / scale,
    width: rect.width / scale,
    height: rect.height / scale,
  }
}

function fillsMonitor(area: Rect) {
  return area.x < 2 && area.y < 2 && area.width >= window.innerWidth - 4
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<RecordingApp />)
