import { useCallback, useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"
import { openUrl } from "@tauri-apps/plugin-opener"
import { toast } from "sonner"

import { errorMessage, getUpdateStatus, installUpdate } from "@/lib/api"
import type { UpdateStatus } from "@/lib/types"

const RELEASES_URL = "https://github.com/Helvety-by-Rubin/Screen-Tools/releases"

export function releaseUrl(version: string) {
  return `${RELEASES_URL}/tag/v${version}`
}

export function useUpdate() {
  const [status, setStatus] = useState<UpdateStatus>({ state: "idle" })

  useEffect(() => {
    let active = true
    const unlisten = listen<UpdateStatus>("update-status", (event) => setStatus(event.payload))
    void unlisten
      .then(getUpdateStatus)
      .then((current) => {
        if (active) setStatus(current)
      })
      .catch(() => {})
    return () => {
      active = false
      void unlisten.then((stop) => stop())
    }
  }, [])

  const apply = useCallback(async () => {
    try {
      if (status.state === "available" && status.manual) {
        await openUrl(releaseUrl(status.version))
      } else {
        await installUpdate()
      }
    } catch (error) {
      toast.error(errorMessage(error, "Could not install the update"))
    }
  }, [status])

  return {
    status,
    apply,
    busy: status.state === "downloading" || status.state === "installing",
  }
}

export function updateLabel(status: UpdateStatus) {
  switch (status.state) {
    case "idle":
      return ""
    case "available":
      return status.manual ? `Get ${status.version}` : `Update to ${status.version}`
    case "downloading":
      return status.percent === null ? "Downloading…" : `Downloading ${status.percent}%`
    case "ready":
      return "Restart to update"
    case "installing":
      return "Installing…"
  }
}
