import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import ReactDOM from "react-dom/client"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { toast } from "sonner"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Toaster } from "@/components/ui/sonner"
import {
  copyText,
  errorMessage,
  getSettings,
  loadEditorImage,
  copyEditorImage,
  saveEditorExport,
  saveEditorSettings,
} from "@/lib/api"
import type { EditorUiSettings, Rect } from "@/lib/types"
import "@/index.css"

import { EditorToolbar } from "./components/editor-toolbar"
import { InlineTextEditor } from "./components/inline-text-editor"
import { InspectorPanel } from "./components/inspector-panel"
import { renderComposedBase } from "./effects-renderer"
import {
  applyHandleResizeToLayer,
  arrowChordMid,
  clamp,
  clampPointToImage,
  clampRectToImage,
  createLoupeFromSource,
  cursorForHandle,
  hitTestLayer,
  hitTestLayerHandle,
  hitTestMagnifierPart,
  hitTestRectHandles,
  normalizeRect,
  normalizeSquareRect,
  resizeRectByHandle,
  translateLayer,
} from "./geometry"
import { renderVectorLayers } from "./layer-renderer"
import { renderEditorOverlay, type ColorLoupeState, type DragPreview } from "./overlay-renderer"
import {
  EDITOR_LIMITS,
  normalizeArrowStyle,
  normalizeHexColor,
  normalizeMagnifierShape,
  type ActiveHandle,
  type CropAspectPreset,
  type EditorTool,
  type Layer,
  type MagnifierPart,
  type Point,
  type SampledColor,
  type SaveOptions,
} from "./types"

type BaseImage = {
  url: string
  width: number
  height: number
  element: HTMLImageElement
}

type PointerInteraction =
  | { kind: "pan"; startClientX: number; startClientY: number; scrollLeft: number; scrollTop: number }
  | { kind: "draw"; tool: EditorTool; start: Point; current: Point }
  | {
      kind: "move"
      layerId: string
      origin: Layer
      start: Point
      magnifierPart?: MagnifierPart
      moved: boolean
    }
  | {
      kind: "resize-layer"
      layerId: string
      origin: Layer
      handle: ActiveHandle
      start: Point
      moved: boolean
    }
  | {
      kind: "resize-crop"
      origin: Rect
      handle: Extract<ActiveHandle, { kind: "crop" }>["handle"]
      start: Point
      moved: boolean
    }

/** Everything undo restores and an export contains. */
type EditorSnapshot = {
  layers: Layer[]
  crop: Rect | null
  scale: number
}

const INITIAL_SNAPSHOT: EditorSnapshot = { layers: [], crop: null, scale: 100 }

/** Changes of the same value closer together than this share one undo step (sliders, Alt+scroll). */
const UNDO_WINDOW_MS = 800

const REFERENCE_LONG_EDGE = 1920

/** Free space around the image, both sides together. */
const CANVAS_MARGIN = 48

function newId(): string {
  return crypto.randomUUID()
}

function aspectRatioValue(preset: CropAspectPreset): number | null {
  switch (preset) {
    case "16:9":
      return 16 / 9
    case "4:3":
      return 4 / 3
    case "1:1":
      return 1
    case "free":
      return null
  }
}

function buildCropRect(start: Point, current: Point, preset: CropAspectPreset, maxW: number, maxH: number): Rect {
  const ratio = aspectRatioValue(preset)
  if (!ratio) {
    const raw = normalizeRect(start.x, start.y, current.x, current.y)
    return {
      x: clamp(raw.x, 0, maxW),
      y: clamp(raw.y, 0, maxH),
      width: Math.min(raw.width, maxW - clamp(raw.x, 0, maxW)),
      height: Math.min(raw.height, maxH - clamp(raw.y, 0, maxH)),
    }
  }
  const dx = current.x - start.x
  const dy = current.y - start.y
  const absW = Math.abs(dx)
  const absH = Math.abs(dy)
  let width = absW
  let height = absW / ratio
  if (height > absH && absH > 0) {
    height = absH
    width = absH * ratio
  }
  const endX = start.x + (dx >= 0 ? width : -width)
  const endY = start.y + (dy >= 0 ? height : -height)
  const raw = normalizeRect(start.x, start.y, clamp(endX, 0, maxW), clamp(endY, 0, maxH))
  return raw
}

function buildLayerFromDrag(
  tool: EditorTool,
  start: Point,
  current: Point,
  settings: EditorUiSettings,
  imageWidth: number,
  imageHeight: number,
): Layer | null {
  const scaleFactor = Math.max(imageWidth, imageHeight) / REFERENCE_LONG_EDGE
  const color = normalizeHexColor(settings.primaryColorHex, "#FF0066")
  const thickness = Math.round(
    clamp(
      settings.primaryThickness * Math.max(0.75, scaleFactor),
      EDITOR_LIMITS.thicknessMin,
      EDITOR_LIMITS.thicknessMax,
    ),
  )

  switch (tool) {
    case "text": {
      const rect = normalizeRect(start.x, start.y, current.x, current.y)
      const fontSize = Math.round(
        clamp(
          settings.textSize * Math.max(0.75, scaleFactor),
          EDITOR_LIMITS.fontSizeMin,
          EDITOR_LIMITS.fontSizeMax,
        ),
      )
      const defaultWrap = Math.round(clamp(fontSize * 12, 160, Math.max(160, imageWidth - rect.x)))
      const wrapWidth =
        rect.width >= 48
          ? Math.round(clamp(rect.width, 48, Math.max(48, imageWidth - rect.x)))
          : defaultWrap
      return {
        id: newId(),
        visible: true,
        type: "text",
        x: Math.round(clamp(rect.x, 0, Math.max(0, imageWidth - 48))),
        y: Math.round(clamp(rect.y, 0, Math.max(0, imageHeight - fontSize))),
        wrapWidth,
        text: "Text",
        color,
        fontFamily: settings.textFont || "Geist Variable",
        size: fontSize,
        bold: settings.textBoldEnabled,
        italic: settings.textItalicEnabled,
        hasBorder: settings.textBorderEnabled,
        borderColor: normalizeHexColor(settings.textBorderColorHex, "#FFFFFF"),
        borderThickness: settings.textBorderThickness,
        hasShadow: settings.textShadowEnabled,
      }
    }
    case "border": {
      const rect = clampRectToImage(
        normalizeRect(start.x, start.y, current.x, current.y),
        imageWidth,
        imageHeight,
        EDITOR_LIMITS.minDragSize,
      )
      return {
        id: newId(),
        visible: true,
        type: "border",
        rect,
        color,
        thickness,
        cornerRadius: settings.regionCornerRadius,
        hasShadow: settings.borderShadowEnabled,
      }
    }
    case "blur": {
      const rect = clampRectToImage(
        normalizeRect(start.x, start.y, current.x, current.y),
        imageWidth,
        imageHeight,
        EDITOR_LIMITS.minDragSize,
      )
      return {
        id: newId(),
        visible: true,
        type: "blur",
        rect,
        radius: settings.blurRadius,
        feather: settings.blurFeather,
        cornerRadius: settings.regionCornerRadius,
      }
    }
    case "highlight": {
      const rect = clampRectToImage(
        normalizeRect(start.x, start.y, current.x, current.y),
        imageWidth,
        imageHeight,
        EDITOR_LIMITS.minDragSize,
      )
      return {
        id: newId(),
        visible: true,
        type: "highlight",
        rect,
        cornerRadius: settings.regionCornerRadius,
      }
    }
    case "arrow": {
      // The head (end) points at the first click; dragging pulls out the tail (start).
      const p0 = clampPointToImage(current, imageWidth, imageHeight)
      const p1 = clampPointToImage(start, imageWidth, imageHeight)
      return {
        id: newId(),
        visible: true,
        type: "arrow",
        startX: p0.x,
        startY: p0.y,
        endX: p1.x,
        endY: p1.y,
        midX: (p0.x + p1.x) * 0.5,
        midY: (p0.y + p1.y) * 0.5,
        color,
        thickness,
        formStyle: normalizeArrowStyle(settings.arrowFormStyle),
        hasBorder: settings.arrowBorderEnabled,
        borderColor: normalizeHexColor(settings.arrowBorderColorHex, "#000000"),
        borderThickness: settings.arrowBorderThickness,
        hasShadow: settings.arrowShadowEnabled,
      }
    }
    case "magnifier": {
      const shape = normalizeMagnifierShape(settings.magnifierShape)
      const rawSource =
        shape === "Circle"
          ? normalizeSquareRect(start.x, start.y, current.x, current.y)
          : normalizeRect(start.x, start.y, current.x, current.y)
      const source = clampRectToImage(rawSource, imageWidth, imageHeight, EDITOR_LIMITS.minRegionSize)
      const zoom = clamp(
        settings.magnifierZoom || 2,
        EDITOR_LIMITS.magnifierZoomMin,
        EDITOR_LIMITS.magnifierZoomMax,
      )
      const loupe = createLoupeFromSource(source, zoom, imageWidth, imageHeight)
      return {
        id: newId(),
        visible: true,
        type: "magnifier",
        source,
        loupe,
        shape,
        zoom,
        color,
        thickness,
        hasShadow: settings.magnifierShadowEnabled,
      }
    }
    default:
      return null
  }
}

function suffixFor(crop: Rect | null, scale: number): string {
  if (crop && scale < 100) return "_crop_resized"
  if (crop) return "_crop"
  if (scale < 100) return "_resized"
  return "_edited"
}

function toHex(r: number, g: number, b: number): string {
  const hex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase()
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"))
}

function EditorApp() {
  const path = new URLSearchParams(window.location.search).get("path") ?? ""

  const [editorSettings, setEditorSettings] = useState<EditorUiSettings | null>(null)
  const [base, setBase] = useState<BaseImage | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [snapshot, setSnapshot] = useState<EditorSnapshot>(INITIAL_SNAPSHOT)
  const { layers, crop, scale } = snapshot
  const [history, setHistory] = useState({ entries: [INITIAL_SNAPSHOT], index: 0 })

  const [tool, setTool] = useState<EditorTool>("canvas")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingTextId, setEditingTextId] = useState<string | null>(null)

  const [cropAspect, setCropAspect] = useState<CropAspectPreset>("free")

  const [estimatedBytes, setEstimatedBytes] = useState<number | null>(null)
  const [estimatingBytes, setEstimatingBytes] = useState(false)
  const [isFittingSize, setIsFittingSize] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)

  const [sampledColor, setSampledColor] = useState<SampledColor | null>(null)
  const [sampledHistory, setSampledHistory] = useState<SampledColor[]>([])
  const [colorLoupe, setColorLoupe] = useState<ColorLoupeState | null>(null)

  const [zoom, setZoom] = useState(1)
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null)
  const [spacePressed, setSpacePressed] = useState(false)
  const [cursorStyle, setCursorStyle] = useState<string>("default")
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const composedBaseRef = useRef<HTMLCanvasElement | null>(null)
  const interactionRef = useRef<PointerInteraction | null>(null)
  const snapshotRef = useRef(snapshot)
  const historyRef = useRef(history)
  const lastCommitRef = useRef<{ key: string; time: number } | null>(null)
  const savedSnapshotRef = useRef(INITIAL_SNAPSHOT)
  const editorSettingsRef = useRef(editorSettings)
  const pendingSettingsTimerRef = useRef<number | null>(null)
  /** Space presses the focused control instead of panning when the keyboard got there. */
  const keyboardFocusRef = useRef(false)
  const estimateGenRef = useRef(0)

  const showEditorSettings = useCallback((next: EditorUiSettings) => {
    editorSettingsRef.current = next
    setEditorSettings(next)
  }, [])

  // ---------------------------------------------------------------------------
  // Load settings and lossless PNG source image
  // ---------------------------------------------------------------------------

  useEffect(() => {
    document.documentElement.classList.add("dark")
    void getSettings()
      .then((settings) => showEditorSettings(settings.editor))
      .catch((error: unknown) => {
        toast.error(errorMessage(error, "Could not load settings"))
      })

    if (!path) {
      setLoadError("No image path provided.")
      return
    }

    let cancelled = false
    void loadEditorImage(path)
      .then((result) => {
        if (cancelled) return
        const img = new Image()
        img.onload = () => {
          if (cancelled) return
          setBase({
            url: result.previewDataUrl,
            width: result.width,
            height: result.height,
            element: img,
          })
        }
        img.onerror = () => {
          if (!cancelled) setLoadError("Could not decode the image.")
        }
        img.src = result.previewDataUrl
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(errorMessage(error, "Could not open image."))
        }
      })

    return () => {
      cancelled = true
    }
  }, [path, showEditorSettings])

  /** Saves the tool settings now if a change is still waiting. */
  const flushEditorSettings = useCallback(async () => {
    if (pendingSettingsTimerRef.current === null || !editorSettingsRef.current) return
    window.clearTimeout(pendingSettingsTimerRef.current)
    pendingSettingsTimerRef.current = null
    await saveEditorSettings(editorSettingsRef.current).catch(() => {
      // Non-fatal: keep editor responsive even if disk write fails
    })
  }, [])

  // Debounced settings persistence
  const updateEditorSettings = useCallback(
    (patch: Partial<EditorUiSettings>) => {
      if (!editorSettingsRef.current) return
      showEditorSettings({ ...editorSettingsRef.current, ...patch })
      if (pendingSettingsTimerRef.current !== null) {
        window.clearTimeout(pendingSettingsTimerRef.current)
      }
      pendingSettingsTimerRef.current = window.setTimeout(() => void flushEditorSettings(), 350)
    },
    [flushEditorSettings, showEditorSettings],
  )

  // ---------------------------------------------------------------------------
  // History (Undo / Redo)
  // ---------------------------------------------------------------------------

  const showSnapshot = useCallback((next: EditorSnapshot) => {
    snapshotRef.current = next
    setSnapshot(next)
  }, [])

  /** Shows a change without an undo step, e.g. while a drag is in progress. */
  const previewChange = useCallback(
    (patch: Partial<EditorSnapshot>) => showSnapshot({ ...snapshotRef.current, ...patch }),
    [showSnapshot],
  )

  const commitChange = useCallback(
    (patch: Partial<EditorSnapshot>, undoKey?: string) => {
      const now = performance.now()
      const last = lastCommitRef.current
      const replaceLast =
        undoKey !== undefined && last?.key === undoKey && now - last.time < UNDO_WINDOW_MS
      const next = { ...snapshotRef.current, ...patch }
      const { entries, index } = historyRef.current
      const kept = entries.slice(0, replaceLast ? index : index + 1)
      historyRef.current = { entries: [...kept, next], index: kept.length }
      lastCommitRef.current = undoKey === undefined ? null : { key: undoKey, time: now }
      setHistory(historyRef.current)
      showSnapshot(next)
    },
    [showSnapshot],
  )

  const commitLayers = useCallback(
    (next: Layer[], undoKey?: string) => commitChange({ layers: next }, undoKey),
    [commitChange],
  )

  const commitScale = useCallback(
    (next: number) => {
      if (next === snapshotRef.current.scale) return
      commitChange({ scale: next }, "scale")
    },
    [commitChange],
  )

  const stepHistory = useCallback(
    (delta: -1 | 1) => {
      const { entries, index } = historyRef.current
      const target = entries[index + delta]
      if (!target) return
      historyRef.current = { entries, index: index + delta }
      lastCommitRef.current = null
      setHistory(historyRef.current)
      showSnapshot(target)
      setEditingTextId(null)
    },
    [showSnapshot],
  )

  const undo = useCallback(() => stepHistory(-1), [stepHistory])
  const redo = useCallback(() => stepHistory(1), [stepHistory])

  // ---------------------------------------------------------------------------
  // Layer operations
  // ---------------------------------------------------------------------------

  const selectedLayer = useMemo(
    () => layers.find((layer) => layer.id === selectedId) ?? null,
    [layers, selectedId],
  )

  const editingTextLayer = useMemo(
    () =>
      layers.find(
        (layer): layer is Extract<Layer, { type: "text" }> =>
          layer.id === editingTextId && layer.type === "text",
      ) ?? null,
    [layers, editingTextId],
  )

  const deleteLayer = useCallback(
    (id: string) => {
      commitLayers(snapshotRef.current.layers.filter((layer) => layer.id !== id))
      if (selectedId === id) setSelectedId(null)
      if (editingTextId === id) setEditingTextId(null)
    },
    [commitLayers, editingTextId, selectedId],
  )

  const toggleLayerVisibility = useCallback(
    (id: string) => {
      commitLayers(
        snapshotRef.current.layers.map((layer) =>
          layer.id === id ? { ...layer, visible: !layer.visible } : layer,
        ),
      )
    },
    [commitLayers],
  )

  const moveLayerOrder = useCallback(
    (id: string, delta: number) => {
      const current = snapshotRef.current.layers
      const index = current.findIndex((layer) => layer.id === id)
      const target = index + delta
      if (index < 0 || target < 0 || target >= current.length) return
      const next = [...current]
      const [item] = next.splice(index, 1)
      if (!item) return
      next.splice(target, 0, item)
      commitLayers(next)
    },
    [commitLayers],
  )

  const duplicateLayer = useCallback(
    (id: string) => {
      if (!base) return
      const source = snapshotRef.current.layers.find((layer) => layer.id === id)
      if (!source) return
      const shifted = translateLayer(source, 20, 20, base.width, base.height)
      const clone: Layer = { ...shifted, id: newId(), visible: true }
      commitLayers([...snapshotRef.current.layers, clone])
      setSelectedId(clone.id)
    },
    [base, commitLayers],
  )

  const updateSelectedLayer = useCallback(
    (updater: (layer: Layer) => Layer, undoKey?: string) => {
      if (!selectedId) return
      const next = snapshotRef.current.layers.map((layer) =>
        layer.id === selectedId ? updater(layer) : layer,
      )
      commitLayers(next, undoKey === undefined ? undefined : `${selectedId}:${undoKey}`)
    },
    [commitLayers, selectedId],
  )

  const straightenArrow = useCallback(
    (id: string) => {
      commitLayers(
        snapshotRef.current.layers.map((layer) => {
          if (layer.id !== id || layer.type !== "arrow") return layer
          const mid = arrowChordMid(layer)
          return { ...layer, midX: mid.x, midY: mid.y }
        }),
      )
    },
    [commitLayers],
  )

  const clearAllAnnotations = useCallback(() => {
    if (snapshotRef.current.layers.length > 0 || snapshotRef.current.crop) {
      commitChange({ layers: [], crop: null })
    }
    setSelectedId(null)
    setEditingTextId(null)
  }, [commitChange])

  const commitText = useCallback(
    (id: string, text: string) => {
      setEditingTextId(null)
      const layer = snapshotRef.current.layers.find((item) => item.id === id)
      if (!layer || layer.type !== "text") return
      if (!text.trim()) {
        deleteLayer(id)
        return
      }
      if (text === layer.text) return
      commitLayers(
        snapshotRef.current.layers.map((item) =>
          item.id === id && item.type === "text" ? { ...item, text } : item,
        ),
      )
    },
    [commitLayers, deleteLayer],
  )

  // ---------------------------------------------------------------------------
  // Viewport measurement & zoom
  // ---------------------------------------------------------------------------

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => setViewport({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [base])

  const fitted = useMemo(() => {
    if (!base || !viewport || viewport.width <= 0 || viewport.height <= 0) {
      return null
    }
    // One pixel spare: the measured size is rounded, which could bring back a scrollbar.
    const availW = Math.max(64, viewport.width - CANVAS_MARGIN - 1)
    const availH = Math.max(64, viewport.height - CANVAS_MARGIN - 1)
    const fit = Math.min(availW / base.width, availH / base.height)
    return {
      fit,
      width: Math.max(1, Math.round(base.width * fit)),
      height: Math.max(1, Math.round(base.height * fit)),
    }
  }, [base, viewport])

  const display = fitted
    ? {
        width: Math.max(1, Math.round(fitted.width * zoom)),
        height: Math.max(1, Math.round(fitted.height * zoom)),
        scale: (fitted.width * zoom) / (base?.width ?? 1),
      }
    : null

  const zoomToActualSize = useCallback(() => {
    if (!fitted) return
    const actualZoom = clamp(1 / fitted.fit, EDITOR_LIMITS.minZoom, EDITOR_LIMITS.maxZoom)
    setZoom(actualZoom)
  }, [fitted])

  const zoomBy = useCallback(
    (factor: number, focalClient?: { x: number; y: number }) => {
      const vp = viewportRef.current
      setZoom((current) => {
        const next = clamp(current * factor, EDITOR_LIMITS.minZoom, EDITOR_LIMITS.maxZoom)
        if (vp && next !== current) {
          const rect = vp.getBoundingClientRect()
          const fx = focalClient ? focalClient.x - rect.left : vp.clientWidth / 2
          const fy = focalClient ? focalClient.y - rect.top : vp.clientHeight / 2
          const ratio = next / current
          const nextScrollLeft = (vp.scrollLeft + fx) * ratio - fx
          const nextScrollTop = (vp.scrollTop + fy) * ratio - fy
          requestAnimationFrame(() => {
            vp.scrollLeft = nextScrollLeft
            vp.scrollTop = nextScrollTop
          })
        }
        return next
      })
    },
    [],
  )

  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.shiftKey) return
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX
      if (delta === 0) return
      event.preventDefault()
      zoomBy(
        delta < 0 ? EDITOR_LIMITS.wheelZoomStep : 1 / EDITOR_LIMITS.wheelZoomStep,
        { x: event.clientX, y: event.clientY },
      )
    }
    vp.addEventListener("wheel", onWheel, { passive: false })
    return () => vp.removeEventListener("wheel", onWheel)
  }, [base, zoomBy])

  // ---------------------------------------------------------------------------
  // Pixel-effects base cache (recomputed only when base or blur/highlight change)
  // ---------------------------------------------------------------------------

  const pixelEffectsKey = useMemo(() => {
    const relevant = layers.filter((l) => l.type === "blur" || l.type === "highlight")
    return JSON.stringify({
      relevant,
      blurInvert: editorSettings?.blurInvertMode ?? false,
      dim: editorSettings?.highlightDimPercent ?? 35,
      highlightInvert: editorSettings?.highlightInvertMode ?? false,
    })
  }, [
    layers,
    editorSettings?.blurInvertMode,
    editorSettings?.highlightDimPercent,
    editorSettings?.highlightInvertMode,
  ])

  useEffect(() => {
    if (!base) return
    composedBaseRef.current = renderComposedBase(
      base.element,
      base.width,
      base.height,
      layers,
      {
        blurInvert: editorSettings?.blurInvertMode ?? false,
        highlightDimPercent: editorSettings?.highlightDimPercent ?? 35,
        highlightInvert: editorSettings?.highlightInvertMode ?? false,
      },
      composedBaseRef.current ?? undefined,
    )
  }, [base, pixelEffectsKey])

  // ---------------------------------------------------------------------------
  // Main canvas paint (composedBase + vector layers + interactive overlay)
  // ---------------------------------------------------------------------------

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const composedBase = composedBaseRef.current
    if (!canvas || !base || !composedBase) return

    if (canvas.width !== base.width) canvas.width = base.width
    if (canvas.height !== base.height) canvas.height = base.height

    const ctx = canvas.getContext("2d")
    if (!ctx) return

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(composedBase, 0, 0, canvas.width, canvas.height)

    // Render all visible vector layers (skipping the text layer currently being inline-edited)
    renderVectorLayers(ctx, layers, composedBase, editingTextId)

    // Render interactive overlay (live preview, crop, selection handles, color loupe)
    renderEditorOverlay(ctx, {
      imageWidth: base.width,
      imageHeight: base.height,
      displayScale: display?.scale ?? 1,
      composedBase,
      tool,
      selectedLayer,
      editingTextId,
      crop,
      dragPreview,
      colorLoupe,
    })
  }, [
    base,
    pixelEffectsKey,
    layers,
    editingTextId,
    display?.scale,
    tool,
    selectedLayer,
    crop,
    dragPreview,
    colorLoupe,
  ])

  useEffect(() => {
    paint()
  }, [paint])

  // ---------------------------------------------------------------------------
  // Flatten & Export / Resize Size Estimation / Fit-to-KB
  // ---------------------------------------------------------------------------

  const buildExportCanvas = useCallback(
    (targetScale: number): HTMLCanvasElement | null => {
      if (!base) return null
      const composedBase = renderComposedBase(base.element, base.width, base.height, snapshotRef.current.layers, {
        blurInvert: editorSettings?.blurInvertMode ?? false,
        highlightDimPercent: editorSettings?.highlightDimPercent ?? 35,
        highlightInvert: editorSettings?.highlightInvertMode ?? false,
      })

      const flat = document.createElement("canvas")
      flat.width = base.width
      flat.height = base.height
      const flatCtx = flat.getContext("2d")
      if (!flatCtx) return null
      flatCtx.drawImage(composedBase, 0, 0)
      renderVectorLayers(flatCtx, snapshotRef.current.layers, composedBase, null)

      const sx = crop?.x ?? 0
      const sy = crop?.y ?? 0
      const sw = crop?.width ?? base.width
      const sh = crop?.height ?? base.height
      const safeScale = clamp(Math.round(targetScale), 10, 100)
      const outW = Math.max(1, Math.round((sw * safeScale) / 100))
      const outH = Math.max(1, Math.round((sh * safeScale) / 100))

      const out = document.createElement("canvas")
      out.width = outW
      out.height = outH
      const outCtx = out.getContext("2d")
      if (!outCtx) return null
      outCtx.imageSmoothingEnabled = true
      outCtx.imageSmoothingQuality = "high"
      outCtx.drawImage(flat, sx, sy, sw, sh, 0, 0, outW, outH)
      return out
    },
    [
      base,
      crop,
      editorSettings?.blurInvertMode,
      editorSettings?.highlightDimPercent,
      editorSettings?.highlightInvertMode,
    ],
  )

  // Live debounced PNG byte measurement when Resize tool is active
  useEffect(() => {
    if (tool !== "resize" || !base || isFittingSize) return
    const gen = ++estimateGenRef.current
    setEstimatingBytes(true)
    const timer = window.setTimeout(async () => {
      const out = buildExportCanvas(scale)
      if (!out || gen !== estimateGenRef.current) return
      const blob = await canvasToPngBlob(out)
      if (gen !== estimateGenRef.current) return
      setEstimatedBytes(blob ? blob.size : null)
      setEstimatingBytes(false)
    }, 240)
    return () => window.clearTimeout(timer)
  }, [tool, base, scale, crop, layers, isFittingSize, buildExportCanvas])

  const fitToMaxKb = useCallback(
    async (maxKb: number) => {
      if (!base || isFittingSize) return
      const targetBytes = Math.round(maxKb * 1024)
      setIsFittingSize(true)
      const gen = ++estimateGenRef.current
      try {
        // Binary search [10..100] for the largest scale whose encoded PNG <= targetBytes
        let low = 10
        let high = 100
        let bestScale = 10
        let bestBytes: number | null = null

        while (low <= high) {
          const mid = Math.floor((low + high) / 2)
          const out = buildExportCanvas(mid)
          if (!out) break
          const blob = await canvasToPngBlob(out)
          if (!blob) break
          if (blob.size <= targetBytes) {
            bestScale = mid
            bestBytes = blob.size
            low = mid + 1
          } else {
            high = mid - 1
          }
        }

        if (gen !== estimateGenRef.current) return
        if (bestBytes === null) {
          const minOut = buildExportCanvas(10)
          const minBlob = minOut ? await canvasToPngBlob(minOut) : null
          commitScale(10)
          setEstimatedBytes(minBlob?.size ?? null)
          toast.info("Even at 10% scale, the PNG is larger than the target size.")
        } else {
          commitScale(bestScale)
          setEstimatedBytes(bestBytes)
          toast.success(`Scaled to ${bestScale}% to fit (${Math.round(bestBytes / 1024)} KB)`)
        }
      } finally {
        setIsFittingSize(false)
      }
    },
    [base, buildExportCanvas, commitScale, isFittingSize],
  )

  const flattenAndSave = useCallback(
    async ({ copy, overwrite }: SaveOptions) => {
      if (!base || isSaving) return
      setIsSaving(true)
      try {
        const out = buildExportCanvas(scale)
        if (!out) {
          toast.error("Could not prepare the image for saving.")
          return
        }
        const dataUrl = out.toDataURL("image/png")
        const exported = snapshotRef.current
        const output = await saveEditorExport(
          path,
          dataUrl,
          suffixFor(crop, scale),
          copy,
          overwrite,
        )
        savedSnapshotRef.current = exported
        const done = overwrite ? "Overrode" : "Saved"
        if (copy && !output.copied) {
          toast.warning(`${done} ${output.path}, but could not copy it to the clipboard`)
          return
        }
        toast.success(`${done}${copy ? " & copied" : ""} ${output.path}`)
        await getCurrentWebviewWindow().close()
      } catch (error) {
        toast.error(errorMessage(error, "Could not save the image"))
      } finally {
        setIsSaving(false)
      }
    },
    [base, buildExportCanvas, crop, isSaving, path, scale],
  )

  const copyImage = useCallback(async () => {
    if (!base) return
    try {
      const out = buildExportCanvas(scale)
      if (!out) {
        toast.error("Could not prepare the image for copying.")
        return
      }
      await copyEditorImage(out.toDataURL("image/png"))
      toast.success("Copied to clipboard")
    } catch (error) {
      toast.error(errorMessage(error, "Could not copy the image"))
    }
  }, [base, buildExportCanvas, scale])

  // ---------------------------------------------------------------------------
  // Unsaved changes: ask before the window closes
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const unlisten = getCurrentWebviewWindow().onCloseRequested(async (event) => {
      await flushEditorSettings()
      const current = snapshotRef.current
      const unchanged = current.layers.length === 0 && !current.crop && current.scale === 100
      if (unchanged || current === savedSnapshotRef.current) return
      event.preventDefault()
      setConfirmClose(true)
    })
    return () => {
      void unlisten.then((stop) => stop())
    }
  }, [flushEditorSettings])

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts
  // ---------------------------------------------------------------------------

  // A key press also turns on :focus-visible after a click, so it only tells them apart here.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      keyboardFocusRef.current =
        event.target instanceof Element && event.target.matches(":focus-visible")
    }
    const onFocusOut = () => {
      keyboardFocusRef.current = false
    }
    window.addEventListener("focusin", onFocusIn)
    window.addEventListener("focusout", onFocusOut)
    return () => {
      window.removeEventListener("focusin", onFocusIn)
      window.removeEventListener("focusout", onFocusOut)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (confirmClose) return
      const target = event.target
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)

      if (event.code === "Space" && !inInput) {
        if (keyboardFocusRef.current) return
        event.preventDefault()
        setSpacePressed(true)
        return
      }

      if (inInput) return

      const ctrl = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()

      if (ctrl && key === "z") {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (ctrl && key === "y") {
        event.preventDefault()
        redo()
        return
      }
      if (ctrl && key === "d" && selectedId) {
        event.preventDefault()
        duplicateLayer(selectedId)
        return
      }
      if (ctrl && key === "s") {
        event.preventDefault()
        void flattenAndSave({ copy: event.shiftKey, overwrite: false })
        return
      }
      if (ctrl && key === "0") {
        event.preventDefault()
        setZoom(1)
        return
      }
      if (ctrl && key === "1") {
        event.preventDefault()
        zoomToActualSize()
        return
      }

      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault()
        deleteLayer(selectedId)
        return
      }

      if (event.key === "Escape") {
        event.preventDefault()
        interactionRef.current = null
        setDragPreview(null)
        setEditingTextId(null)
        if (selectedId) {
          setSelectedId(null)
        } else if (tool !== "canvas") {
          setTool("canvas")
        }
        return
      }

      // Arrow-key nudging for selected layer
      if (
        selectedId &&
        base &&
        (event.key === "ArrowUp" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowLeft" ||
          event.key === "ArrowRight")
      ) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0
        updateSelectedLayer((l) => translateLayer(l, dx, dy, base.width, base.height))
        return
      }

      // Single-key tool shortcuts (without modifiers)
      if (!ctrl && !event.altKey) {
        const toolMap: Record<string, EditorTool> = {
          v: "canvas",
          t: "text",
          a: "arrow",
          b: "border",
          h: "highlight",
          u: "blur",
          m: "magnifier",
          c: "crop",
          r: "resize",
          i: "color",
        }
        const nextTool = toolMap[key]
        if (nextTool) {
          event.preventDefault()
          setTool(nextTool)
          if (nextTool !== "canvas") setEditingTextId(null)
        }
      }
    }

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        setSpacePressed(false)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("keyup", onKeyUp)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("keyup", onKeyUp)
    }
  }, [
    base,
    confirmClose,
    deleteLayer,
    duplicateLayer,
    flattenAndSave,
    redo,
    selectedId,
    tool,
    undo,
    updateSelectedLayer,
    zoomToActualSize,
  ])

  // ---------------------------------------------------------------------------
  // Pointer coordinate & color sampling helpers
  // ---------------------------------------------------------------------------

  const toImagePoint = (event: { clientX: number; clientY: number }): Point => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    }
  }

  const samplePixelAt = (point: Point): SampledColor | null => {
    const composedBase = composedBaseRef.current
    if (!base || !composedBase) return null
    const px = clamp(Math.floor(point.x), 0, base.width - 1)
    const py = clamp(Math.floor(point.y), 0, base.height - 1)

    // Sample from a 1x1 temporary canvas with base + vector layers so annotations are also sampleable
    const temp = document.createElement("canvas")
    temp.width = 1
    temp.height = 1
    const tCtx = temp.getContext("2d")
    if (!tCtx) return null
    tCtx.translate(-px, -py)
    tCtx.drawImage(composedBase, 0, 0)
    renderVectorLayers(tCtx, snapshotRef.current.layers, composedBase, null)
    const data = tCtx.getImageData(0, 0, 1, 1).data
    const r = data[0] ?? 0
    const g = data[1] ?? 0
    const b = data[2] ?? 0
    return { hex: toHex(r, g, b), r, g, b, x: px, y: py }
  }

  // ---------------------------------------------------------------------------
  // Canvas pointer handlers
  // ---------------------------------------------------------------------------

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!base || !editorSettings) return

    // Middle-click or Space+click -> Pan viewport
    if (event.button === 1 || (spacePressed && event.button === 0)) {
      const vp = viewportRef.current
      if (!vp) return
      event.preventDefault()
      interactionRef.current = {
        kind: "pan",
        startClientX: event.clientX,
        startClientY: event.clientY,
        scrollLeft: vp.scrollLeft,
        scrollTop: vp.scrollTop,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    if (event.button !== 0) return

    const point = toImagePoint(event)
    const displayScale = display?.scale ?? 1

    // Color picker tool
    if (tool === "color") {
      const sampled = samplePixelAt(point)
      if (sampled) {
        setSampledColor(sampled)
        setSampledHistory((prev) => [
          sampled,
          ...prev.filter((item) => item.hex !== sampled.hex).slice(0, 9),
        ])
        void copyText(sampled.hex)
          .then(() => toast.success(`Copied ${sampled.hex}`))
          .catch(() => toast.error("Could not copy to clipboard"))
      }
      return
    }

    // Resize tool doesn't draw on canvas
    if (tool === "resize") {
      return
    }

    // Crop tool: check existing crop handles first, else start new crop drag
    if (tool === "crop") {
      if (crop) {
        const hitRadius = Math.max(8, 11 / Math.max(displayScale, 0.1))
        const cropHandle = hitTestRectHandles(crop, point.x, point.y, hitRadius)
        if (cropHandle) {
          interactionRef.current = {
            kind: "resize-crop",
            origin: crop,
            handle: cropHandle,
            start: point,
            moved: false,
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          return
        }
      }
      interactionRef.current = { kind: "draw", tool: "crop", start: point, current: point }
      setDragPreview({ kind: "crop", rect: normalizeRect(point.x, point.y, point.x, point.y) })
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    // Select ("canvas") tool
    if (tool === "canvas") {
      setEditingTextId(null)

      // 1. Check resize/bend handles of currently selected layer
      if (selectedLayer) {
        const handle = hitTestLayerHandle(selectedLayer, point.x, point.y, displayScale)
        if (handle) {
          interactionRef.current = {
            kind: "resize-layer",
            layerId: selectedLayer.id,
            origin: selectedLayer,
            handle,
            start: point,
            moved: false,
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          return
        }
      }

      // 2. Check existing crop handles if a crop is active
      if (crop) {
        const hitRadius = Math.max(8, 11 / Math.max(displayScale, 0.1))
        const cropHandle = hitTestRectHandles(crop, point.x, point.y, hitRadius)
        if (cropHandle) {
          interactionRef.current = {
            kind: "resize-crop",
            origin: crop,
            handle: cropHandle,
            start: point,
            moved: false,
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          return
        }
      }

      // 3. Hit-test topmost visible layer
      const hit = [...snapshotRef.current.layers]
        .reverse()
        .find((layer) => hitTestLayer(layer, point.x, point.y, displayScale))

      if (hit) {
        setSelectedId(hit.id)
        const magnifierPart =
          hit.type === "magnifier" ? (hitTestMagnifierPart(hit, point.x, point.y) ?? undefined) : undefined
        interactionRef.current = {
          kind: "move",
          layerId: hit.id,
          origin: hit,
          start: point,
          magnifierPart,
          moved: false,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
      } else {
        setSelectedId(null)
      }
      return
    }

    // Draw tools (text, arrow, border, highlight, blur, magnifier)
    setEditingTextId(null)
    interactionRef.current = { kind: "draw", tool, start: point, current: point }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!base || !editorSettings) return
    const interaction = interactionRef.current
    const point = toImagePoint(event)
    const displayScale = display?.scale ?? 1

    // Hover feedback when no active drag
    if (!interaction) {
      if (tool === "color") {
        const sampled = samplePixelAt(point)
        setColorLoupe(sampled ? { point, hex: sampled.hex } : null)
        setCursorStyle("crosshair")
        return
      }
      if (colorLoupe) setColorLoupe(null)

      if (spacePressed) {
        setCursorStyle("grab")
        return
      }
      if (tool === "canvas") {
        if (selectedLayer) {
          const h = hitTestLayerHandle(selectedLayer, point.x, point.y, displayScale)
          if (h) {
            setCursorStyle(cursorForHandle(h))
            return
          }
        }
        if (crop) {
          const hitRadius = Math.max(8, 11 / Math.max(displayScale, 0.1))
          const ch = hitTestRectHandles(crop, point.x, point.y, hitRadius)
          if (ch) {
            setCursorStyle(cursorForHandle({ kind: "crop", handle: ch }))
            return
          }
        }
        const hit = [...snapshotRef.current.layers]
          .reverse()
          .find((l) => hitTestLayer(l, point.x, point.y, displayScale))
        setCursorStyle(hit ? "move" : "default")
        return
      }
      if (tool === "crop" && crop) {
        const hitRadius = Math.max(8, 11 / Math.max(displayScale, 0.1))
        const ch = hitTestRectHandles(crop, point.x, point.y, hitRadius)
        setCursorStyle(ch ? cursorForHandle({ kind: "crop", handle: ch }) : "crosshair")
        return
      }
      setCursorStyle(tool === "resize" ? "default" : "crosshair")
      return
    }

    // Active drag interactions
    if (interaction.kind === "pan") {
      const vp = viewportRef.current
      if (!vp) return
      vp.scrollLeft = interaction.scrollLeft - (event.clientX - interaction.startClientX)
      vp.scrollTop = interaction.scrollTop - (event.clientY - interaction.startClientY)
      setCursorStyle("grabbing")
      return
    }

    if (interaction.kind === "move") {
      const dx = point.x - interaction.start.x
      const dy = point.y - interaction.start.y
      if (!interaction.moved && Math.hypot(dx, dy) < 1.5) return
      interaction.moved = true
      const movedLayer = translateLayer(
        interaction.origin,
        dx,
        dy,
        base.width,
        base.height,
        interaction.magnifierPart,
      )
      previewChange({
        layers: snapshotRef.current.layers.map((layer) =>
          layer.id === interaction.layerId ? movedLayer : layer,
        ),
      })
      return
    }

    if (interaction.kind === "resize-layer") {
      interaction.moved = true
      const resized = applyHandleResizeToLayer(
        interaction.origin,
        interaction.handle,
        point,
        interaction.start,
        base.width,
        base.height,
      )
      previewChange({
        layers: snapshotRef.current.layers.map((layer) =>
          layer.id === interaction.layerId ? resized : layer,
        ),
      })
      return
    }

    if (interaction.kind === "resize-crop") {
      const dx = point.x - interaction.start.x
      const dy = point.y - interaction.start.y
      const nextCrop = resizeRectByHandle(
        interaction.origin,
        interaction.handle,
        dx,
        dy,
        base.width,
        base.height,
        cropAspect === "1:1",
      )
      interaction.moved = true
      previewChange({ crop: nextCrop })
      return
    }

    if (interaction.kind === "draw") {
      interaction.current = point
      if (interaction.tool === "crop") {
        setDragPreview({
          kind: "crop",
          rect: buildCropRect(interaction.start, point, cropAspect, base.width, base.height),
        })
        return
      }
      if (
        interaction.tool === "blur" ||
        interaction.tool === "highlight" ||
        interaction.tool === "text"
      ) {
        setDragPreview({
          kind: "region",
          tool: interaction.tool,
          rect: normalizeRect(interaction.start.x, interaction.start.y, point.x, point.y),
        })
        return
      }
      const previewLayer = buildLayerFromDrag(
        interaction.tool,
        interaction.start,
        point,
        editorSettings,
        base.width,
        base.height,
      )
      if (previewLayer) {
        setDragPreview({ kind: "layer", layer: previewLayer })
      }
    }
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const interaction = interactionRef.current
    interactionRef.current = null
    setDragPreview(null)
    if (!interaction || !base || !editorSettings) return

    if (interaction.kind === "pan") {
      setCursorStyle(spacePressed ? "grab" : "default")
      return
    }

    if (
      interaction.kind === "move" ||
      interaction.kind === "resize-layer" ||
      interaction.kind === "resize-crop"
    ) {
      if (interaction.moved) {
        commitChange({})
      }
      return
    }

    if (interaction.kind === "draw") {
      const end = toImagePoint(event)
      if (interaction.tool === "crop") {
        const nextCrop = buildCropRect(interaction.start, end, cropAspect, base.width, base.height)
        if (nextCrop.width >= EDITOR_LIMITS.minDragSize && nextCrop.height >= EDITOR_LIMITS.minDragSize) {
          commitChange({ crop: nextCrop })
        }
        return
      }

      const dist = Math.hypot(end.x - interaction.start.x, end.y - interaction.start.y)
      if (interaction.tool !== "text" && dist < EDITOR_LIMITS.minDragSize) {
        return
      }

      const layer = buildLayerFromDrag(
        interaction.tool,
        interaction.start,
        end,
        editorSettings,
        base.width,
        base.height,
      )
      if (layer) {
        commitLayers([...snapshotRef.current.layers, layer])
        setSelectedId(layer.id)
        setTool("canvas")
        if (layer.type === "text") {
          setEditingTextId(layer.id)
        }
      }
    }
  }

  const handleDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (!base) return
    const point = toImagePoint(event)
    const displayScale = display?.scale ?? 1
    const hit = [...snapshotRef.current.layers]
      .reverse()
      .find((layer) => layer.type === "text" && hitTestLayer(layer, point.x, point.y, displayScale))
    if (hit) {
      setTool("canvas")
      setSelectedId(hit.id)
      setEditingTextId(hit.id)
    }
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loadError) {
    return (
      <div className="flex h-svh flex-col items-center justify-center gap-2 bg-background p-6 text-center">
        <p className="text-sm font-medium text-destructive">{loadError}</p>
        <p className="text-xs text-muted-foreground">{path}</p>
      </div>
    )
  }

  if (!base || !editorSettings) {
    return (
      <div className="flex h-svh items-center justify-center bg-background text-sm text-muted-foreground">
        Opening image editor…
      </div>
    )
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground select-none">
      <EditorToolbar
        tool={tool}
        onSelectTool={(nextTool) => {
          setTool(nextTool)
          if (nextTool !== "canvas") setEditingTextId(null)
        }}
        canUndo={history.index > 0}
        canRedo={history.index < history.entries.length - 1}
        onUndo={undo}
        onRedo={redo}
        zoom={zoom}
        onZoomBy={(factor) => zoomBy(factor)}
        onZoomResetFit={() => setZoom(1)}
        onZoomActualSize={zoomToActualSize}
        hasCrop={crop !== null}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Canvas Viewport */}
        <div
          ref={viewportRef}
          className="relative min-w-0 flex-1 overflow-auto bg-[#0c0d10]"
          style={{
            backgroundImage:
              "radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)",
            backgroundSize: "20px 20px",
          }}
        >
          <div
            className="flex min-h-full min-w-full items-center justify-center"
            style={
              display
                ? { width: display.width + CANVAS_MARGIN, height: display.height + CANVAS_MARGIN }
                : undefined
            }
          >
            <div
              className="relative shrink-0 shadow-[0_12px_40px_rgba(0,0,0,0.65)] ring-1 ring-white/10"
              style={
                display
                  ? {
                      width: display.width,
                      height: display.height,
                      // Subtle checkerboard behind transparent PNGs
                      backgroundImage:
                        "linear-gradient(45deg, #1b1d24 25%, transparent 25%), linear-gradient(-45deg, #1b1d24 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1d24 75%), linear-gradient(-45deg, transparent 75%, #1b1d24 75%)",
                      backgroundSize: "16px 16px",
                      backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                      backgroundColor: "#14161b",
                    }
                  : undefined
              }
            >
              <canvas
                ref={canvasRef}
                className="block size-full touch-none"
                style={{ cursor: cursorStyle }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={() => {
                  interactionRef.current = null
                  setDragPreview(null)
                }}
                onPointerLeave={() => {
                  if (colorLoupe) setColorLoupe(null)
                }}
                onDoubleClick={handleDoubleClick}
              />

              {editingTextLayer && display ? (
                <InlineTextEditor
                  key={editingTextLayer.id}
                  layer={editingTextLayer}
                  scale={display.scale}
                  canvasWidth={display.width}
                  canvasHeight={display.height}
                  onCommit={(text) => commitText(editingTextLayer.id, text)}
                  onCancel={() => setEditingTextId(null)}
                />
              ) : null}
            </div>
          </div>
        </div>

        {/* Right Studio Inspector & Layers */}
        <InspectorPanel
          tool={tool}
          settings={editorSettings}
          onUpdateSettings={updateEditorSettings}
          layers={layers}
          selectedLayer={selectedLayer}
          onSelectLayer={(id) => {
            setSelectedId(id)
            setTool("canvas")
            setEditingTextId(null)
          }}
          onUpdateSelectedLayer={updateSelectedLayer}
          onToggleLayerVisibility={toggleLayerVisibility}
          onMoveLayer={moveLayerOrder}
          onDuplicateLayer={duplicateLayer}
          onDeleteLayer={deleteLayer}
          onClearAll={clearAllAnnotations}
          onStartEditText={(id) => {
            setSelectedId(id)
            setTool("canvas")
            setEditingTextId(id)
          }}
          onStraightenArrow={straightenArrow}
          imageWidth={base.width}
          imageHeight={base.height}
          zoom={zoom}
          onSetZoom={(nextZoom) =>
            setZoom(clamp(nextZoom, EDITOR_LIMITS.minZoom, EDITOR_LIMITS.maxZoom))
          }
          onZoomResetFit={() => setZoom(1)}
          onZoomActualSize={zoomToActualSize}
          crop={crop}
          cropAspect={cropAspect}
          onCropAspectChange={setCropAspect}
          onClearCrop={() => commitChange({ crop: null })}
          scale={scale}
          onScaleChange={commitScale}
          estimatedBytes={estimatedBytes}
          estimatingBytes={estimatingBytes}
          isFittingSize={isFittingSize}
          onFitToMaxKb={(kb) => void fitToMaxKb(kb)}
          sampledColor={sampledColor}
          sampledHistory={sampledHistory}
          onCopyColorValue={(value, label) => {
            void copyText(value)
              .then(() => toast.success(`Copied ${label}: ${value}`))
              .catch(() => toast.error("Could not copy to clipboard"))
          }}
          onCopy={() => void copyImage()}
          onSave={(options) => void flattenAndSave(options)}
          isSaving={isSaving}
        />
      </div>

      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save your changes?</AlertDialogTitle>
            <AlertDialogDescription>
              This image has unsaved edits. They are lost if you close without saving.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void getCurrentWebviewWindow().destroy()}
            >
              Discard
            </AlertDialogAction>
            <AlertDialogAction
              disabled={isSaving}
              onClick={() => {
                setConfirmClose(false)
                void flattenAndSave({ copy: false, overwrite: false })
              }}
            >
              Save
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Toaster position="bottom-left" />
    </div>
  )
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<EditorApp />)
