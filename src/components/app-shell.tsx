import {
  CameraIcon,
  InfoIcon,
  ImagesIcon,
  PenLineIcon,
  SettingsIcon,
} from "lucide-react"

import {
  Sidebar,
  SidebarContent,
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
import type { RouteId } from "@/lib/types"

type AppShellProps = {
  route: RouteId
  onRouteChange: (route: RouteId) => void
  listenersEnabled: boolean
  children: React.ReactNode
}

export function AppShell({
  route,
  onRouteChange,
  listenersEnabled,
  children,
}: AppShellProps) {
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon" className="border-r">
        <SidebarHeader className="px-3 py-4">
          <div className="flex flex-col gap-0.5 px-1">
            <span className="text-sm font-medium">Helvety</span>
            <span className="text-xs text-muted-foreground">Screen Tools</span>
          </div>
        </SidebarHeader>
        <SidebarContent>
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
          {!listenersEnabled ? (
            <p className="px-4 text-xs text-muted-foreground">
              Global hotkeys are off.
            </p>
          ) : null}
        </SidebarContent>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0 bg-background">{children}</SidebarInset>
    </SidebarProvider>
  )
}
