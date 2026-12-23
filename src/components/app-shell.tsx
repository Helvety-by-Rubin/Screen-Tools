import {
  CameraIcon,
  InfoIcon,
  ImagesIcon,
  MousePointerClickIcon,
  PenLineIcon,
  SettingsIcon,
} from "lucide-react"

import { HelvetyMark } from "@/components/helvety-mark"
import { SessionLauncher } from "@/components/session-launcher"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
} from "@/components/ui/sidebar"
import { UpdateButton } from "@/components/update-button"
import { IS_WINDOWS } from "@/lib/platform"
import type { AppSettings, RouteId } from "@/lib/types"

type AppShellProps = {
  route: RouteId
  onRouteChange: (route: RouteId) => void
  settings: AppSettings
  children: React.ReactNode
}

export function AppShell({
  route,
  onRouteChange,
  settings,
  children,
}: AppShellProps) {
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon" className="border-r">
        <SidebarHeader className="px-3 py-4">
          <div className="flex items-center gap-2 px-1">
            <HelvetyMark className="size-7 shrink-0 rounded-sm" />
            <div className="flex min-w-0 flex-col gap-0.5 group-data-[collapsible=icon]:hidden">
              <span className="text-sm font-medium">Helvety</span>
              <span className="text-xs text-muted-foreground">Screen Tools</span>
            </div>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SessionLauncher settings={settings} />
          <SidebarGroup>
            <SidebarGroupLabel>Library</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={route === "gallery"}
                    onClick={() => onRouteChange("gallery")}
                  >
                    <ImagesIcon />
                    <span>Captures</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>Settings</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={route.startsWith("settings")}
                    onClick={() => onRouteChange("settings-general")}
                  >
                    <SettingsIcon />
                    <span>Settings</span>
                  </SidebarMenuButton>
                  <SidebarMenuSub>
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        isActive={route === "settings-general"}
                        onClick={() => onRouteChange("settings-general")}
                      >
                        General
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        isActive={route === "settings-screenshot"}
                        onClick={() => onRouteChange("settings-screenshot")}
                      >
                        <CameraIcon />
                        Screenshot
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        isActive={route === "settings-livedraw"}
                        onClick={() => onRouteChange("settings-livedraw")}
                      >
                        <PenLineIcon />
                        Live Draw
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                    {IS_WINDOWS ? (
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton
                          isActive={route === "settings-livecursor"}
                          onClick={() => onRouteChange("settings-livecursor")}
                        >
                          <MousePointerClickIcon />
                          Live Cursor
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    ) : null}
                  </SidebarMenuSub>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={route === "about"}
                    onClick={() => onRouteChange("about")}
                  >
                    <InfoIcon />
                    <span>About</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          {!settings.globalHotkeyListenersEnabled ? (
            <p className="px-4 text-xs text-muted-foreground">
              Global hotkeys are off.
            </p>
          ) : null}
        </SidebarContent>
        <SidebarFooter>
          <UpdateButton />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0 bg-background">{children}</SidebarInset>
    </SidebarProvider>
  )
}
