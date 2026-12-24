import { useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"

import { isScreenVideoOn } from "@/lib/api"

/** Whether a video is being recorded or about to be; the hotkey and the tray menu can change it too. */
export function useScreenVideo() {
  const [on, setOn] = useState(false)

  useEffect(() => {
    let active = true
    const unlisten = listen<boolean>("screen-video-changed", (event) => setOn(event.payload))
    void unlisten
      .then(isScreenVideoOn)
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
