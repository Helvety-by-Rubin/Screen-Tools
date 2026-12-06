import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import ReactDOM from "react-dom/client"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { toast } from "sonner"
import {
  ArrowUpRightIcon,
  CropIcon,
  DropletIcon,
  HighlighterIcon,
  MousePointer2Icon,
  ScalingIcon,
  SquareIcon,
  TypeIcon,
  WandSparklesIcon,
  ZoomInIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { Toaster } from "@/components/ui/sonner"
import {
  composeEffects,
  estimateExport,
  getSettings,
  loadEditorImage,
  sampleColor,
  saveEditorExport,
} from "@/lib/api"
import type { AppSettings, ComposeEffects, EffectRegion, Rect } from "@/lib/types"
import "@/index.css"

type Tool =
  | "canvas"
  | "text"
  | "border"
  | "blur"
  | "highlight"
  | "arrow"
  | "magnifier"
  | "crop"
  | "resize"
  | "color"

type Layer =
  | { id: string; type: "text"; x: number; y: number; width: number; height: number; text: string; color: string; size: number; bold: boolean }
  | { id: string; type: "border"; rect: Rect; color: string; thickness: number }
  | { id: string; type: "blur"; rect: Rect }
  | { id: string; type: "highlight"; rect: Rect }
  | { id: string; type: "arrow"; start: Rect; end: Rect; color: string; thickness: number; bowX: number; bowY: number }
  | { id: string; type: "magnifier"; source: Rect; loupe: Rect; zoom: number }

const TOOLS: { id: Tool; label: string; icon: typeof TypeIcon }[] = [
  { id: "canvas", label: "Canvas", icon: MousePointer2Icon },
  { id: "text", label: "Text", icon: TypeIcon },
  { id: "border", label: "Border", icon: SquareIcon },
  { id: "blur", label: "Blur", icon: WandSparklesIcon },
  { id: "highlight", label: "Highlight", icon: HighlighterIcon },
  { id: "arrow", label: "Arrow", icon: ArrowUpRightIcon },
  { id: "magnifier", label: "Magnifier", icon: ZoomInIcon },
  { id: "crop", label: "Crop", icon: CropIcon },
  { id: "resize", label: "Resize", icon: ScalingIcon },
  { id: "color", label: "Color", icon: DropletIcon },
]

function newId() {
  return crypto.randomUUID()
}

function EditorApp() {
  const path = new URLSearchParams(window.location.search).get("path") ?? ""
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [base, setBase] = useState<{ url: string; width: number; height: number } | null>(null)
  const [composedUrl, setComposedUrl] = useState<string | null>(null)
  const [layers, setLayers] = useState<Layer[]>([])
  const [history, setHistory] = useState<Layer[][]>([[]])
  const [historyIndex, setHistoryIndex] = useState(0)
  const [tool, setTool] = useState<Tool>("canvas")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [crop, setCrop] = useState<Rect | null>(null)
  const [scale, setScale] = useState(100)
  const [sampled, setSampled] = useState<string | null>(null)
  const [encodedBytes, setEncodedBytes] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ startX: number; startY: number } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)

  const effects: ComposeEffects = useMemo(() => {
    const editor = settings?.editor
    return {
      blurRegions: layers
        .filter((layer): layer is Extract<Layer, { type: "blur" }> => layer.type === "blur")
        .map((layer) => toRegion(layer.rect, editor?.regionCornerRadius ?? 8, editor?.blurFeather ?? 0)),
      blurRadius: editor?.blurRadius ?? 6,
      blurInvert: editor?.blurInvertMode ?? false,
      highlightRegions: layers
        .filter((layer): layer is Extract<Layer, { type: "highlight" }> => layer.type === "highlight")
        .map((layer) => toRegion(layer.rect, editor?.regionCornerRadius ?? 8, 0)),
      highlightDimPercent: editor?.highlightDimPercent ?? 35,
      highlightInvert: editor?.highlightInvertMode ?? false,
    }
  }, [layers, settings])

  const hasRustEffects =
    effects.blurRegions.length > 0 || effects.highlightRegions.length > 0

  useEffect(() => {
    document.documentElement.classList.add("dark")
    void getSettings().then(setSettings)
    if (!path) {
      return
    }
    void loadEditorImage(path).then((result) => {
      setBase({ url: result.previewDataUrl, width: result.width, height: result.height })
      setComposedUrl(result.previewDataUrl)
    })
  }, [path])

  useEffect(() => {
    if (!path) {
      return
    }
    if (!hasRustEffects) {
      setComposedUrl(null)
      return
    }
    const handle = window.setTimeout(() => {
      void composeEffects(path, effects).then((result) => setComposedUrl(result.previewDataUrl))
    }, 120)
    return () => window.clearTimeout(handle)
  }, [effects, hasRustEffects, path])

  useEffect(() => {
    if (!path || tool !== "resize") {
      return
    }
    const handle = window.setTimeout(() => {
      void estimateExport(path, effects, crop, scale).then(setEncodedBytes)
    }, 280)
    return () => window.clearTimeout(handle)
  }, [crop, effects, path, scale, tool])

  useEffect(() => {
    const image = new Image()
    image.src = composedUrl ?? base?.url ?? ""
    image.onload = () => {
      imageRef.current = image
      paint()
    }
  }, [composedUrl, base, layers, crop, selectedId])

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const image = imageRef.current
    if (!canvas || !image || !base) {
      return
    }
    canvas.width = base.width
    canvas.height = base.height
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      return
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const layer of layers) {
      paintLayer(ctx, layer, image, selectedId === layer.id, settings)
    }
    if (crop) {
      ctx.strokeStyle = "#ffffff"
      ctx.setLineDash([6, 4])
      ctx.strokeRect(crop.x, crop.y, crop.width, crop.height)
      ctx.setLineDash([])
    }
  }, [base, crop, layers, selectedId, settings])

  function commitLayers(next: Layer[]) {
    const nextHistory = [...history.slice(0, historyIndex + 1), next]
    setHistory(nextHistory)
    setHistoryIndex(nextHistory.length - 1)
    setLayers(next)
  }

  function undo() {
    if (historyIndex === 0) {
      return
    }
    const index = historyIndex - 1
    setHistoryIndex(index)
    setLayers(history[index] ?? [])
  }

  function redo() {
    if (historyIndex >= history.length - 1) {
      return
    }
    const index = historyIndex + 1
    setHistoryIndex(index)
    setLayers(history[index] ?? [])
  }

  function pointer(event: React.PointerEvent<HTMLCanvasElement>) {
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

  async function flattenAndSave(copy: boolean, suffix: string) {
    paint()
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    const exportCanvas = document.createElement("canvas")
    const sourceX = crop?.x ?? 0
    const sourceY = crop?.y ?? 0
    const sourceW = crop?.width ?? canvas.width
    const sourceH = crop?.height ?? canvas.height
    const outW = Math.max(1, Math.round((sourceW * scale) / 100))
    const outH = Math.max(1, Math.round((sourceH * scale) / 100))
    exportCanvas.width = outW
    exportCanvas.height = outH
    const ctx = exportCanvas.getContext("2d")
    if (!ctx) {
      return
    }
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(canvas, sourceX, sourceY, sourceW, sourceH, 0, 0, outW, outH)
    const dataUrl = exportCanvas.toDataURL("image/png")
    const output = await saveEditorExport(path, dataUrl, suffix, copy)
    toast.success(`Saved ${output}`)
    await getCurrentWebviewWindow().close()
  }

  const selected = layers.find((layer) => layer.id === selectedId) ?? null

  if (!base || !settings) {
    return <div className="flex min-h-svh items-center justify-center bg-background">Opening editor…</div>
  }

  return (
    <div className="flex h-svh flex-col bg-background">
      <header className="flex items-center gap-2 overflow-x-auto border-b px-3 py-2">
        {TOOLS.map((item) => {
          const Icon = item.icon
          return (
            <Button
              key={item.id}
              size="sm"
              variant={tool === item.id ? "secondary" : "ghost"}
              onClick={() => setTool(item.id)}
            >
              <Icon data-icon="inline-start" />
              {item.label}
            </Button>
          )
        })}
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={undo}>
            Undo
          </Button>
          <Button variant="outline" size="sm" onClick={redo}>
            Redo
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto bg-muted/30 p-4">
          <canvas
            ref={canvasRef}
            className="mx-auto max-w-full bg-black shadow-sm"
            onPointerDown={async (event) => {
              const point = pointer(event)
              if (tool === "color") {
                const hex = await sampleColor(path, effects, Math.floor(point.x), Math.floor(point.y))
                setSampled(hex)
                return
              }
              if (tool === "canvas") {
                const hit = [...layers].reverse().find((layer) => hitTest(layer, point.x, point.y))
                setSelectedId(hit?.id ?? null)
                return
              }
              setDrag({ startX: point.x, startY: point.y })
            }}
            onPointerUp={(event) => {
              if (!drag) {
                return
              }
              const point = pointer(event)
              const rect = normalizeRect(drag.startX, drag.startY, point.x, point.y)
              if (tool === "crop") {
                setCrop(rect)
                setDrag(null)
                return
              }
              const color = settings.editor.primaryColorHex
              const thickness = settings.editor.primaryThickness
              const layer = createLayer(tool, rect, color, thickness, settings)
              if (layer) {
                commitLayers([...layers, layer])
                setSelectedId(layer.id)
              }
              setDrag(null)
            }}
          />
        </div>
        <aside className="flex w-72 flex-col gap-4 overflow-auto border-l p-4">
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Layers</h2>
            {layers.length === 0 ? (
              <p className="text-sm text-muted-foreground">No layers yet.</p>
            ) : null}
            {[...layers].reverse().map((layer) => (
              <button
                key={layer.id}
                type="button"
                className="rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted data-[active=true]:bg-muted"
                data-active={selectedId === layer.id}
                onClick={() => setSelectedId(layer.id)}
              >
                {layer.type}
              </button>
            ))}
            <Button
              variant="outline"
              size="sm"
              disabled={!selected}
              onClick={() => {
                if (!selected) {
                  return
                }
                commitLayers(layers.filter((layer) => layer.id !== selected.id))
                setSelectedId(null)
              }}
            >
              Delete layer
            </Button>
          </section>
          {tool === "text" || selected?.type === "text" ? (
            <label className="flex flex-col gap-1 text-sm">
              Text
              <Input
                value={selected?.type === "text" ? selected.text : ""}
                onChange={(event) => {
                  if (selected?.type !== "text") {
                    return
                  }
                  commitLayers(
                    layers.map((layer) =>
                      layer.id === selected.id && layer.type === "text"
                        ? { ...layer, text: event.target.value }
                        : layer,
                    ),
                  )
                }}
              />
            </label>
          ) : null}
          {tool === "resize" ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm">Scale {scale}%</p>
              <Slider min={10} max={100} value={[scale]} onValueChange={(value) => setScale(firstSliderValue(value, 100))} />
              <p className="text-xs text-muted-foreground">
                {encodedBytes ? `${(encodedBytes / 1024).toFixed(0)} KB encoded` : "Estimating…"}
              </p>
            </div>
          ) : null}
          {tool === "color" ? (
            <p className="font-mono text-sm">{sampled ?? "Click the image to sample"}</p>
          ) : null}
          <div className="mt-auto flex flex-col gap-2">
            <Button onClick={() => void flattenAndSave(true, suffixFor(crop, scale))}>
              Save, copy and close
            </Button>
            <Button variant="outline" onClick={() => void flattenAndSave(false, suffixFor(crop, scale))}>
              Save and close
            </Button>
          </div>
        </aside>
      </div>
      <Toaster />
    </div>
  )
}

function toRegion(rect: Rect, cornerRadius: number, feather: number): EffectRegion {
  return { ...rect, cornerRadius, feather }
}

function normalizeRect(x0: number, y0: number, x1: number, y1: number): Rect {
  return {
    x: Math.round(Math.min(x0, x1)),
    y: Math.round(Math.min(y0, y1)),
    width: Math.round(Math.abs(x1 - x0)),
    height: Math.round(Math.abs(y1 - y0)),
  }
}

function createLayer(
  tool: Tool,
  rect: Rect,
  color: string,
  thickness: number,
  settings: AppSettings,
): Layer | null {
  switch (tool) {
    case "text":
      return {
        id: newId(),
        type: "text",
        x: rect.x,
        y: rect.y,
        width: Math.max(rect.width, 380),
        height: Math.max(rect.height, 100),
        text: "Text",
        color,
        size: settings.editor.textSize,
        bold: settings.editor.textBoldEnabled,
      }
    case "border":
      return { id: newId(), type: "border", rect, color, thickness }
    case "blur":
      return { id: newId(), type: "blur", rect }
    case "highlight":
      return { id: newId(), type: "highlight", rect }
    case "arrow":
      return {
        id: newId(),
        type: "arrow",
        start: { x: rect.x, y: rect.y, width: 0, height: 0 },
        end: { x: rect.x + rect.width, y: rect.y + rect.height, width: 0, height: 0 },
        color,
        thickness,
        bowX: rect.x + rect.width / 2,
        bowY: rect.y + rect.height / 2,
      }
    case "magnifier":
      return {
        id: newId(),
        type: "magnifier",
        source: rect,
        loupe: { x: rect.x + rect.width + 24, y: rect.y, width: rect.width * 2, height: rect.height * 2 },
        zoom: settings.editor.magnifierZoom,
      }
    case "canvas":
    case "crop":
    case "resize":
    case "color":
      return null
    default: {
      const exhaustive: never = tool
      return exhaustive
    }
  }
}

function hitTest(layer: Layer, x: number, y: number) {
  switch (layer.type) {
    case "text":
      return x >= layer.x && y >= layer.y && x <= layer.x + layer.width && y <= layer.y + layer.height
    case "border":
    case "blur":
    case "highlight":
      return contains(layer.rect, x, y)
    case "arrow":
      return dist(layer.start.x, layer.start.y, x, y) < 24 || dist(layer.end.x, layer.end.y, x, y) < 24
    case "magnifier":
      return contains(layer.source, x, y) || contains(layer.loupe, x, y)
    default: {
      const exhaustive: never = layer
      return exhaustive
    }
  }
}

function contains(rect: Rect, x: number, y: number) {
  return x >= rect.x && y >= rect.y && x <= rect.x + rect.width && y <= rect.y + rect.height
}

function dist(x0: number, y0: number, x1: number, y1: number) {
  return Math.hypot(x1 - x0, y1 - y0)
}

function paintLayer(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  image: HTMLImageElement,
  selected: boolean,
  settings: AppSettings | null,
) {
  ctx.save()
  if (layer.type === "text") {
    ctx.fillStyle = layer.color
    ctx.font = `${layer.bold ? "700" : "400"} ${layer.size}px "Geist Variable", sans-serif`
    ctx.fillText(layer.text, layer.x, layer.y + layer.size)
  }
  if (layer.type === "border") {
    ctx.strokeStyle = layer.color
    ctx.lineWidth = layer.thickness
    ctx.strokeRect(layer.rect.x, layer.rect.y, layer.rect.width, layer.rect.height)
  }
  if (layer.type === "arrow") {
    ctx.strokeStyle = layer.color
    ctx.fillStyle = layer.color
    ctx.lineWidth = layer.thickness
    ctx.beginPath()
    ctx.moveTo(layer.start.x, layer.start.y)
    ctx.quadraticCurveTo(layer.bowX, layer.bowY, layer.end.x, layer.end.y)
    ctx.stroke()
    const angle = Math.atan2(layer.end.y - layer.bowY, layer.end.x - layer.bowX)
    ctx.beginPath()
    ctx.moveTo(layer.end.x, layer.end.y)
    ctx.lineTo(layer.end.x - 18 * Math.cos(angle - 0.4), layer.end.y - 18 * Math.sin(angle - 0.4))
    ctx.lineTo(layer.end.x - 18 * Math.cos(angle + 0.4), layer.end.y - 18 * Math.sin(angle + 0.4))
    ctx.closePath()
    ctx.fill()
  }
  if (layer.type === "magnifier") {
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(
      image,
      layer.source.x,
      layer.source.y,
      layer.source.width,
      layer.source.height,
      layer.loupe.x,
      layer.loupe.y,
      layer.loupe.width,
      layer.loupe.height,
    )
    ctx.strokeStyle = settings?.editor.primaryColorHex ?? "#ff4d8d"
    ctx.strokeRect(layer.source.x, layer.source.y, layer.source.width, layer.source.height)
    ctx.strokeRect(layer.loupe.x, layer.loupe.y, layer.loupe.width, layer.loupe.height)
  }
  if (selected && layer.type !== "arrow") {
    ctx.strokeStyle = "#ffffff"
    ctx.setLineDash([4, 3])
    const bounds = boundsOf(layer)
    ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height)
  }
  ctx.restore()
}

function boundsOf(layer: Layer): Rect {
  switch (layer.type) {
    case "text":
      return { x: layer.x, y: layer.y, width: layer.width, height: layer.height }
    case "border":
    case "blur":
    case "highlight":
      return layer.rect
    case "arrow":
      return {
        x: Math.min(layer.start.x, layer.end.x),
        y: Math.min(layer.start.y, layer.end.y),
        width: Math.abs(layer.end.x - layer.start.x),
        height: Math.abs(layer.end.y - layer.start.y),
      }
    case "magnifier":
      return layer.loupe
    default: {
      const exhaustive: never = layer
      return exhaustive
    }
  }
}

function firstSliderValue(value: number | readonly number[], fallback: number) {
  if (typeof value === "number") {
    return value
  }
  return value[0] ?? fallback
}

function suffixFor(crop: Rect | null, scale: number) {
  if (crop && scale < 100) {
    return "_crop_resized"
  }
  if (crop) {
    return "_crop"
  }
  if (scale < 100) {
    return "_resized"
  }
  return "_edited"
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<EditorApp />)
