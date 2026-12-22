import { toast } from "sonner"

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
import { Switch } from "@/components/ui/switch"
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group"
import { resetSettings } from "@/lib/api"
import type { AppSettings, ScreenshotBorderIntensity } from "@/lib/types"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
}

export function GeneralSettingsPage({ settings, onChange }: Props) {
  async function patch(partial: Partial<AppSettings>) {
    await onChange({ ...settings, ...partial })
  }

  async function onReset() {
    const next = await resetSettings()
    await onChange(next)
    toast.success("Settings restored to defaults")
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">General</h1>
        <p className="text-sm text-muted-foreground">
          Tray, startup, hotkey listeners, and overlay intensity.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>App</CardTitle>
          <CardDescription>How Helvety Screen Tools lives on your desktop.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="tray">Close to system tray</FieldLabel>
                <FieldDescription>Keep running in the notification area instead of exiting.</FieldDescription>
              </FieldContent>
              <Switch
                id="tray"
                checked={settings.minimizeToTrayOnClose}
                onCheckedChange={(checked) => void patch({ minimizeToTrayOnClose: checked })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="listeners">Global hotkey listeners</FieldLabel>
                <FieldDescription>Master switch for screenshot and Live Draw chords.</FieldDescription>
              </FieldContent>
              <Switch
                id="listeners"
                checked={settings.globalHotkeyListenersEnabled}
                onCheckedChange={(checked) =>
                  void patch({ globalHotkeyListenersEnabled: checked })
                }
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="startup">Start with the operating system</FieldLabel>
                <FieldDescription>Launches hidden to the tray. No administrator rights required.</FieldDescription>
              </FieldContent>
              <Switch
                id="startup"
                checked={settings.runAtStartup}
                onCheckedChange={(checked) => void patch({ runAtStartup: checked })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="updates">Check for updates automatically</FieldLabel>
                <FieldDescription>
                  Asks GitHub for the latest version. Nothing is downloaded or installed until you choose to.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="updates"
                checked={settings.checkForUpdates}
                onCheckedChange={(checked) => void patch({ checkForUpdates: checked })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="perf">Editor performance mode</FieldLabel>
                <FieldDescription>Skip expensive shadows while dragging layers.</FieldDescription>
              </FieldContent>
              <Switch
                id="perf"
                checked={settings.editor.performanceModeEnabled}
                onCheckedChange={(checked) =>
                  void patch({
                    editor: { ...settings.editor, performanceModeEnabled: checked },
                  })
                }
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Snap border</CardTitle>
          <CardDescription>Shared screenshot and Live Draw chrome intensity.</CardDescription>
        </CardHeader>
        <CardContent>
          <ToggleGroup
            value={[settings.screenshotBorderIntensity]}
            onValueChange={(value) => {
              const next = value[0] as ScreenshotBorderIntensity | undefined
              if (next) {
                void patch({ screenshotBorderIntensity: next })
              }
            }}
          >
            <ToggleGroupItem value="subtle">Subtle</ToggleGroupItem>
            <ToggleGroupItem value="balanced">Balanced</ToggleGroupItem>
            <ToggleGroupItem value="bold">Bold</ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Reset</CardTitle>
          <CardDescription>
            Restores every preference. PNG files on disk are not deleted.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => void onReset()}>
            Reset all settings
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
