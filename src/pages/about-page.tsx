import { useEffect, useState } from "react"
import { openUrl } from "@tauri-apps/plugin-opener"

import { HelvetyMark } from "@/components/helvety-mark"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { appVersion, isPortableInstall } from "@/lib/api"

export function AboutPage() {
  const [version, setVersion] = useState("…")
  const [portable, setPortable] = useState(false)

  useEffect(() => {
    void appVersion().then(setVersion)
    void isPortableInstall().then(setPortable)
  }, [])

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">About</h1>
        <p className="text-sm text-muted-foreground">
          Cross-platform screenshot, Live Draw, and PNG editor. Licensed AGPL-3.0-or-later.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <div className="flex items-center gap-3">
            <HelvetyMark className="size-10 shrink-0 rounded-md" />
            <div className="flex min-w-0 flex-col gap-1">
              <CardTitle>Helvety Screen Tools</CardTitle>
              <CardDescription>Version {version}{portable ? " · portable" : ""}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Freeze the screen, annotate, and draw over the live desktop. The Windows WinUI app remains the
            historical reference; this repository is the public cross-platform rewrite.
          </p>
          <div className="flex gap-2">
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
