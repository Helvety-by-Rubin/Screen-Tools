import { useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"

import { isLiveCursorOn } from "@/lib/api"

/** Whether Live Cursor is on; the hotkey and the tray menu can change it too. */
export function useLiveCursor() {
  const [on, setOn] = useState(false)

  useEffect(() => {
    let active = true
    const unlisten = listen<boolean>("live-cursor-changed", (event) => setOn(event.payload))
    void unlisten
      .then(isLiveCursorOn)
      .then((current) => {
        if (active) {
          setOn(current)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
      void unlisten.then((stop) => stop())
    }
  }, [])

  return on
}
