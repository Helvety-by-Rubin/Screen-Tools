import { useState } from "react"

const KEY_PREFIX = "dismissed:"

function wasDismissed(id: string) {
  try {
    return localStorage.getItem(KEY_PREFIX + id) !== null
  } catch {
    return false
  }
}

/** Whether the user closed a note, remembered on this device so it never comes back. */
export function useDismissed(id: string) {
  const [dismissed, setDismissed] = useState(() => wasDismissed(id))

  function dismiss() {
    setDismissed(true)
    try {
      localStorage.setItem(KEY_PREFIX + id, "1")
    } catch {
      // The note stays closed until the app restarts.
    }
  }

  return [dismissed, dismiss] as const
}
