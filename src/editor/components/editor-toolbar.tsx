import {
  ArrowUpRightIcon,
  CropIcon,
  DropletIcon,
  HighlighterIcon,
  Maximize2Icon,
  MinusIcon,
  MousePointer2Icon,
  PlusIcon,
  Redo2Icon,
  ScalingIcon,
  SquareIcon,
  TypeIcon,
  Undo2Icon,
  WandSparklesIcon,
  ZoomInIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"

import { EDITOR_LIMITS, type EditorTool } from "../types"

type ToolDefinition = {
  id: EditorTool
  label: string
  shortcut: string
  icon: typeof TypeIcon
  group: "draw" | "transform"
}

const TOOLS: ToolDefinition[] = [
  { id: "canvas", label: "Select", shortcut: "V", icon: MousePointer2Icon, group: "draw" },
  { id: "text", label: "Text", shortcut: "T", icon: TypeIcon, group: "draw" },
  { id: "arrow", label: "Arrow", shortcut: "A", icon: ArrowUpRightIcon, group: "draw" },
  { id: "border", label: "Border", shortcut: "B", icon: SquareIcon, group: "draw" },
  { id: "highlight", label: "Highlight", shortcut: "H", icon: HighlighterIcon, group: "draw" },
  { id: "blur", label: "Blur", shortcut: "U", icon: WandSparklesIcon, group: "draw" },
  { id: "magnifier", label: "Magnifier", shortcut: "M", icon: ZoomInIcon, group: "draw" },
  { id: "crop", label: "Crop", shortcut: "C", icon: CropIcon, group: "transform" },
  { id: "resize", label: "Resize", shortcut: "R", icon: ScalingIcon, group: "transform" },
  { id: "color", label: "Color", shortcut: "I", icon: DropletIcon, group: "transform" },
]

type EditorToolbarProps = {
  tool: EditorTool
  onSelectTool: (tool: EditorTool) => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  zoom: number
  onZoomBy: (factor: number) => void
  onZoomResetFit: () => void
  onZoomActualSize: () => void
  hasCrop: boolean
}

export function EditorToolbar({
  tool,
  onSelectTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  zoom,
  onZoomBy,
  onZoomResetFit,
  onZoomActualSize,
  hasCrop,
}: EditorToolbarProps) {
  const drawTools = TOOLS.filter((item) => item.group === "draw")
  const transformTools = TOOLS.filter((item) => item.group === "transform")

  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/80 bg-card/80 px-3 backdrop-blur-md">
      <div className="flex items-center gap-1">
        {drawTools.map((item) => {
          const Icon = item.icon
          const active = tool === item.id
          return (
            <Button
              key={item.id}
              size="sm"
              variant={active ? "secondary" : "ghost"}
              aria-pressed={active}
              title={`${item.label} (${item.shortcut})`}
              className={
                active
                  ? "bg-primary/15 text-foreground ring-1 ring-white/15 hover:bg-primary/20"
                  : "text-muted-foreground hover:text-foreground"
              }
              onClick={() => onSelectTool(item.id)}
            >
              <Icon className="size-3.5" data-icon="inline-start" />
              <span>{item.label}</span>
            </Button>
          )
        })}
      </div>

      <Separator orientation="vertical" className="mx-1 h-5 data-vertical:self-center" />

      <div className="flex items-center gap-1">
        {transformTools.map((item) => {
          const Icon = item.icon
          const active = tool === item.id
          const showDot = item.id === "crop" && hasCrop
          return (
            <Button
              key={item.id}
              size="sm"
              variant={active ? "secondary" : "ghost"}
              aria-pressed={active}
              title={`${item.label} (${item.shortcut})`}
              className={
                active
                  ? "relative bg-primary/15 text-foreground ring-1 ring-white/15 hover:bg-primary/20"
                  : "relative text-muted-foreground hover:text-foreground"
              }
              onClick={() => onSelectTool(item.id)}
            >
              <Icon className="size-3.5" data-icon="inline-start" />
              <span>{item.label}</span>
              {showDot ? (
                <span className="ml-1 inline-block size-1.5 rounded-full bg-[#FF0066]" />
              ) : null}
            </Button>
          )
        })}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
        <div className="flex items-center gap-0.5 rounded-lg border border-border/80 bg-background/60 p-0.5">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Zoom out"
            title="Zoom out (Ctrl/Shift + Scroll)"
            disabled={zoom <= EDITOR_LIMITS.minZoom}
            onClick={() => onZoomBy(1 / EDITOR_LIMITS.zoomStep)}
          >
            <MinusIcon className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            className="min-w-12 font-mono text-xs tabular-nums"
            title="Fit to window (Ctrl+0)"
            onClick={onZoomResetFit}
          >
            {Math.round(zoom * 100)}%
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Zoom in"
            title="Zoom in (Ctrl/Shift + Scroll)"
            disabled={zoom >= EDITOR_LIMITS.maxZoom}
            onClick={() => onZoomBy(EDITOR_LIMITS.zoomStep)}
          >
            <PlusIcon className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Actual size (1:1)"
            title="Actual pixel size 1:1 (Ctrl+1)"
            onClick={onZoomActualSize}
          >
            <Maximize2Icon className="size-3" />
          </Button>
        </div>

        <Separator orientation="vertical" className="mx-0.5 h-5 data-vertical:self-center" />

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={!canUndo}
            onClick={onUndo}
          >
            <Undo2Icon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Redo"
            title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            disabled={!canRedo}
            onClick={onRedo}
          >
            <Redo2Icon className="size-4" />
          </Button>
        </div>
      </div>
    </header>
  )
}
