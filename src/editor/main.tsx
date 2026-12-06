import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import ReactDOM from "react-dom/client"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { toast } from "sonner"
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CropIcon,
  DropletIcon,
  HighlighterIcon,
  MinusIcon,
  MousePointer2Icon,
  PlusIcon,
  ScalingIcon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  WandSparklesIcon,
  ZoomInIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { ScrollArea, ScrollAreaContent } from "@/components/ui/scroll-area"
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
  { id: "canvas", label: "Select", icon: MousePointer2Icon },
  { id: "text", label: "Text", icon: TypeIcon },
  { id: "arrow", label: "Arrow", icon: ArrowUpRightIcon },
  { id: "border", label: "Border", icon: SquareIcon },
  { id: "highlight", label: "Highlight", icon: HighlighterIcon },
  { id: "blur", label: "Blur", icon: WandSparklesIcon },
  { id: "magnifier", label: "Magnifier", icon: ZoomInIcon },
  { id: "crop", label: "Crop", icon: CropIcon },
  { id: "resize", label: "Resize", icon: ScalingIcon },
  { id: "color", label: "Color", icon: DropletIcon },
]

const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
const ZOOM_STEP = 1.25
const WHEEL_ZOOM_STEP = 1.1
const MIN_DRAG_SIZE = 4
const SELECTION_OFFSET = 6
const REFERENCE_LONG_EDGE = 1920
const FONT_SIZE_MIN = 18
const FONT_SIZE_MAX = 128
const STROKE_WIDTH_MIN = 2
const STROKE_WIDTH_MAX = 100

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
  const [move, setMove] = useState<{
    id: string
    startX: number
    startY: number
    origin: Layer
    moved: boolean
  } | null>(null)
  const [editingTextId, setEditingTextId] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const layersRef = useRef<Layer[]>(layers)
  const movedLayersRef = useRef<Layer[] | null>(null)

  useEffect(() => {
    layersRef.current = layers
  }, [layers])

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

  useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface) {
      return
    }
    setViewport({ width: surface.clientWidth, height: surface.clientHeight })
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setViewport({ width: entry.contentRect.width, height: entry.contentRect.height })
      }
    })
    observer.observe(surface)
    return () => observer.disconnect()
  }, [base, settings])

  const zoomBy = useCallback((factor: number) => {
    setZoom((current) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current * factor)))
  }, [])

  // Shift+wheel zooms; a plain wheel keeps scrolling the zoomed image.
  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) {
      return
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey) {
        return
      }
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX
      if (delta === 0) {
        return
      }
      event.preventDefault()
      zoomBy(delta < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP)
    }
    surface.addEventListener("wheel", onWheel, { passive: false })
    return () => surface.removeEventListener("wheel", onWheel)
  }, [base, settings, zoomBy])

  // Keep the zoomed image centered on the canvas area.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2
  }, [zoom])

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const image = imageRef.current
    if (!canvas || !image || !base) {
      return
    }
    if (canvas.width !== base.width) {
      canvas.width = base.width
    }
    if (canvas.height !== base.height) {
      canvas.height = base.height
    }
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      return
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const layer of layers) {
      paintLayer(ctx, layer, image, settings)
    }
    const selectedLayer = layers.find((layer) => layer.id === selectedId)
    if (selectedLayer) {
      paintSelection(ctx, selectedLayer)
    }
    if (crop) {
      ctx.strokeStyle = "#ffffff"
      ctx.setLineDash([6, 4])
      ctx.strokeRect(crop.x, crop.y, crop.width, crop.height)
      ctx.setLineDash([])
    }
  }, [base, crop, layers, selectedId, settings])

  const paintRef = useRef(paint)
  useEffect(() => {
    paintRef.current = paint
  }, [paint])

  useEffect(() => {
    const image = new Image()
    image.src = composedUrl ?? base?.url ?? ""
    image.onload = () => {
      imageRef.current = image
      paintRef.current()
    }
  }, [composedUrl, base])

  useEffect(() => {
    if (imageRef.current) {
      paint()
    }
  }, [paint])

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

  function deleteLayer(id: string) {
    commitLayers(layers.filter((layer) => layer.id !== id))
    if (selectedId === id) {
      setSelectedId(null)
    }
  }

  function moveLayer(id: string, delta: number) {
    const index = layers.findIndex((layer) => layer.id === id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= layers.length) {
      return
    }
    const next = [...layers]
    const [layer] = next.splice(index, 1)
    if (!layer) {
      return
    }
    next.splice(target, 0, layer)
    commitLayers(next)
  }

  function commitText(id: string, text: string) {
    setEditingTextId(null)
    const layer = layers.find((item) => item.id === id)
    if (!layer || layer.type !== "text" || text === layer.text) {
      return
    }
    if (!text.trim()) {
      deleteLayer(id)
      return
    }
    commitLayers(
      layers.map((item) =>
        item.id === id && item.type === "text" ? { ...item, text } : item,
      ),
    )
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault()
        if (event.shiftKey) {
          redo()
        } else {
          undo()
        }
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault()
        redo()
        return
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault()
        deleteLayer(selectedId)
        return
      }
      if (event.key === "Escape") {
        setSelectedId(null)
        setCrop(null)
        setDrag(null)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [history, historyIndex, layers, selectedId])

  function pointer(event: { clientX: number; clientY: number }) {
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
    const image = imageRef.current
    if (!base || !image) {
      return
    }
    const flatCanvas = document.createElement("canvas")
    flatCanvas.width = base.width
    flatCanvas.height = base.height
    const flat = flatCanvas.getContext("2d")
    if (!flat) {
      return
    }
    flat.drawImage(image, 0, 0, flatCanvas.width, flatCanvas.height)
    for (const layer of layers) {
      paintLayer(flat, layer, image, settings)
    }
    const sourceX = crop?.x ?? 0
    const sourceY = crop?.y ?? 0
    const sourceW = crop?.width ?? flatCanvas.width
    const sourceH = crop?.height ?? flatCanvas.height
    const outW = Math.max(1, Math.round((sourceW * scale) / 100))
    const outH = Math.max(1, Math.round((sourceH * scale) / 100))
    const exportCanvas = document.createElement("canvas")
    exportCanvas.width = outW
    exportCanvas.height = outH
    const ctx = exportCanvas.getContext("2d")
    if (!ctx) {
      return
    }
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(flatCanvas, sourceX, sourceY, sourceW, sourceH, 0, 0, outW, outH)
    try {
      const dataUrl = exportCanvas.toDataURL("image/png")
      const output = await saveEditorExport(path, dataUrl, suffix, copy)
      toast.success(`Saved ${output}`)
      await getCurrentWebviewWindow().close()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the image")
    }
  }

  const editingText =
    layers.find(
      (layer): layer is Extract<Layer, { type: "text" }> =>
        layer.id === editingTextId && layer.type === "text",
    ) ?? null

  // Contain the image in the canvas area so it always fills 99% of the
  // limiting dimension (height for portraits, width for landscapes).
  const fitted = useMemo(() => {
    if (!base || !viewport || viewport.width <= 0 || viewport.height <= 0) {
      return null
    }
    const fit = Math.min(
      (viewport.width * 0.99) / base.width,
      (viewport.height * 0.99) / base.height,
    )
    return {
      width: Math.max(1, Math.round(base.width * fit)),
      height: Math.max(1, Math.round(base.height * fit)),
    }
  }, [base, viewport])

  const display = fitted
    ? { width: fitted.width * zoom, height: fitted.height * zoom }
    : null
  const contentSize =
    display && viewport
      ? {
          width: Math.max(display.width, viewport.width),
          height: Math.max(display.height, viewport.height),
        }
      : undefined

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
              aria-pressed={tool === item.id}
              onClick={() => setTool(item.id)}
            >
              <Icon data-icon="inline-start" />
              {item.label}
            </Button>
          )
        })}
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-border p-0.5">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Zoom out"
              title="Zoom out (Shift+scroll)"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => zoomBy(1 / ZOOM_STEP)}
            >
              <MinusIcon />
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="min-w-12 tabular-nums"
              title="Reset zoom to fit"
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Zoom in"
              title="Zoom in (Shift+scroll)"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => zoomBy(ZOOM_STEP)}
            >
              <PlusIcon />
            </Button>
          </div>
          <Button variant="outline" size="sm" onClick={undo}>
            Undo
          </Button>
          <Button variant="outline" size="sm" onClick={redo}>
            Redo
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <ScrollArea
          ref={surfaceRef}
          viewportRef={viewportRef}
          className="min-w-0 flex-1 bg-muted/30"
        >
          <ScrollAreaContent
            className="flex items-center justify-center"
            style={contentSize}
          >
            <div className="relative shrink-0" style={display ?? undefined}>
              <canvas
                ref={canvasRef}
                className="block size-full bg-black shadow-sm"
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
                    setEditingTextId(null)
                    setMove(
                      hit
                        ? { id: hit.id, startX: point.x, startY: point.y, origin: hit, moved: false }
                        : null,
                    )
                    if (hit) {
                      event.currentTarget.setPointerCapture(event.pointerId)
                    }
                    return
                  }
                  setEditingTextId(null)
                  setDrag({ startX: point.x, startY: point.y })
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerMove={(event) => {
                  if (!move) {
                    return
                  }
                  const point = pointer(event)
                  const dx = point.x - move.startX
                  const dy = point.y - move.startY
                  if (!move.moved && Math.hypot(dx, dy) < 1) {
                    return
                  }
                  const next = layersRef.current.map((layer) =>
                    layer.id === move.id ? translateLayer(move.origin, dx, dy) : layer,
                  )
                  movedLayersRef.current = next
                  setLayers(next)
                  if (!move.moved) {
                    setMove({ ...move, moved: true })
                  }
                }}
                onPointerUp={(event) => {
                  if (move) {
                    if (move.moved && movedLayersRef.current) {
                      commitLayers(movedLayersRef.current)
                    }
                    movedLayersRef.current = null
                    setMove(null)
                    setSelectedId(move.id)
                    return
                  }
                  if (!drag) {
                    return
                  }
                  const point = pointer(event)
                  const rect = normalizeRect(drag.startX, drag.startY, point.x, point.y)
                  const tooSmall =
                    tool === "arrow"
                      ? Math.hypot(rect.width, rect.height) < MIN_DRAG_SIZE
                      : rect.width < MIN_DRAG_SIZE || rect.height < MIN_DRAG_SIZE
                  if (tool === "crop") {
                    if (!tooSmall) {
                      setCrop(rect)
                    }
                    setDrag(null)
                    return
                  }
                  if (tool !== "text" && tooSmall) {
                    setDrag(null)
                    return
                  }
                  const color = settings.editor.primaryColorHex
                  const thickness = settings.editor.primaryThickness
                  const layer = createLayer(
                    tool,
                    rect,
                    color,
                    thickness,
                    settings,
                    base.width,
                    base.height,
                  )
                  if (layer) {
                    commitLayers([...layers, layer])
                    setSelectedId(layer.id)
                    setTool("canvas")
                    if (layer.type === "text") {
                      setEditingTextId(layer.id)
                    }
                  }
                  setDrag(null)
                }}
                onDoubleClick={(event) => {
                  const point = pointer(event)
                  const hit = [...layers]
                    .reverse()
                    .find((layer) => layer.type === "text" && hitTest(layer, point.x, point.y))
                  if (hit) {
                    setSelectedId(hit.id)
                    setEditingTextId(hit.id)
                  }
                }}
              />
              {editingText ? (
                <InlineTextEditor
                  key={editingText.id}
                  layer={editingText}
                  scale={display ? display.width / base.width : 1}
                  canvasWidth={display?.width ?? 0}
                  canvasHeight={display?.height ?? 0}
                  onCommit={(text) => commitText(editingText.id, text)}
                  onCancel={() => setEditingTextId(null)}
                />
              ) : null}
            </div>
          </ScrollAreaContent>
        </ScrollArea>
        <aside className="flex w-72 flex-col gap-4 overflow-auto border-l p-4">
          <section className="flex flex-col gap-2">
            <div>
              <h2 className="text-sm font-semibold">Layers</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Reorder, select, or remove annotations. Double-click text on the image to edit it.
              </p>
            </div>
            {layers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No layers yet. Draw with a tool to add one.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {[...layers].reverse().map((layer) => {
                  const index = layers.findIndex((item) => item.id === layer.id)
                  return (
                    <li key={layer.id}>
                      <div
                        className="flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-muted data-[active=true]:bg-muted"
                        data-active={selectedId === layer.id}
                      >
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                          onClick={() => setSelectedId(layer.id)}
                        >
                          {layerIcon(layer.type)}
                          <span className="truncate">{layerLabel(layer)}</span>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Move layer up"
                            disabled={index >= layers.length - 1}
                            onClick={() => moveLayer(layer.id, 1)}
                          >
                            <ChevronUpIcon />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Move layer down"
                            disabled={index <= 0}
                            onClick={() => moveLayer(layer.id, -1)}
                          >
                            <ChevronDownIcon />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Delete layer"
                            onClick={() => deleteLayer(layer.id)}
                          >
                            <Trash2Icon />
                          </Button>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
          {tool === "crop" || crop ? (
            <div className="flex flex-col gap-2 text-sm">
              {tool === "crop" ? (
                <p className="text-muted-foreground">
                  Drag on the image to set the crop. It is applied when you save.
                </p>
              ) : null}
              {crop ? (
                <>
                  <p className="font-mono text-xs">
                    {crop.width} × {crop.height} px
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setCrop(null)}>
                    Clear crop
                  </Button>
                </>
              ) : null}
            </div>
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

function imageScale(width: number, height: number) {
  const longEdge = Math.max(width, height)
  return longEdge > 0 ? longEdge / REFERENCE_LONG_EDGE : 1
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function createLayer(
  tool: Tool,
  rect: Rect,
  color: string,
  thickness: number,
  settings: AppSettings,
  imageWidth: number,
  imageHeight: number,
): Layer | null {
  const scale = imageScale(imageWidth, imageHeight)
  const fontSize = Math.round(clamp(settings.editor.textSize * scale, FONT_SIZE_MIN, FONT_SIZE_MAX))
  const strokeWidth = Math.round(
    clamp(thickness * scale, STROKE_WIDTH_MIN, STROKE_WIDTH_MAX),
  )

  switch (tool) {
    case "text": {
      const maxWidth = Math.max(120, imageWidth - rect.x)
      const maxHeight = Math.max(40, imageHeight - rect.y)
      return {
        id: newId(),
        type: "text",
        x: rect.x,
        y: rect.y,
        width: Math.round(clamp(Math.max(rect.width, fontSize * 10), 120, maxWidth)),
        height: Math.round(clamp(Math.max(rect.height, fontSize * 1.6), 40, maxHeight)),
        text: "Text",
        color,
        size: fontSize,
        bold: settings.editor.textBoldEnabled,
      }
    }
    case "border":
      return { id: newId(), type: "border", rect, color, thickness: strokeWidth }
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
        thickness: strokeWidth,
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
  settings: AppSettings | null,
) {
  ctx.save()
  if (layer.type === "text") {
    ctx.fillStyle = layer.color
    ctx.font = `${layer.bold ? "700" : "400"} ${layer.size}px "Geist Variable", sans-serif`
    ctx.textBaseline = "top"
    const lineHeight = layer.size * 1.2
    layer.text.split("\n").forEach((line, index) => {
      ctx.fillText(line, layer.x, layer.y + index * lineHeight)
    })
  }
  if (layer.type === "border") {
    const radius = Math.max(
      0,
      Math.min(
        settings?.editor.regionCornerRadius ?? 8,
        layer.rect.width / 2,
        layer.rect.height / 2,
      ),
    )
    ctx.strokeStyle = layer.color
    ctx.lineWidth = layer.thickness
    ctx.beginPath()
    ctx.roundRect(layer.rect.x, layer.rect.y, layer.rect.width, layer.rect.height, radius)
    ctx.stroke()
  }
  if (layer.type === "arrow") {
    ctx.strokeStyle = layer.color
    ctx.fillStyle = layer.color
    ctx.lineWidth = layer.thickness
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.beginPath()
    ctx.moveTo(layer.start.x, layer.start.y)
    ctx.quadraticCurveTo(layer.bowX, layer.bowY, layer.end.x, layer.end.y)
    ctx.stroke()
    const angle = Math.atan2(layer.end.y - layer.start.y, layer.end.x - layer.start.x)
    const head = Math.max(14, layer.thickness * 4)
    ctx.beginPath()
    ctx.moveTo(layer.end.x, layer.end.y)
    ctx.lineTo(layer.end.x - head * Math.cos(angle - 0.4), layer.end.y - head * Math.sin(angle - 0.4))
    ctx.lineTo(layer.end.x - head * Math.cos(angle + 0.4), layer.end.y - head * Math.sin(angle + 0.4))
    ctx.closePath()
    ctx.fill()
  }
  if (layer.type === "magnifier") {
    const { source, loupe } = layer
    const circle = (settings?.editor.magnifierShape ?? "Circle") !== "Square"
    const radius = Math.min(loupe.width, loupe.height) / 2
    const centerX = loupe.x + loupe.width / 2
    const centerY = loupe.y + loupe.height / 2
    const loupePath = () => {
      ctx.beginPath()
      if (circle) {
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2)
      } else {
        ctx.roundRect(loupe.x, loupe.y, loupe.width, loupe.height, 12)
      }
    }
    ctx.save()
    loupePath()
    ctx.clip()
    ctx.drawImage(
      image,
      source.x,
      source.y,
      source.width,
      source.height,
      loupe.x,
      loupe.y,
      loupe.width,
      loupe.height,
    )
    ctx.restore()
    ctx.strokeStyle = settings?.editor.primaryColorHex ?? "#FF0066"
    ctx.lineWidth = 3
    loupePath()
    ctx.stroke()
    ctx.lineWidth = 2
    ctx.strokeRect(source.x, source.y, source.width, source.height)
  }
  ctx.restore()
}

function paintSelection(ctx: CanvasRenderingContext2D, layer: Layer) {
  const bounds = boundsOf(layer)
  const width = Math.max(bounds.width, 1)
  const height = Math.max(bounds.height, 1)
  const x = bounds.x - SELECTION_OFFSET
  const y = bounds.y - SELECTION_OFFSET
  ctx.save()
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)"
  ctx.lineWidth = 3
  ctx.strokeRect(x, y, width + SELECTION_OFFSET * 2, height + SELECTION_OFFSET * 2)
  ctx.strokeStyle = "#ffffff"
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 3])
  ctx.strokeRect(x, y, width + SELECTION_OFFSET * 2, height + SELECTION_OFFSET * 2)
  ctx.restore()
}

function layerIcon(type: Layer["type"]) {
  switch (type) {
    case "text":
      return <TypeIcon className="size-4 shrink-0" />
    case "border":
      return <SquareIcon className="size-4 shrink-0" />
    case "blur":
      return <WandSparklesIcon className="size-4 shrink-0" />
    case "highlight":
      return <HighlighterIcon className="size-4 shrink-0" />
    case "arrow":
      return <ArrowUpRightIcon className="size-4 shrink-0" />
    case "magnifier":
      return <ZoomInIcon className="size-4 shrink-0" />
    default: {
      const exhaustive: never = type
      return exhaustive
    }
  }
}

function layerLabel(layer: Layer) {
  switch (layer.type) {
    case "text": {
      const preview = layer.text.length > 16 ? `${layer.text.slice(0, 16)}…` : layer.text
      return `Text: "${preview}"`
    }
    case "border":
      return "Border"
    case "blur":
      return "Blur"
    case "highlight":
      return "Highlight"
    case "arrow":
      return "Arrow"
    case "magnifier":
      return "Magnifier"
    default: {
      const exhaustive: never = layer
      return exhaustive
    }
  }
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

function shiftRect(rect: Rect, dx: number, dy: number): Rect {
  return { ...rect, x: rect.x + dx, y: rect.y + dy }
}

function translateLayer(layer: Layer, dx: number, dy: number): Layer {
  switch (layer.type) {
    case "text":
      return { ...layer, x: layer.x + dx, y: layer.y + dy }
    case "border":
    case "blur":
    case "highlight":
      return { ...layer, rect: shiftRect(layer.rect, dx, dy) }
    case "arrow":
      return {
        ...layer,
        start: shiftRect(layer.start, dx, dy),
        end: shiftRect(layer.end, dx, dy),
        bowX: layer.bowX + dx,
        bowY: layer.bowY + dy,
      }
    case "magnifier":
      return {
        ...layer,
        source: shiftRect(layer.source, dx, dy),
        loupe: shiftRect(layer.loupe, dx, dy),
      }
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

function InlineTextEditor({
  layer,
  scale,
  canvasWidth,
  canvasHeight,
  onCommit,
  onCancel,
}: {
  layer: Extract<Layer, { type: "text" }>
  scale: number
  canvasWidth: number
  canvasHeight: number
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const cancelled = useRef(false)

  useEffect(() => {
    const textarea = ref.current
    if (!textarea) {
      return
    }
    textarea.focus()
    textarea.select()
  }, [])

  return (
    <textarea
      ref={ref}
      defaultValue={layer.text}
      spellCheck={false}
      className="absolute z-10 resize-none overflow-hidden rounded border border-ring bg-background px-1 py-0.5 shadow-sm outline-none"
      style={{
        left: layer.x * scale,
        top: layer.y * scale,
        width: Math.max(120, Math.min(layer.width * scale, canvasWidth - layer.x * scale)),
        height: Math.max(32, Math.min(layer.height * scale, canvasHeight - layer.y * scale)),
        fontSize: layer.size * scale,
        lineHeight: 1.2,
        fontWeight: layer.bold ? 700 : 400,
        fontFamily: '"Geist Variable", sans-serif',
        color: layer.color,
      }}
      onBlur={(event) => {
        if (!cancelled.current) {
          onCommit(event.target.value)
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          cancelled.current = true
          onCancel()
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<EditorApp />)
