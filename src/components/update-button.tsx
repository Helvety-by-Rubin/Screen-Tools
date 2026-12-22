import { DownloadIcon, RotateCwIcon } from "lucide-react"

import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { updateLabel, useUpdate } from "@/hooks/use-update"

/** Shown in the sidebar only while there is an update to act on. */
export function UpdateButton() {
  const { status, apply, busy } = useUpdate()
  if (status.state === "idle") return null

  const label = updateLabel(status)
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          variant="outline"
          disabled={busy}
          tooltip={label}
          onClick={() => void apply()}
        >
          {busy ? <Spinner /> : status.state === "ready" ? <RotateCwIcon /> : <DownloadIcon />}
          <span className="tabular-nums">{label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
