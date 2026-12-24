import { useEffect, useState } from "react"

import { listSoundDevices } from "@/lib/api"
import type { SoundDevices } from "@/lib/types"

/** The connected sound devices, or null while they load. Looks again when the window gets the focus. */
export function useSoundDevices() {
  const [devices, setDevices] = useState<SoundDevices | null>(null)

  useEffect(() => {
    let active = true
    const load = () =>
      void listSoundDevices()
        .catch((): SoundDevices => ({ outputs: [], microphones: [] }))
        .then((found) => {
          if (active) setDevices(found)
        })
    load()
    window.addEventListener("focus", load)
    return () => {
      active = false
      window.removeEventListener("focus", load)
    }
  }, [])

  return devices
}
