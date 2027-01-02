import { useEffect, useState } from "react"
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
import { errorMessage, isStoreInstall, resetSettings } from "@/lib/api"
import type { AppSettings, CaptureWindow, ScreenshotBorderIntensity } from "@/lib/types"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<boolean>
  onStartTour: () => void
}

export function GeneralSettingsPage({ settings, onChange, onStartTour }: Props) {
  const [store, setStore] = useState(false)

  useEffect(() => {
    void isStoreInstall().then(setStore)
  }, [])

  async function patch(partial: Partial<AppSettings>) {
    await onChange({ ...settings, ...partial })
  }

  async function onReset() {
    try {
      await resetSettings()
      toast.success("Settings restored to defaults")
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not reset the settings"))
    }
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">General</h1>
        <p className="text-sm text-muted-foreground">
          Tray, startup, hotkeys, {store ? "" : "updates, "}and border style.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>App</CardTitle>
          <CardDescription>How Screen Tools runs in the background.</CardDescription>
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
            <Field>
              <FieldLabel>Window after a capture</FieldLabel>
              <FieldDescription>
                Opens after a screenshot or video. The compact window shows your captures, newest first, and hides again after 3 seconds, or about 5 seconds after you last used it.
              </FieldDescription>
              <ToggleGroup
                aria-label="Window after a capture"
                value={[settings.captureWindow]}
                onValueChange={(value) => {
                  const next = value[0] as CaptureWindow | undefined
                  if (next) void patch({ captureWindow: next })
                }}
              >
                <ToggleGroupItem value="compact">Compact</ToggleGroupItem>
                <ToggleGroupItem value="full">Full size</ToggleGroupItem>
                <ToggleGroupItem value="last">Last used</ToggleGroupItem>
              </ToggleGroup>
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="listeners">Global hotkeys</FieldLabel>
                <FieldDescription>Turns the screenshot, Screen Video, Live Draw, and Live Cursor hotkeys on or off together. Windows only for now.</FieldDescription>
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
                <FieldDescription>Starts hidden in the tray. No administrator rights required.</FieldDescription>
              </FieldContent>
              <Switch
                id="startup"
                checked={settings.runAtStartup}
                onCheckedChange={(checked) => void patch({ runAtStartup: checked })}
              />
            </Field>
            {!store && (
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
            )}
          </FieldGroup>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Animated border</CardTitle>
          <CardDescription>How strongly the animated colors show around screenshot selections, in Live Draw, and in Live Cursor.</CardDescription>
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
          <CardTitle>Welcome tour</CardTitle>
          <CardDescription>
            Shows what each tool does, its hotkey, and how to leave it again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={onStartTour}>
            Start tour
          </Button>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Reset</CardTitle>
          <CardDescription>
            Sets every setting and the place of the compact window back to the default. Your captures are not deleted.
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
