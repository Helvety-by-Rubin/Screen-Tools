import {
  AppWindowIcon,
  CameraIcon,
  Minimize2Icon,
  MousePointerClickIcon,
  PenLineIcon,
  SquareIcon,
  VideoIcon,
} from "lucide-react"
import { toast } from "sonner"

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenuButton,
} from "@/components/ui/sidebar"
import { useLiveCursor } from "@/hooks/use-live-cursor"
import { useScreenVideo } from "@/hooks/use-screen-video"
import { errorMessage, startSession } from "@/lib/api"
import { activeHotkey } from "@/lib/hotkeys"
import { IS_WINDOWS } from "@/lib/platform"
import type { AppSettings, SessionKind } from "@/lib/types"

const TOOLS: { kind: SessionKind; label: string; action: string; icon: typeof CameraIcon }[] = [
  { kind: "screenshot", label: "Screenshot", action: "take a screenshot", icon: CameraIcon },
  { kind: "liveDraw", label: "Live Draw", action: "start Live Draw", icon: PenLineIcon },
]
if (IS_WINDOWS) {
  TOOLS.splice(1, 0, {
    kind: "screenVideo",
    label: "Screen Video",
    action: "record a video",
    icon: VideoIcon,
  })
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

/** Starts a screenshot, Screen Video, Live Draw, or Live Cursor, with the app minimized first or left on screen. */
export function SessionLauncher({ settings }: { settings: AppSettings }) {
  const running: Partial<Record<SessionKind, boolean>> = {
    liveCursor: useLiveCursor(),
    screenVideo: useScreenVideo(),
  }

  return TOOLS.map(({ kind, label, action, icon: ToolIcon }) => {
    const hotkey = activeHotkey(settings, kind)
    return (
      <SidebarGroup key={kind}>
        <SidebarGroupLabel className="gap-2">
          <ToolIcon />
          <span className="truncate" title={hotkey}>
            {hotkey ? `${label} (${hotkey})` : label}
          </span>
        </SidebarGroupLabel>
        <SidebarGroupContent
          role="group"
          aria-label={label}
          className="flex divide-x divide-sidebar-border overflow-hidden rounded-md bg-background ring-1 ring-sidebar-border"
        >
          {running[kind] ? (
            <LauncherButton
              label="Stop"
              description={`Stop ${label}`}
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
      className="justify-center rounded-none focus-visible:ring-inset"
      onClick={onClick}
    >
      <Icon />
      <span>{label}</span>
    </SidebarMenuButton>
  )
}
