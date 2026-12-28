import { useCallback, useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { WelcomeTour } from "@/components/tour/welcome-tour"
import { Toaster } from "@/components/ui/sonner"
import { useDismissed } from "@/hooks/use-dismissed"
import { errorMessage, getSettings, saveSettings } from "@/lib/api"
import type { AppSettings, RouteId, SessionNotice } from "@/lib/types"
import { AboutPage } from "@/pages/about-page"
import { GalleryPage } from "@/pages/gallery-page"
import { GeneralSettingsPage } from "@/pages/general-settings-page"
import { LiveCursorSettingsPage } from "@/pages/live-cursor-settings-page"
import { LiveDrawSettingsPage } from "@/pages/livedraw-settings-page"
import { ScreenVideoSettingsPage } from "@/pages/screen-video-settings-page"
import { ScreenshotSettingsPage } from "@/pages/screenshot-settings-page"

export default function App() {
  const [route, setRoute] = useState<RouteId>("gallery")
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [tourSeen, markTourSeen] = useDismissed("welcome-tour")
  const [tourOpen, setTourOpen] = useState(!tourSeen)

  const refreshSettings = useCallback(async () => {
    setSettings(await getSettings())
  }, [])

  useEffect(() => {
    document.documentElement.classList.add("dark")
    void refreshSettings().catch((error: unknown) => {
      toast.error(errorMessage(error, "Failed to load settings"))
    })
  }, [refreshSettings])

  useEffect(() => {
    const unlistenSettings = listen<AppSettings>("settings-changed", (event) => {
      setSettings(event.payload)
    })
    const unlistenNotice = listen<SessionNotice>("session-notice", (event) => {
      const { level, message } = event.payload
      // The window can be hidden when a session fails, so problems stay until dismissed.
      toast[level](message, level === "success" ? {} : { duration: Infinity, closeButton: true })
    })
    return () => {
      void unlistenSettings.then((unlisten) => unlisten())
      void unlistenNotice.then((unlisten) => unlisten())
    }
  }, [])

  /** Returns whether the settings were saved. */
  async function persist(next: AppSettings) {
    try {
      setSettings(await saveSettings(next))
      return true
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not save the setting"))
      return false
    }
  }

  if (!settings) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background text-muted-foreground">
        Loading Screen Tools…
      </div>
    )
  }

  return (
    <>
      <AppShell route={route} onRouteChange={setRoute} settings={settings}>
        {route === "gallery" ? (
          <GalleryPage
            listenersEnabled={settings.globalHotkeyListenersEnabled}
            onOpenSettings={() => setRoute("settings-general")}
          />
        ) : null}
        {route === "settings-general" ? (
          <GeneralSettingsPage
            settings={settings}
            onChange={persist}
            onStartTour={() => setTourOpen(true)}
          />
        ) : null}
        {route === "settings-screenshot" ? (
          <ScreenshotSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {route === "settings-screenvideo" ? (
          <ScreenVideoSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {route === "settings-livedraw" ? (
          <LiveDrawSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {route === "settings-livecursor" ? (
          <LiveCursorSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {route === "about" ? <AboutPage /> : null}
      </AppShell>
      {tourOpen ? (
        <WelcomeTour
          settings={settings}
          onChange={persist}
          onClose={() => {
            setTourOpen(false)
            markTourSeen()
          }}
        />
      ) : null}
      <Toaster />
    </>
  )
}
