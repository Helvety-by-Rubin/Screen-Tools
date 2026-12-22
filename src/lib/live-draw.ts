import type { LiveDrawBrush } from "@/lib/types"

export type BrushSetting = keyof LiveDrawBrush

export const BRUSH_SETTINGS: readonly BrushSetting[] = ["thickness", "speed", "saturation"]

/** The limits match the validation in `src-tauri/src/settings.rs`. */
export const BRUSH_RANGES: Record<BrushSetting, { min: number; max: number; step: number }> = {
  thickness: { min: 1, max: 24, step: 1 },
  speed: { min: 0, max: 300, step: 25 },
  saturation: { min: 0, max: 100, step: 10 },
}

export function stepBrush(brush: LiveDrawBrush, setting: BrushSetting, steps: number): LiveDrawBrush {
  const { min, max, step } = BRUSH_RANGES[setting]
  return { ...brush, [setting]: Math.min(max, Math.max(min, brush[setting] + steps * step)) }
}
