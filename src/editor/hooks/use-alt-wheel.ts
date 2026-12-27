import { useEffect, useEffectEvent, useRef } from "react"

import { stepSliderValue, wheelSteps } from "../wheel-step"

/** Slider driven by {@link useAltWheel}. */
interface UseAltWheelOptions {
  readonly enabled: boolean
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  readonly onChange: (value: number) => void
}

/** Changes a slider by holding Alt and scrolling anywhere in the editor. */
export function useAltWheel({
  enabled,
  value,
  min,
  max,
  step,
  onChange,
}: UseAltWheelOptions): void {
  // Kept between renders, so that fast scrolling does not lose steps.
  const latestValue = useRef(value)
  const travel = useRef(0)

  useEffect(() => {
    latestValue.current = value
  })

  const handleWheel = useEffectEvent((event: WheelEvent): boolean => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return false
    }
    // Already handled, in the middle of a drag, or behind a confirmation.
    if (event.defaultPrevented || event.buttons !== 0) return false
    if (document.querySelector('[role="alertdialog"]')) return false

    event.preventDefault()
    const result = wheelSteps(travel.current, event.deltaY, event.deltaMode)
    travel.current = result.travel
    if (result.steps !== 0) {
      const current = latestValue.current
      const next = stepSliderValue(current, result.steps, { min, max, step })
      // A typed value may lie above the slider range; scrolling up keeps it.
      if ((next - current) * result.steps > 0) {
        latestValue.current = next
        onChange(next)
      }
    }
    return true
  })

  useEffect(() => {
    if (!enabled) return
    let scrolled = false

    const onWheel = (event: WheelEvent) => {
      if (handleWheel(event)) scrolled = true
    }
    // Releasing Alt on its own would move the focus to the window menu.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return
      if (scrolled) event.preventDefault()
      scrolled = false
    }

    window.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("keyup", onKeyUp)
    return () => {
      window.removeEventListener("wheel", onWheel)
      window.removeEventListener("keyup", onKeyUp)
    }
  }, [enabled])
}
