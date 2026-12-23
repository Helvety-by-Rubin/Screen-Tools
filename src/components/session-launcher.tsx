import {
  AppWindowIcon,
  CameraIcon,
  Minimize2Icon,
  MousePointerClickIcon,
  PenLineIcon,
  SquareIcon,
} from "lucide-react"
import { toast } from "sonner"

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenuButton,
} from "@/components/ui/sidebar"
import { useLiveCursor } from "@/hooks/use-live-cursor"
import { errorMessage, startSession } from "@/lib/api"
import { IS_WINDOWS } from "@/lib/platform"
import type { AppSettings, SessionKind } from "@/lib/types"

const TOOLS: { kind: SessionKind; label: string; action: string; icon: typeof CameraIcon }[] = [
  { kind: "screenshot", label: "Screenshot", action: "take a screenshot", icon: CameraIcon },
  { kind: "liveDraw", label: "Live Draw", action: "start Live Draw", icon: PenLineIcon },
]
if (IS_WINDOWS) {
  TOOLS.push({
    kind: "liveCursor",
    label: "Live Cursor",
    action: "start Live Cursor",
    icon: MousePointerClickIcon,
  })
}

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

/** The hotkey that starts a tool, or nothing while it is off or not available. */
function activeHotkey(settings: AppSettings, kind: SessionKind) {
  if (!IS_WINDOWS || !settings.globalHotkeyListenersEnabled) {
    return undefined
  }
  const [enabled, hotkey] = {
    screenshot: [settings.captureHotkeyEnabled, settings.screenshotHotkey] as const,
    liveDraw: [settings.liveDrawEnabled, settings.liveDrawHotkey] as const,
    liveCursor: [settings.liveCursorEnabled, settings.liveCursorHotkey] as const,
  }[kind]
  return enabled ? hotkey.display : undefined
}

/** Starts a screenshot, Live Draw, or Live Cursor, with the app minimized first or left on screen. */
export function SessionLauncher({ settings }: { settings: AppSettings }) {
  const liveCursorOn = useLiveCursor()

  return TOOLS.map(({ kind, label, action, icon: ToolIcon }) => {
    const hotkey = activeHotkey(settings, kind)
    return (
      <SidebarGroup key={kind}>
        {/* The icon stays when the sidebar is collapsed, to tell the groups apart. */}
        <SidebarGroupLabel className="gap-2 group-data-[collapsible=icon]:mt-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:opacity-100">
          <ToolIcon />
          <span className="truncate group-data-[collapsible=icon]:hidden" title={hotkey}>
            {hotkey ? `${label} (${hotkey})` : label}
          </span>
        </SidebarGroupLabel>
        <SidebarGroupContent
          role="group"
          aria-label={label}
          className="flex divide-x divide-sidebar-border overflow-hidden rounded-md bg-background ring-1 ring-sidebar-border group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:divide-x-0 group-data-[collapsible=icon]:divide-y"
        >
          {kind === "liveCursor" && liveCursorOn ? (
            <LauncherButton
              label="Stop"
              description="Stop Live Cursor"
              icon={SquareIcon}
              onClick={() => void launch(kind, false)}
            />
          ) : (
            MODES.map(({ minimizeApp, label: mode, icon }) => (
              <LauncherButton
                key={mode}
                label={mode}
                description={`${mode} and ${action}`}
                icon={icon}
                onClick={() => void launch(kind, minimizeApp)}
              />
            ))
          )}
        </SidebarGroupContent>
      </SidebarGroup>
    )
  })
}

function LauncherButton({
  label,
  description,
  icon: Icon,
  onClick,
}: {
  label: string
  description: string
  icon: typeof CameraIcon
  onClick: () => void
}) {
  return (
    <SidebarMenuButton
      aria-label={description}
      tooltip={description}
      className="justify-center rounded-none focus-visible:ring-inset"
      onClick={onClick}
    >
      <Icon />
      <span className="group-data-[collapsible=icon]:hidden">{label}</span>
    </SidebarMenuButton>
  )
}
