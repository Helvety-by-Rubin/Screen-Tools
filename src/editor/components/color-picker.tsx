import { useId } from "react"

import { COLOR_PRESETS, normalizeHexColor } from "../types"

type ColorPickerProps = {
  label: string
  value: string
  onChange: (hex: string) => void
}

export function ColorPicker({ label, value, onChange }: ColorPickerProps) {
  const inputId = useId()
  const normalized = normalizeHexColor(value)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-muted-foreground">{normalized}</span>
          <label
            htmlFor={inputId}
            className="relative flex size-5 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-white/20 shadow-xs transition-transform hover:scale-105"
            style={{ backgroundColor: normalized }}
            title="Pick custom color"
          >
            <input
              id={inputId}
              type="color"
              value={normalized}
              onChange={(event) => onChange(event.target.value.toUpperCase())}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
        </div>
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {COLOR_PRESETS.map((preset) => {
          const active = normalized === preset.hex
          return (
            <button
              key={preset.hex}
              type="button"
              title={`${preset.name} (${preset.hex})`}
              aria-label={preset.name}
              aria-pressed={active}
              onClick={() => onChange(preset.hex)}
              className={`h-6 w-full rounded-md border transition-all ${
                active
                  ? "scale-105 border-white ring-2 ring-white/40"
                  : "border-white/15 hover:scale-105 hover:border-white/40"
              }`}
              style={{ backgroundColor: preset.hex }}
            />
          )
        })}
      </div>
    </div>
  )
}
