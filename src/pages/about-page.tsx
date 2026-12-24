import { useEffect, useState } from "react"
import { openUrl } from "@tauri-apps/plugin-opener"
import { toast } from "sonner"

import { HelvetyMark } from "@/components/helvety-mark"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { releaseUrl, updateLabel, useUpdate } from "@/hooks/use-update"
import { appVersion, checkForUpdates, errorMessage, isPortableInstall, isStoreInstall } from "@/lib/api"

export function AboutPage() {
  const [version, setVersion] = useState("…")
  const [portable, setPortable] = useState(false)
  const [store, setStore] = useState(false)
  const [checking, setChecking] = useState(false)
  const { status, apply, busy } = useUpdate()

  useEffect(() => {
    void appVersion().then(setVersion)
    void isPortableInstall().then(setPortable)
    void isStoreInstall().then(setStore)
  }, [])

  async function onCheck() {
    setChecking(true)
    try {
      const result = await checkForUpdates()
      if (result.state === "idle") toast.success("You have the latest version")
    } catch (error) {
      toast.error(errorMessage(error, "Could not check for updates"))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">About</h1>
        <p className="text-sm text-muted-foreground">
          Cross-platform screenshot, Live Draw, and PNG editor, with Screen Video and Live Cursor on Windows. Licensed AGPL-3.0-or-later.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <div className="flex items-center gap-3">
            <HelvetyMark className="size-10 shrink-0 rounded-md" />
            <div className="flex min-w-0 flex-col gap-1">
              <CardTitle>Screen Tools</CardTitle>
              <CardDescription>Version {version}{portable ? " · portable" : store ? " · Microsoft Store" : ""}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Freeze the screen, annotate, and draw over the live desktop.
          </p>
          <div className="flex flex-wrap gap-2">
            {store ? null : status.state === "idle" ? (
              <Button disabled={checking} onClick={() => void onCheck()}>
                {checking ? "Checking…" : "Check for updates"}
              </Button>
            ) : (
              <>
                <Button className="tabular-nums" disabled={busy} onClick={() => void apply()}>
                  {updateLabel(status)}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void openUrl(releaseUrl(status.version))}
                >
                  What's new
                </Button>
              </>
            )}
            <Button
              variant="outline"
              onClick={() => void openUrl("https://github.com/Helvety-by-Rubin/Screen-Tools")}
            >
              GitHub
            </Button>
            <Button variant="outline" onClick={() => void openUrl("https://helvety.com/")}>
              helvety.com
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
