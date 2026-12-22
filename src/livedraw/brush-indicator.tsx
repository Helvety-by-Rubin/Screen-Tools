import { paletteGradient } from "@/lib/chrome"
import { BRUSH_RANGES, type BrushSetting } from "@/lib/live-draw"
import type { LiveDrawBrush, Rect } from "@/lib/types"
import { cn } from "@/lib/utils"

const LABELS: Record<BrushSetting, string> = {
  thickness: "Size",
  speed: "Speed",
  saturation: "Color",
}

type BrushIndicatorProps = {
  brush: LiveDrawBrush
  defaults: LiveDrawBrush
  settings: readonly BrushSetting[]
  /** Monitor to show the indicator on, as fractions of the overlay window. */
  area: Rect
  visible: boolean
}

export function BrushIndicator({ brush, defaults, settings, area, visible }: BrushIndicatorProps) {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed flex items-center justify-end pr-6"
      style={{
        left: `${area.x * 100}%`,
        top: `${area.y * 100}%`,
        width: `${area.width * 100}%`,
        height: `${area.height * 100}%`,
      }}
    >
      <div
        className={cn(
          "flex rounded-3xl border border-white/15 bg-black/65 px-1.5 py-4 text-white transition-opacity",
          visible ? "opacity-100 duration-100" : "opacity-0 duration-500",
        )}
      >
        {settings.map((setting) => (
          <BrushBar
            key={setting}
            setting={setting}
            value={brush[setting]}
            defaultValue={defaults[setting]}
            saturation={brush.saturation}
          />
        ))}
      </div>
    </div>
  )
}

function BrushBar({
  setting,
  value,
  defaultValue,
  saturation,
}: {
  setting: BrushSetting
  value: number
  defaultValue: number
  saturation: number
}) {
  const { min, max } = BRUSH_RANGES[setting]
  const percent = (of: number) => `${((of - min) / (max - min)) * 100}%`
  return (
    <div className="flex w-11 flex-col items-center gap-2.5">
      <span className="text-xs font-medium tabular-nums">
        {setting === "thickness" ? value : `${value}%`}
      </span>
      <div className="relative h-36 w-1.5 rounded-full bg-white/20">
        <div
          className="absolute inset-x-0 bottom-0 rounded-full transition-[height] duration-100"
          style={{ height: percent(value), background: paletteGradient(saturation / 100) }}
        />
        <div
          className="absolute -inset-x-1 h-px translate-y-1/2 bg-white/60"
          style={{ bottom: percent(defaultValue) }}
        />
      </div>
      <span className="text-[10px] text-white/70">{LABELS[setting]}</span>
    </div>
  )
}
