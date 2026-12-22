import { AppWindowIcon, CameraIcon, Minimize2Icon, PenLineIcon } from "lucide-react"
import { toast } from "sonner"

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenuButton,
} from "@/components/ui/sidebar"
import { errorMessage, startSession } from "@/lib/api"
import type { SessionKind } from "@/lib/types"

const TOOLS: { kind: SessionKind; label: string; action: string; icon: typeof CameraIcon }[] = [
  { kind: "screenshot", label: "Screenshot", action: "take a screenshot", icon: CameraIcon },
  { kind: "liveDraw", label: "Live Draw", action: "start Live Draw", icon: PenLineIcon },
]

const MODES = [
  { minimizeApp: true, label: "Minimize", icon: Minimize2Icon },
  { minimizeApp: false, label: "Keep open", icon: AppWindowIcon },
]

async function launch(kind: SessionKind, minimizeApp: boolean) {
  try {
    await startSession(kind, minimizeApp)
  } catch (error: unknown) {
    toast.error(errorMessage(error, "Could not start the session"))
  }
}

/** Starts a screenshot or Live Draw, with the app minimized first or left on screen. */
export function SessionLauncher() {
  return TOOLS.map(({ kind, label, action, icon: ToolIcon }) => (
    <SidebarGroup key={kind}>
      {/* The icon stays when the sidebar is collapsed, to tell the two groups apart. */}
      <SidebarGroupLabel className="gap-2 group-data-[collapsible=icon]:mt-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:opacity-100">
        <ToolIcon />
        <span className="group-data-[collapsible=icon]:hidden">{label}</span>
      </SidebarGroupLabel>
      <SidebarGroupContent
        role="group"
        aria-label={label}
        className="flex divide-x divide-sidebar-border overflow-hidden rounded-md bg-background ring-1 ring-sidebar-border group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:divide-x-0 group-data-[collapsible=icon]:divide-y"
      >
        {MODES.map(({ minimizeApp, label: mode, icon: ModeIcon }) => {
          const description = `${mode} and ${action}`
          return (
            <SidebarMenuButton
              key={mode}
              aria-label={description}
              tooltip={description}
              className="justify-center rounded-none focus-visible:ring-inset"
              onClick={() => void launch(kind, minimizeApp)}
            >
              <ModeIcon />
              <span className="group-data-[collapsible=icon]:hidden">{mode}</span>
            </SidebarMenuButton>
          )
        })}
      </SidebarGroupContent>
    </SidebarGroup>
  ))
}
