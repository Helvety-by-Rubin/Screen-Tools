import { useCallback, useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { TitleBar } from "@/components/title-bar"
import { WelcomeTour } from "@/components/tour/welcome-tour"
import { Toaster } from "@/components/ui/sonner"
import { useDismissed } from "@/hooks/use-dismissed"
import {
  errorMessage,
  extendGlance,
  getSettings,
  isCompact,
  saveSettings,
  setCompact,
  setTourOpen as reportTourOpen,
} from "@/lib/api"
import type { AppSettings, RouteId, SessionNotice } from "@/lib/types"
import { AboutPage } from "@/pages/about-page"
import { GalleryPage } from "@/pages/gallery-page"
import { GeneralSettingsPage } from "@/pages/general-settings-page"
import { LiveCursorSettingsPage } from "@/pages/live-cursor-settings-page"
import { LiveDrawSettingsPage } from "@/pages/livedraw-settings-page"
import { ScreenVideoSettingsPage } from "@/pages/screen-video-settings-page"
import { ScreenshotSettingsPage } from "@/pages/screenshot-settings-page"

/** What counts as using the compact window. A playing video does too. */
const USE_EVENTS = ["pointerdown", "wheel", "keydown", "timeupdate"]
/** Reporting use more often than this, in milliseconds, would not make a difference. */
const USE_INTERVAL = 1000

export default function App() {
  const [route, setRoute] = useState<RouteId>("gallery")
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [compact, setCompactState] = useState(false)
  const [tourSeen, markTourSeen] = useDismissed("welcome-tour")
  const [tourOpen, setTourOpen] = useState(!tourSeen)

  const refreshSettings = useCallback(async () => {
    const [loaded, small] = await Promise.all([getSettings(), isCompact()])
    setCompactState(small)
    setSettings(loaded)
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
    const unlistenCompact = listen<boolean>("compact-changed", (event) => {
      setCompactState(event.payload)
    })
    return () => {
      void unlistenCompact.then((unlisten) => unlisten())
      void unlistenSettings.then((unlisten) => unlisten())
      void unlistenNotice.then((unlisten) => unlisten())
    }
  }, [])

  useEffect(() => {
    if (!compact) return
    let reported = -Infinity
    const report = (event: Event) => {
      if (event.timeStamp - reported < USE_INTERVAL) return
      reported = event.timeStamp
      void extendGlance()
    }
    const options = { capture: true, passive: true }
    for (const type of USE_EVENTS) window.addEventListener(type, report, options)
    return () => {
      for (const type of USE_EVENTS) window.removeEventListener(type, report, options)
    }
  }, [compact])

  useEffect(() => void reportTourOpen(tourOpen), [tourOpen])

  async function changeCompact(next: boolean) {
    try {
      await setCompact(next)
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not change the window size"))
    }
  }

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

  const titleBar = (
    <TitleBar compact={compact} onCompactChange={(next) => void changeCompact(next)} />
  )

  if (!settings) {
    return (
      <div className="flex h-svh flex-col bg-background text-muted-foreground">
        {titleBar}
        <div className="flex flex-1 items-center justify-center">Loading Screen Tools…</div>
      </div>
    )
  }

  // The compact form always shows the captures, and returns to the page that was open.
  const page = compact ? "gallery" : route

  return (
    <div className="flex h-svh flex-col">
      {titleBar}
      <AppShell
        route={route}
        onRouteChange={setRoute}
        settings={settings}
        compact={compact}
        onCompactChange={(next) => void changeCompact(next)}
      >
        {page === "gallery" ? (
          <GalleryPage
            compact={compact}
            listenersEnabled={settings.globalHotkeyListenersEnabled}
            onOpenSettings={() => setRoute("settings-general")}
          />
        ) : null}
        {page === "settings-general" ? (
          <GeneralSettingsPage
            settings={settings}
            onChange={persist}
            onStartTour={() => setTourOpen(true)}
          />
        ) : null}
        {page === "settings-screenshot" ? (
          <ScreenshotSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {page === "settings-screenvideo" ? (
          <ScreenVideoSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {page === "settings-livedraw" ? (
          <LiveDrawSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {page === "settings-livecursor" ? (
          <LiveCursorSettingsPage settings={settings} onChange={persist} />
        ) : null}
        {page === "about" ? <AboutPage /> : null}
      </AppShell>
      {tourOpen && !compact ? (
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
    </div>
  )
}
