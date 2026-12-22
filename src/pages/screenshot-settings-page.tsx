import { toast } from "sonner"

import { HotkeyField } from "@/components/hotkey-field"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { getSaveFolder, pickSaveFolder } from "@/lib/api"
import type { AppSettings, ScreenshotQualityMode } from "@/lib/types"
import { useEffect, useState } from "react"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
}

export function ScreenshotSettingsPage({ settings, onChange }: Props) {
  const [folder, setFolder] = useState(settings.saveFolderPath ?? "")

  useEffect(() => {
    void getSaveFolder()
      .then(setFolder)
      .catch(() => setFolder(settings.saveFolderPath ?? ""))
  }, [settings.saveFolderPath])

  async function patch(partial: Partial<AppSettings>) {
    await onChange({ ...settings, ...partial })
  }

  async function chooseFolder() {
    try {
      const picked = await pickSaveFolder()
      if (!picked) {
        return
      }
      await patch({ saveFolderPath: picked })
      setFolder(picked)
      toast.success("Save folder updated")
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  async function resetFolder() {
    try {
      await patch({ saveFolderPath: null })
      const resolved = await getSaveFolder()
      setFolder(resolved)
      toast.success("Save folder reset to default")
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">Screenshot</h1>
        <p className="text-sm text-muted-foreground">
          Freeze the desktop, snap a window, or drag a region. Left-click copies and exits; right-click saves and stays.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Capture</CardTitle>
          <CardDescription>Folder, hotkey, and quality.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="enabled">Screenshot feature</FieldLabel>
                <FieldDescription>Disable to ignore the screenshot chord.</FieldDescription>
              </FieldContent>
              <Switch
                id="enabled"
                checked={settings.captureHotkeyEnabled}
                onCheckedChange={(checked) => void patch({ captureHotkeyEnabled: checked })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="folder">Save location</FieldLabel>
              <div className="flex gap-2">
                <Input id="folder" value={folder} readOnly />
                <Button variant="outline" onClick={() => void chooseFolder()}>
                  Browse
                </Button>
                {settings.saveFolderPath ? (
                  <Button variant="ghost" onClick={() => void resetFolder()}>
                    Reset
                  </Button>
                ) : null}
              </div>
            </Field>
            <HotkeyField
              label="Screenshot hotkey"
              description="Three keys, with optional modifiers. Default is Shift+S+S+S."
              kind="screenshot"
              value={settings.screenshotHotkey}
              onChange={(screenshotHotkey) => void patch({ screenshotHotkey })}
            />
            <Field>
              <FieldLabel>Quality</FieldLabel>
              <FieldDescription>Fast is the default. Heavy upscales and can take several seconds.</FieldDescription>
              <Select
                value={settings.screenshotQualityMode}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    void patch({ screenshotQualityMode: value as ScreenshotQualityMode })
                  }
                }}
              >
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="fast">Fast</SelectItem>
                    <SelectItem value="optimized">Optimized</SelectItem>
                    <SelectItem value="heavy">Heavy</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="instructions">Overlay instructions</FieldLabel>
                <FieldDescription>Show the left/right/Esc help card on the freeze overlay.</FieldDescription>
              </FieldContent>
              <Switch
                id="instructions"
                checked={settings.showScreenshotOverlayInstructions}
                onCheckedChange={(checked) =>
                  void patch({ showScreenshotOverlayInstructions: checked })
                }
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  )
}
