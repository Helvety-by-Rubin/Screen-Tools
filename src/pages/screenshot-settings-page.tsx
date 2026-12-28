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
import { errorMessage, getSaveFolder, pickSaveFolder } from "@/lib/api"
import type { AppSettings, ScreenshotQualityMode } from "@/lib/types"
import { useEffect, useState } from "react"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<boolean>
}

const QUALITY_LABELS: Record<ScreenshotQualityMode, string> = {
  fast: "Fast",
  optimized: "Optimized",
  heavy: "Heavy",
}

export function ScreenshotSettingsPage({ settings, onChange }: Props) {
  const [folder, setFolder] = useState(settings.saveFolderPath ?? "")

  useEffect(() => {
    void getSaveFolder()
      .then(setFolder)
      .catch(() => setFolder(settings.saveFolderPath ?? ""))
  }, [settings.saveFolderPath])

  function patch(partial: Partial<AppSettings>) {
    return onChange({ ...settings, ...partial })
  }

  async function chooseFolder() {
    try {
      const picked = await pickSaveFolder()
      if (!picked || !(await patch({ saveFolderPath: picked }))) {
        return
      }
      setFolder(picked)
      toast.success("Save folder updated")
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not change the save folder"))
    }
  }

  async function resetFolder() {
    try {
      if (!(await patch({ saveFolderPath: null }))) {
        return
      }
      const resolved = await getSaveFolder()
      setFolder(resolved)
      toast.success("Save folder reset to default")
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not reset the save folder"))
    }
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">Screenshot</h1>
        <p className="text-sm text-muted-foreground">
          Freeze the screen, then click a window or drag an area. Scroll to zoom in on small details; middle-click zooms back out. Left-click saves, copies, and closes; right-click saves and lets you take another.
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
                <FieldLabel htmlFor="enabled">Use the screenshot hotkey</FieldLabel>
                <FieldDescription>When off, you can still start a screenshot from the sidebar or tray menu.</FieldDescription>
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
              description="Three keys, with optional modifiers. Must differ from the other hotkeys. Default is Shift+S+S+S."
              value={settings.screenshotHotkey}
              onChange={(screenshotHotkey) => void patch({ screenshotHotkey })}
            />
            <Field>
              <FieldLabel>Quality</FieldLabel>
              <FieldDescription>Fast is the default. Heavy enlarges the image and can take several seconds.</FieldDescription>
              <Select
                items={QUALITY_LABELS}
                value={settings.screenshotQualityMode}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    void patch({ screenshotQualityMode: value as ScreenshotQualityMode })
                  }
                }}
              >
                <SelectTrigger aria-label="Quality" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="fast">{QUALITY_LABELS.fast}</SelectItem>
                    <SelectItem value="optimized">{QUALITY_LABELS.optimized}</SelectItem>
                    <SelectItem value="heavy">{QUALITY_LABELS.heavy}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="instructions">Show instructions</FieldLabel>
                <FieldDescription>Explains the mouse buttons and Esc while you take a screenshot.</FieldDescription>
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
