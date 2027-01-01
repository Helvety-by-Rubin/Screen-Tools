import { useState } from "react"
import {
  ArrowUpRightIcon,
  BoldIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  HighlighterIcon,
  ItalicIcon,
  PencilIcon,
  SaveIcon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  WandSparklesIcon,
  ZoomInIcon,
} from "lucide-react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import type { EditorUiSettings, Rect } from "@/lib/types"

import { isArrowStraight } from "../geometry"
import { useAltWheel } from "../hooks/use-alt-wheel"
import {
  EDITOR_LIMITS,
  FONT_OPTIONS,
  normalizeArrowStyle,
  normalizeHexColor,
  normalizeMagnifierShape,
  type ArrowFormStyle,
  type CropAspectPreset,
  type EditorTool,
  type Layer,
  type MagnifierShape,
  type SampledColor,
  type SaveOptions,
} from "../types"
import { ColorPicker } from "./color-picker"

type InspectorPanelProps = {
  tool: EditorTool
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  layers: Layer[]
  selectedLayer: Layer | null
  onSelectLayer: (id: string | null) => void
  onUpdateSelectedLayer: (updater: (layer: Layer) => Layer, undoKey?: string) => void
  onToggleLayerVisibility: (id: string) => void
  onMoveLayer: (id: string, delta: number) => void
  onDuplicateLayer: (id: string) => void
  onDeleteLayer: (id: string) => void
  onClearAll: () => void
  onStartEditText: (id: string) => void
  onStraightenArrow: (id: string) => void
  imageWidth: number
  imageHeight: number
  zoom: number
  onSetZoom: (zoom: number) => void
  onZoomResetFit: () => void
  onZoomActualSize: () => void
  crop: Rect | null
  cropAspect: CropAspectPreset
  onCropAspectChange: (preset: CropAspectPreset) => void
  onClearCrop: () => void
  scale: number
  onScaleChange: (scale: number) => void
  estimatedBytes: number | null
  estimatingBytes: boolean
  isFittingSize: boolean
  onFitToMaxKb: (maxKb: number) => void
  sampledColor: SampledColor | null
  sampledHistory: SampledColor[]
  onCopyColorValue: (value: string, label: string) => void
  onCopy: () => void
  onSave: (options: SaveOptions) => void
  isSaving: boolean
}

const SAVE_ACTIONS: (SaveOptions & { label: string; title: string; isDefault?: boolean })[] = [
  {
    label: "Save & close",
    title: "Save as a new image (Ctrl+S)",
    copy: false,
    overwrite: false,
  },
  {
    label: "Save, copy & close",
    title: "Save as a new image and copy it (Ctrl+Shift+S)",
    copy: true,
    overwrite: false,
    isDefault: true,
  },
  {
    label: "Override & close",
    title: "Replace the original image",
    copy: false,
    overwrite: true,
  },
  {
    label: "Override, copy & close",
    title: "Replace the original image and copy it",
    copy: true,
    overwrite: true,
  },
]

function firstValue(value: number | readonly number[], fallback: number): number {
  return typeof value === "number" ? value : (value[0] ?? fallback)
}

/** Lets quick changes of one number (sliders, Alt+scroll) share an undo step. */
function undoKeyFor(patch: Partial<Layer>): string | undefined {
  const isNumeric = Object.values(patch).every((value) => typeof value === "number")
  return isNumeric ? Object.keys(patch).join() : undefined
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function InspectorPanel(props: InspectorPanelProps) {
  const {
    tool,
    settings,
    onUpdateSettings,
    layers,
    selectedLayer,
    onSelectLayer,
    onUpdateSelectedLayer,
    onToggleLayerVisibility,
    onMoveLayer,
    onDuplicateLayer,
    onDeleteLayer,
    onClearAll,
    onStartEditText,
    onStraightenArrow,
    imageWidth,
    imageHeight,
    zoom,
    onSetZoom,
    onZoomResetFit,
    onZoomActualSize,
    crop,
    cropAspect,
    onCropAspectChange,
    onClearCrop,
    scale,
    onScaleChange,
    estimatedBytes,
    estimatingBytes,
    isFittingSize,
    onFitToMaxKb,
    sampledColor,
    sampledHistory,
    onCopyColorValue,
    onCopy,
    onSave,
    isSaving,
  } = props

  const [maxKbInput, setMaxKbInput] = useState("500")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [showClearDialog, setShowClearDialog] = useState(false)

  // Determine which inspector context to display:
  // If Select tool is active and a layer is selected, show that layer's settings!
  const activeContext: EditorTool =
    tool === "canvas" && selectedLayer ? selectedLayer.type : tool

  const sourceW = crop?.width ?? imageWidth
  const sourceH = crop?.height ?? imageHeight
  const outW = Math.max(1, Math.round((sourceW * scale) / 100))
  const outH = Math.max(1, Math.round((sourceH * scale) / 100))

  const outputChange =
    crop && scale < 100
      ? "cropped & resized"
      : crop
        ? "cropped"
        : scale < 100
          ? "resized"
          : ""

  const handleCopy = (value: string, label: string) => {
    onCopyColorValue(value, label)
    setCopiedKey(label)
    window.setTimeout(() => setCopiedKey((curr) => (curr === label ? null : curr)), 1400)
  }

  return (
    <aside className="flex w-76 shrink-0 flex-col border-l border-border/80 bg-card/70">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* Context Properties Section */}
        <section className="flex flex-col gap-3.5 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              {contextHeading(activeContext, tool === "canvas" && Boolean(selectedLayer))}
            </h2>
            {selectedLayer && tool === "canvas" ? (
              <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                Selected
              </span>
            ) : null}
          </div>

          {activeContext === "canvas" ? (
            <div className="flex flex-col gap-3">
              <SliderRow
                label="Viewport zoom"
                isMain
                wheelStep={10}
                valueText={`${Math.round(zoom * 100)}%`}
                min={10}
                max={400}
                value={Math.round(zoom * 100)}
                onChange={(val) => onSetZoom(val / 100)}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <Button variant="outline" size="xs" onClick={onZoomResetFit}>
                  Fit to window
                </Button>
                <Button variant="outline" size="xs" onClick={onZoomActualSize}>
                  100% actual
                </Button>
              </div>
              <div className="rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-xs text-muted-foreground">
                <div className="flex justify-between">
                  <span>Source</span>
                  <span className="font-mono text-foreground">
                    {imageWidth} × {imageHeight}
                  </span>
                </div>
                {crop ? (
                  <div className="mt-1 flex justify-between">
                    <span>Crop</span>
                    <span className="font-mono text-[#FF0066]">
                      {crop.width} × {crop.height}
                    </span>
                  </div>
                ) : null}
                {scale < 100 ? (
                  <div className="mt-1 flex justify-between">
                    <span>Export</span>
                    <span className="font-mono text-foreground">
                      {outW} × {outH} ({scale}%)
                    </span>
                  </div>
                ) : null}
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Click any annotation to select, drag handles to resize, or hold{" "}
                <kbd className="rounded border border-border px-1 py-0.5 font-mono text-[10px]">
                  Space
                </kbd>{" "}
                to pan.
              </p>
            </div>
          ) : null}

          {activeContext === "text" ? (
            <TextInspector
              layer={selectedLayer?.type === "text" ? selectedLayer : null}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onUpdateLayer={(patch) =>
                onUpdateSelectedLayer(
                  (l) => (l.type === "text" ? { ...l, ...patch } : l),
                  undoKeyFor(patch),
                )
              }
              onStartEditText={onStartEditText}
            />
          ) : null}

          {activeContext === "arrow" ? (
            <ArrowInspector
              layer={selectedLayer?.type === "arrow" ? selectedLayer : null}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onUpdateLayer={(patch) =>
                onUpdateSelectedLayer(
                  (l) => (l.type === "arrow" ? { ...l, ...patch } : l),
                  undoKeyFor(patch),
                )
              }
              onStraightenArrow={onStraightenArrow}
            />
          ) : null}

          {activeContext === "border" ? (
            <BorderInspector
              layer={selectedLayer?.type === "border" ? selectedLayer : null}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onUpdateLayer={(patch) =>
                onUpdateSelectedLayer(
                  (l) => (l.type === "border" ? { ...l, ...patch } : l),
                  undoKeyFor(patch),
                )
              }
            />
          ) : null}

          {activeContext === "blur" ? (
            <BlurInspector
              layer={selectedLayer?.type === "blur" ? selectedLayer : null}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onUpdateLayer={(patch) =>
                onUpdateSelectedLayer(
                  (l) => (l.type === "blur" ? { ...l, ...patch } : l),
                  undoKeyFor(patch),
                )
              }
            />
          ) : null}

          {activeContext === "highlight" ? (
            <HighlightInspector
              layer={selectedLayer?.type === "highlight" ? selectedLayer : null}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onUpdateLayer={(patch) =>
                onUpdateSelectedLayer(
                  (l) => (l.type === "highlight" ? { ...l, ...patch } : l),
                  undoKeyFor(patch),
                )
              }
            />
          ) : null}

          {activeContext === "magnifier" ? (
            <MagnifierInspector
              layer={selectedLayer?.type === "magnifier" ? selectedLayer : null}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onUpdateLayer={(updater, undoKey) =>
                onUpdateSelectedLayer((l) => (l.type === "magnifier" ? updater(l) : l), undoKey)
              }
            />
          ) : null}

          {activeContext === "crop" ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Aspect ratio</span>
                <div className="grid grid-cols-4 gap-1">
                  {(["free", "16:9", "4:3", "1:1"] as CropAspectPreset[]).map((preset) => (
                    <Button
                      key={preset}
                      size="xs"
                      variant={cropAspect === preset ? "secondary" : "outline"}
                      onClick={() => onCropAspectChange(preset)}
                    >
                      {preset === "free" ? "Free" : preset}
                    </Button>
                  ))}
                </div>
              </div>
              {crop ? (
                <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/40 p-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Selection</span>
                    <span className="font-mono font-medium">
                      {crop.width} × {crop.height} px
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Position</span>
                    <span className="font-mono text-muted-foreground">
                      ({crop.x}, {crop.y})
                    </span>
                  </div>
                  <Button variant="outline" size="xs" onClick={onClearCrop}>
                    Reset crop
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Drag on the image to choose the area to keep. You can change it until you save.
                </p>
              )}
            </div>
          ) : null}

          {activeContext === "resize" ? (
            <div className="flex flex-col gap-3">
              <SliderRow
                label="Export scale"
                isMain
                valueText={`${scale}%`}
                min={10}
                max={100}
                value={scale}
                onChange={onScaleChange}
                disabled={isFittingSize}
              />
              <div className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-background/40 p-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Output size</span>
                  <span className="font-mono font-medium">
                    {outW} × {outH} px
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Estimated file size</span>
                  <span className="font-mono text-muted-foreground">
                    {estimatingBytes || isFittingSize
                      ? "Measuring…"
                      : estimatedBytes !== null
                        ? formatBytes(estimatedBytes)
                        : "—"}
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Fit to max file size</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={10}
                    max={50000}
                    value={maxKbInput}
                    onChange={(event) => setMaxKbInput(event.target.value)}
                    className="h-8 font-mono text-xs"
                    disabled={isFittingSize}
                  />
                  <span className="text-xs text-muted-foreground">KB</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isFittingSize}
                    onClick={() => {
                      const kb = Number(maxKbInput)
                      if (Number.isFinite(kb) && kb >= 10) {
                        onFitToMaxKb(kb)
                      }
                    }}
                  >
                    {isFittingSize ? "Fitting…" : "Fit"}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {activeContext === "color" ? (
            <div className="flex flex-col gap-3">
              {sampledColor ? (
                <>
                  <div className="flex items-center gap-3 rounded-lg border border-border/70 bg-background/50 p-2.5">
                    <div
                      className="size-11 shrink-0 rounded-lg border border-white/20 shadow-inner"
                      style={{ backgroundColor: sampledColor.hex }}
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-mono text-sm font-semibold">{sampledColor.hex}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        rgb({sampledColor.r}, {sampledColor.g}, {sampledColor.b})
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground/80">
                        Pixel ({sampledColor.x}, {sampledColor.y})
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => handleCopy(sampledColor.hex, "HEX")}
                    >
                      {copiedKey === "HEX" ? (
                        <CheckIcon className="size-3" data-icon="inline-start" />
                      ) : (
                        <CopyIcon className="size-3" data-icon="inline-start" />
                      )}
                      Copy HEX
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        handleCopy(
                          `rgb(${sampledColor.r}, ${sampledColor.g}, ${sampledColor.b})`,
                          "RGB",
                        )
                      }
                    >
                      {copiedKey === "RGB" ? (
                        <CheckIcon className="size-3" data-icon="inline-start" />
                      ) : (
                        <CopyIcon className="size-3" data-icon="inline-start" />
                      )}
                      Copy RGB
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Move over the image to inspect pixels and click to sample HEX &amp; RGB values.
                </p>
              )}
              {sampledHistory.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-muted-foreground">Recent samples</span>
                  <div className="flex flex-wrap gap-1.5">
                    {sampledHistory.map((item) => (
                      <button
                        key={item.hex}
                        type="button"
                        title={`Copy ${item.hex}`}
                        onClick={() => handleCopy(item.hex, item.hex)}
                        className="size-6 rounded-md border border-white/20 transition-transform hover:scale-110"
                        style={{ backgroundColor: item.hex }}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <Separator />

        {/* Layers Section */}
        <section className="flex min-h-0 flex-1 flex-col gap-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                Layers
              </h2>
              <span className="font-mono text-[11px] text-muted-foreground">{layers.length}</span>
            </div>
            {layers.length > 0 || crop ? (
              <AlertDialog open={showClearDialog} onOpenChange={setShowClearDialog}>
                <AlertDialogTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
                      title="Clear all annotations"
                    />
                  }
                >
                  <Trash2Icon className="size-3" data-icon="inline-start" />
                  Clear
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Clear annotations?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This removes all annotations and the crop. You can undo it with Ctrl+Z.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={() => {
                        onClearAll()
                        setShowClearDialog(false)
                      }}
                    >
                      Clear annotations
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
          </div>

          {layers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/70 px-3 py-5 text-center text-xs text-muted-foreground">
              No annotations yet. Pick a tool above and drag on the canvas.
            </div>
          ) : (
            <ul className="flex flex-col gap-1">
              {[...layers].reverse().map((layer, reverseIndex) => {
                const index = layers.length - 1 - reverseIndex
                const isSelected = selectedLayer?.id === layer.id
                const swatch = layerSwatchColor(layer)
                return (
                  <li key={layer.id}>
                    <div
                      data-active={isSelected}
                      className={`group flex items-center gap-1 rounded-lg border px-1.5 py-1 transition-colors ${
                        isSelected
                          ? "border-white/15 bg-muted/90"
                          : "border-transparent hover:bg-muted/50"
                      } ${!layer.visible ? "opacity-50" : ""}`}
                    >
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={layer.visible ? "Hide layer" : "Show layer"}
                        title={layer.visible ? "Hide layer" : "Show layer"}
                        onClick={() => onToggleLayerVisibility(layer.id)}
                      >
                        {layer.visible ? (
                          <EyeIcon className="size-3.5 text-muted-foreground" />
                        ) : (
                          <EyeOffIcon className="size-3.5 text-muted-foreground" />
                        )}
                      </Button>

                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
                        onClick={() => onSelectLayer(layer.id)}
                        onDoubleClick={() => {
                          if (layer.type === "text") {
                            onStartEditText(layer.id)
                          }
                        }}
                      >
                        {swatch ? (
                          <span
                            className="size-2.5 shrink-0 rounded-full border border-white/25"
                            style={{ backgroundColor: swatch }}
                          />
                        ) : (
                          layerIcon(layer.type)
                        )}
                        <span className="truncate font-medium">{layerLabel(layer)}</span>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Move layer up"
                          disabled={index >= layers.length - 1}
                          onClick={() => onMoveLayer(layer.id, 1)}
                        >
                          <ChevronUpIcon className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Move layer down"
                          disabled={index <= 0}
                          onClick={() => onMoveLayer(layer.id, -1)}
                        >
                          <ChevronDownIcon className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Duplicate layer"
                          title="Duplicate (Ctrl+D)"
                          onClick={() => onDuplicateLayer(layer.id)}
                        >
                          <CopyIcon className="size-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Delete layer"
                          title="Delete (Del)"
                          onClick={() => onDeleteLayer(layer.id)}
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Sticky Export Footer */}
      <footer className="flex shrink-0 flex-col gap-2 border-t border-border/80 bg-card/90 p-3.5 backdrop-blur-md">
        {outputChange ? (
          <p className="text-xs text-muted-foreground">The saved image will be {outputChange}.</p>
        ) : null}
        <Button
          variant="outline"
          className="w-full"
          title="Copy the image without saving it"
          onClick={onCopy}
        >
          <CopyIcon className="size-4" data-icon="inline-start" />
          Copy
        </Button>
        {SAVE_ACTIONS.map(({ label, title, isDefault, ...options }) => (
          <Button
            key={label}
            variant={isDefault ? "default" : "outline"}
            disabled={isSaving}
            title={title}
            className={isDefault ? "w-full font-medium" : "w-full"}
            onClick={() => onSave(options)}
          >
            {isDefault ? <SaveIcon className="size-4" data-icon="inline-start" /> : null}
            {isDefault && isSaving ? "Saving…" : label}
            {isDefault ? (
              <span className="rounded bg-primary-foreground/15 px-1.5 py-0.5 text-[10px] font-medium">
                Default
              </span>
            ) : null}
          </Button>
        ))}
      </footer>
    </aside>
  )
}

// ---------------------------------------------------------------------------
// Sub-inspectors per tool/layer type
// ---------------------------------------------------------------------------

function SliderRow({
  label,
  valueText,
  min,
  max,
  step = 1,
  value,
  disabled,
  numericUnit,
  isMain = false,
  wheelStep = step,
  onChange,
}: {
  label: string
  valueText: string
  min: number
  max: number
  step?: number
  value: number
  disabled?: boolean
  numericUnit?: string
  /** The tool's main slider, which Alt+scroll changes; one per inspector. */
  isMain?: boolean
  wheelStep?: number
  onChange: (value: number) => void
}) {
  useAltWheel({ enabled: isMain && !disabled, value, min, max, step: wheelStep, onChange })

  return (
    <div
      className="flex flex-col gap-1.5"
      title={isMain ? "Hold Alt and scroll to adjust" : undefined}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-muted-foreground">{label}</span>
        {numericUnit ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              min={min}
              max={max}
              step={step}
              value={value}
              disabled={disabled}
              aria-label={`${label} value`}
              onChange={(event) => {
                const next = Number(event.target.value)
                if (Number.isFinite(next)) {
                  onChange(Math.min(max, Math.max(min, next)))
                }
              }}
              className="h-6 w-14 px-1.5 text-right font-mono text-[11px] tabular-nums"
            />
            <span className="font-mono text-[10px] text-muted-foreground">{numericUnit}</span>
          </div>
        ) : (
          <span className="font-mono text-[11px] tabular-nums">{valueText}</span>
        )}
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={[value]}
        disabled={disabled}
        onValueChange={(val) => onChange(firstValue(val, value))}
      />
    </div>
  )
}

function ToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
      <span className="font-medium text-muted-foreground">{label}</span>
      <Switch size="sm" checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  )
}

function TextInspector({
  layer,
  settings,
  onUpdateSettings,
  onUpdateLayer,
  onStartEditText,
}: {
  layer: Extract<Layer, { type: "text" }> | null
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  onUpdateLayer: (patch: Partial<Extract<Layer, { type: "text" }>>) => void
  onStartEditText: (id: string) => void
}) {
  const color = layer ? layer.color : normalizeHexColor(settings.primaryColorHex)
  const fontFamily = layer ? layer.fontFamily : settings.textFont || "Geist Variable"
  const size = layer ? layer.size : settings.textSize
  const bold = layer ? layer.bold : settings.textBoldEnabled
  const italic = layer ? layer.italic : settings.textItalicEnabled
  const hasBorder = layer ? layer.hasBorder : settings.textBorderEnabled
  const borderColor = layer ? layer.borderColor : normalizeHexColor(settings.textBorderColorHex, "#FFFFFF")
  const borderThickness = layer ? layer.borderThickness : settings.textBorderThickness
  const hasShadow = layer ? layer.hasShadow : settings.textShadowEnabled

  return (
    <div className="flex flex-col gap-3">
      {layer ? (
        <Button variant="secondary" size="sm" onClick={() => onStartEditText(layer.id)}>
          <PencilIcon className="size-3.5" data-icon="inline-start" />
          Edit text
        </Button>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Font</span>
        <Select
          value={fontFamily}
          onValueChange={(value) => {
            if (!value) return
            onUpdateSettings({ textFont: value })
            if (layer) onUpdateLayer({ fontFamily: value })
          }}
        >
          <SelectTrigger size="sm" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FONT_OPTIONS.map((font) => (
              <SelectItem key={font.value} value={font.value}>
                {font.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <SliderRow
        label="Font size"
        isMain
        valueText={`${Math.round(size)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.fontSizeMin}
        max={EDITOR_LIMITS.fontSizeMax}
        value={Math.round(size)}
        onChange={(val) => {
          onUpdateSettings({ textSize: val })
          if (layer) onUpdateLayer({ size: val })
        }}
      />

      <div className="flex items-center gap-1.5">
        <Button
          size="xs"
          variant={bold ? "secondary" : "outline"}
          className="flex-1"
          onClick={() => {
            onUpdateSettings({ textBoldEnabled: !bold })
            if (layer) onUpdateLayer({ bold: !bold })
          }}
        >
          <BoldIcon className="size-3.5" data-icon="inline-start" />
          Bold
        </Button>
        <Button
          size="xs"
          variant={italic ? "secondary" : "outline"}
          className="flex-1"
          onClick={() => {
            onUpdateSettings({ textItalicEnabled: !italic })
            if (layer) onUpdateLayer({ italic: !italic })
          }}
        >
          <ItalicIcon className="size-3.5" data-icon="inline-start" />
          Italic
        </Button>
      </div>

      <ColorPicker
        label="Text color"
        value={color}
        onChange={(hex) => {
          onUpdateSettings({ primaryColorHex: hex })
          if (layer) onUpdateLayer({ color: hex })
        }}
      />

      <ToggleRow
        label="Drop shadow"
        checked={hasShadow}
        onCheckedChange={(checked) => {
          onUpdateSettings({ textShadowEnabled: checked })
          if (layer) onUpdateLayer({ hasShadow: checked })
        }}
      />

      <ToggleRow
        label="Text outline"
        checked={hasBorder}
        onCheckedChange={(checked) => {
          onUpdateSettings({ textBorderEnabled: checked })
          if (layer) onUpdateLayer({ hasBorder: checked })
        }}
      />

      {hasBorder ? (
        <div className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-background/40 p-2.5">
          <ColorPicker
            label="Outline color"
            value={borderColor}
            onChange={(hex) => {
              onUpdateSettings({ textBorderColorHex: hex })
              if (layer) onUpdateLayer({ borderColor: hex })
            }}
          />
          <SliderRow
            label="Outline width"
            valueText={`${borderThickness} px`}
            numericUnit="px"
            min={EDITOR_LIMITS.outlineThicknessMin}
            max={EDITOR_LIMITS.outlineThicknessMax}
            value={borderThickness}
            onChange={(val) => {
              onUpdateSettings({ textBorderThickness: val })
              if (layer) onUpdateLayer({ borderThickness: val })
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

function ArrowInspector({
  layer,
  settings,
  onUpdateSettings,
  onUpdateLayer,
  onStraightenArrow,
}: {
  layer: Extract<Layer, { type: "arrow" }> | null
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  onUpdateLayer: (patch: Partial<Extract<Layer, { type: "arrow" }>>) => void
  onStraightenArrow: (id: string) => void
}) {
  const formStyle: ArrowFormStyle = layer
    ? layer.formStyle
    : normalizeArrowStyle(settings.arrowFormStyle)
  const color = layer ? layer.color : normalizeHexColor(settings.primaryColorHex)
  const thickness = layer ? layer.thickness : settings.primaryThickness
  const hasShadow = layer ? layer.hasShadow : settings.arrowShadowEnabled
  const hasBorder = layer ? layer.hasBorder : settings.arrowBorderEnabled
  const borderColor = layer ? layer.borderColor : normalizeHexColor(settings.arrowBorderColorHex, "#000000")
  const borderThickness = layer ? layer.borderThickness : settings.arrowBorderThickness
  const curved = layer ? !isArrowStraight(layer) : false

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Arrow style</span>
        <div className="grid grid-cols-2 gap-1.5">
          {(["Tapered", "Straight"] as ArrowFormStyle[]).map((style) => (
            <Button
              key={style}
              size="xs"
              variant={formStyle === style ? "secondary" : "outline"}
              onClick={() => {
                onUpdateSettings({ arrowFormStyle: style })
                if (layer) onUpdateLayer({ formStyle: style })
              }}
            >
              {style}
            </Button>
          ))}
        </div>
      </div>

      {layer && curved ? (
        <Button variant="outline" size="xs" onClick={() => onStraightenArrow(layer.id)}>
          Reset curve to straight
        </Button>
      ) : null}

      <ColorPicker
        label="Color"
        value={color}
        onChange={(hex) => {
          onUpdateSettings({ primaryColorHex: hex })
          if (layer) onUpdateLayer({ color: hex })
        }}
      />

      <SliderRow
        label="Thickness"
        isMain
        valueText={`${Math.round(thickness)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.thicknessMin}
        max={EDITOR_LIMITS.thicknessMax}
        value={Math.round(thickness)}
        onChange={(val) => {
          onUpdateSettings({ primaryThickness: val })
          if (layer) onUpdateLayer({ thickness: val })
        }}
      />

      <ToggleRow
        label="Drop shadow"
        checked={hasShadow}
        onCheckedChange={(checked) => {
          onUpdateSettings({ arrowShadowEnabled: checked })
          if (layer) onUpdateLayer({ hasShadow: checked })
        }}
      />

      <ToggleRow
        label="Outline border"
        checked={hasBorder}
        onCheckedChange={(checked) => {
          onUpdateSettings({ arrowBorderEnabled: checked })
          if (layer) onUpdateLayer({ hasBorder: checked })
        }}
      />

      {hasBorder ? (
        <div className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-background/40 p-2.5">
          <ColorPicker
            label="Outline color"
            value={borderColor}
            onChange={(hex) => {
              onUpdateSettings({ arrowBorderColorHex: hex })
              if (layer) onUpdateLayer({ borderColor: hex })
            }}
          />
          <SliderRow
            label="Outline width"
            valueText={`${borderThickness} px`}
            numericUnit="px"
            min={EDITOR_LIMITS.outlineThicknessMin}
            max={EDITOR_LIMITS.outlineThicknessMax}
            value={borderThickness}
            onChange={(val) => {
              onUpdateSettings({ arrowBorderThickness: val })
              if (layer) onUpdateLayer({ borderThickness: val })
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

function BorderInspector({
  layer,
  settings,
  onUpdateSettings,
  onUpdateLayer,
}: {
  layer: Extract<Layer, { type: "border" }> | null
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  onUpdateLayer: (patch: Partial<Extract<Layer, { type: "border" }>>) => void
}) {
  const color = layer ? layer.color : normalizeHexColor(settings.primaryColorHex)
  const thickness = layer ? layer.thickness : settings.primaryThickness
  const cornerRadius = layer ? layer.cornerRadius : settings.regionCornerRadius
  const hasShadow = layer ? layer.hasShadow : settings.borderShadowEnabled

  return (
    <div className="flex flex-col gap-3">
      <ColorPicker
        label="Stroke color"
        value={color}
        onChange={(hex) => {
          onUpdateSettings({ primaryColorHex: hex })
          if (layer) onUpdateLayer({ color: hex })
        }}
      />
      <SliderRow
        label="Thickness"
        isMain
        valueText={`${Math.round(thickness)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.thicknessMin}
        max={EDITOR_LIMITS.thicknessMax}
        value={Math.round(thickness)}
        onChange={(val) => {
          onUpdateSettings({ primaryThickness: val })
          if (layer) onUpdateLayer({ thickness: val })
        }}
      />
      <SliderRow
        label="Corner radius"
        valueText={`${Math.round(cornerRadius)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.cornerRadiusMin}
        max={EDITOR_LIMITS.cornerRadiusMax}
        value={Math.round(cornerRadius)}
        onChange={(val) => {
          onUpdateSettings({ regionCornerRadius: val })
          if (layer) onUpdateLayer({ cornerRadius: val })
        }}
      />
      <ToggleRow
        label="Drop shadow"
        checked={hasShadow}
        onCheckedChange={(checked) => {
          onUpdateSettings({ borderShadowEnabled: checked })
          if (layer) onUpdateLayer({ hasShadow: checked })
        }}
      />
    </div>
  )
}

function BlurInspector({
  layer,
  settings,
  onUpdateSettings,
  onUpdateLayer,
}: {
  layer: Extract<Layer, { type: "blur" }> | null
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  onUpdateLayer: (patch: Partial<Extract<Layer, { type: "blur" }>>) => void
}) {
  const radius = layer ? layer.radius : settings.blurRadius
  const feather = layer ? layer.feather : settings.blurFeather
  const cornerRadius = layer ? layer.cornerRadius : settings.regionCornerRadius

  return (
    <div className="flex flex-col gap-3">
      <SliderRow
        label="Blur radius"
        isMain
        valueText={`${Math.round(radius)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.blurRadiusMin}
        max={EDITOR_LIMITS.blurRadiusMax}
        value={Math.round(radius)}
        onChange={(val) => {
          onUpdateSettings({ blurRadius: val })
          if (layer) onUpdateLayer({ radius: val })
        }}
      />
      <SliderRow
        label="Edge feather"
        valueText={`${Math.round(feather)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.blurFeatherMin}
        max={EDITOR_LIMITS.blurFeatherMax}
        value={Math.round(feather)}
        onChange={(val) => {
          onUpdateSettings({ blurFeather: val })
          if (layer) onUpdateLayer({ feather: val })
        }}
      />
      <SliderRow
        label="Corner radius"
        valueText={`${Math.round(cornerRadius)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.cornerRadiusMin}
        max={EDITOR_LIMITS.cornerRadiusMax}
        value={Math.round(cornerRadius)}
        onChange={(val) => {
          onUpdateSettings({ regionCornerRadius: val })
          if (layer) onUpdateLayer({ cornerRadius: val })
        }}
      />
      <ToggleRow
        label="Invert (blur outside)"
        checked={settings.blurInvertMode}
        onCheckedChange={(checked) => onUpdateSettings({ blurInvertMode: checked })}
      />
    </div>
  )
}

function HighlightInspector({
  layer,
  settings,
  onUpdateSettings,
  onUpdateLayer,
}: {
  layer: Extract<Layer, { type: "highlight" }> | null
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  onUpdateLayer: (patch: Partial<Extract<Layer, { type: "highlight" }>>) => void
}) {
  const cornerRadius = layer ? layer.cornerRadius : settings.regionCornerRadius

  return (
    <div className="flex flex-col gap-3">
      <SliderRow
        label="Dim strength"
        isMain
        valueText={`${settings.highlightDimPercent}%`}
        min={EDITOR_LIMITS.highlightDimMin}
        max={EDITOR_LIMITS.highlightDimMax}
        value={settings.highlightDimPercent}
        onChange={(val) => onUpdateSettings({ highlightDimPercent: val })}
      />
      <SliderRow
        label="Corner radius"
        valueText={`${Math.round(cornerRadius)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.cornerRadiusMin}
        max={EDITOR_LIMITS.cornerRadiusMax}
        value={Math.round(cornerRadius)}
        onChange={(val) => {
          onUpdateSettings({ regionCornerRadius: val })
          if (layer) onUpdateLayer({ cornerRadius: val })
        }}
      />
      <ToggleRow
        label="Invert (dim inside)"
        checked={settings.highlightInvertMode}
        onCheckedChange={(checked) => onUpdateSettings({ highlightInvertMode: checked })}
      />
    </div>
  )
}

function MagnifierInspector({
  layer,
  settings,
  onUpdateSettings,
  onUpdateLayer,
}: {
  layer: Extract<Layer, { type: "magnifier" }> | null
  settings: EditorUiSettings
  onUpdateSettings: (patch: Partial<EditorUiSettings>) => void
  onUpdateLayer: (
    updater: (layer: Extract<Layer, { type: "magnifier" }>) => Extract<Layer, { type: "magnifier" }>,
    undoKey?: string,
  ) => void
}) {
  const shape: MagnifierShape = layer
    ? layer.shape
    : normalizeMagnifierShape(settings.magnifierShape)
  const zoom = layer ? layer.zoom : settings.magnifierZoom
  const color = layer ? layer.color : normalizeHexColor(settings.primaryColorHex)
  const thickness = layer ? layer.thickness : settings.primaryThickness
  const hasShadow = layer ? layer.hasShadow : settings.magnifierShadowEnabled

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Shape</span>
        <div className="grid grid-cols-2 gap-1.5">
          {(["Circle", "Rectangle"] as MagnifierShape[]).map((item) => (
            <Button
              key={item}
              size="xs"
              variant={shape === item ? "secondary" : "outline"}
              onClick={() => {
                onUpdateSettings({ magnifierShape: item })
                if (layer) {
                  onUpdateLayer((prev) => {
                    if (item === "Circle") {
                      const side = Math.min(prev.source.width, prev.source.height)
                      const lSide = Math.round(side * prev.zoom)
                      return {
                        ...prev,
                        shape: item,
                        source: { ...prev.source, width: side, height: side },
                        loupe: { ...prev.loupe, width: lSide, height: lSide },
                      }
                    }
                    return { ...prev, shape: item }
                  })
                }
              }}
            >
              {item}
            </Button>
          ))}
        </div>
      </div>

      <SliderRow
        label="Magnification"
        isMain
        valueText={`${zoom.toFixed(1)}×`}
        min={EDITOR_LIMITS.magnifierZoomMin}
        max={EDITOR_LIMITS.magnifierZoomMax}
        step={0.1}
        value={zoom}
        onChange={(val) => {
          const rounded = Math.round(val * 10) / 10
          onUpdateSettings({ magnifierZoom: rounded })
          if (layer) {
            onUpdateLayer((prev) => {
              const cx = prev.loupe.x + prev.loupe.width / 2
              const cy = prev.loupe.y + prev.loupe.height / 2
              const w = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(prev.source.width * rounded))
              const h = Math.max(EDITOR_LIMITS.minRegionSize, Math.round(prev.source.height * rounded))
              return {
                ...prev,
                zoom: rounded,
                loupe: { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), width: w, height: h },
              }
            }, "zoom")
          }
        }}
      />

      <ColorPicker
        label="Frame color"
        value={color}
        onChange={(hex) => {
          onUpdateSettings({ primaryColorHex: hex })
          if (layer) onUpdateLayer((prev) => ({ ...prev, color: hex }))
        }}
      />

      <SliderRow
        label="Frame thickness"
        valueText={`${Math.round(thickness)} px`}
        numericUnit="px"
        min={EDITOR_LIMITS.thicknessMin}
        max={EDITOR_LIMITS.thicknessMax}
        value={Math.round(thickness)}
        onChange={(val) => {
          onUpdateSettings({ primaryThickness: val })
          if (layer) onUpdateLayer((prev) => ({ ...prev, thickness: val }), "thickness")
        }}
      />

      <ToggleRow
        label="Drop shadow"
        checked={hasShadow}
        onCheckedChange={(checked) => {
          onUpdateSettings({ magnifierShadowEnabled: checked })
          if (layer) onUpdateLayer((prev) => ({ ...prev, hasShadow: checked }))
        }}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Layer list helpers
// ---------------------------------------------------------------------------

function contextHeading(context: EditorTool, isSelection: boolean): string {
  const map: Record<EditorTool, string> = {
    canvas: "Canvas",
    text: "Text",
    arrow: "Arrow",
    border: "Border",
    highlight: "Highlight",
    blur: "Blur",
    magnifier: "Magnifier",
    crop: "Crop",
    resize: "Resize",
    color: "Color Picker",
  }
  return isSelection ? `${map[context]} Layer` : map[context]
}

function layerSwatchColor(layer: Layer): string | null {
  switch (layer.type) {
    case "text":
    case "border":
    case "arrow":
    case "magnifier":
      return layer.color
    case "blur":
    case "highlight":
      return null
  }
}

function layerIcon(type: Layer["type"]) {
  switch (type) {
    case "text":
      return <TypeIcon className="size-3.5 shrink-0 text-muted-foreground" />
    case "border":
      return <SquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
    case "blur":
      return <WandSparklesIcon className="size-3.5 shrink-0 text-muted-foreground" />
    case "highlight":
      return <HighlighterIcon className="size-3.5 shrink-0 text-muted-foreground" />
    case "arrow":
      return <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
    case "magnifier":
      return <ZoomInIcon className="size-3.5 shrink-0 text-muted-foreground" />
  }
}

function layerLabel(layer: Layer): string {
  switch (layer.type) {
    case "text": {
      const clean = layer.text.replace(/\s+/g, " ").trim()
      if (!clean) return "Text"
      return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean
    }
    case "border":
      return `Border ${layer.rect.width}×${layer.rect.height}`
    case "blur":
      return `Blur ${layer.rect.width}×${layer.rect.height}`
    case "highlight":
      return `Highlight ${layer.rect.width}×${layer.rect.height}`
    case "arrow":
      return isArrowStraight(layer) ? "Arrow" : "Curved Arrow"
    case "magnifier":
      return `Magnifier ${layer.zoom.toFixed(1)}×`
  }
}
