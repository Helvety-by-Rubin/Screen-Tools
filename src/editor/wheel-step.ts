/** Wheel travel (px) that counts as one step; adds up small trackpad movements. */
const WHEEL_STEP_PX = 40

/**
 * Turns wheel movement into whole steps: `1` for up, `-1` for down, `0` while the
 * movement is still too small. A mouse wheel notch is always exactly one step.
 */
export function wheelSteps(
  travel: number,
  deltaY: number,
  deltaMode: number
): { steps: -1 | 0 | 1; travel: number } {
  // Lines or pages instead of pixels: every event is a wheel notch.
  const delta = deltaMode === 0 ? deltaY : Math.sign(deltaY) * WHEEL_STEP_PX
  // A change of direction starts over.
  const total = travel * delta < 0 ? delta : travel + delta
  if (Math.abs(total) < WHEEL_STEP_PX) return { steps: 0, travel: total }
  return { steps: total < 0 ? 1 : -1, travel: 0 }
}

/** Moves a slider value by one step, within its range and without float noise. */
export function stepSliderValue(
  value: number,
  direction: number,
  { min, max, step }: { min: number; max: number; step: number }
): number {
  const next = Math.min(max, Math.max(min, value + direction * step))
  return Number(next.toFixed(4))
}
