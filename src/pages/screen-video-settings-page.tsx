import { HotkeyField } from "@/components/hotkey-field"
import { SoundSourceField } from "@/components/sound-source-field"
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
import { useSoundDevices } from "@/hooks/use-sound-devices"
import type { AppSettings } from "@/lib/types"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
}

export function ScreenVideoSettingsPage({ settings, onChange }: Props) {
  const devices = useSoundDevices()

  async function patch(partial: Partial<AppSettings>) {
    await onChange({ ...settings, ...partial })
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">Screen Video</h1>
        <p className="text-sm text-muted-foreground">
          Click a window or drag an area, just like for a screenshot. After a short countdown the recording starts, and Esc stops and saves it. The area stays in place when you move the window. Windows only for now.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Recording</CardTitle>
          <CardDescription>
            Videos are small MP4 files, saved next to your screenshots. Each one is also copied, so you can paste it into Teams, Slack, Signal, Discord, or an email.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="enabled">Use the Screen Video hotkey</FieldLabel>
                <FieldDescription>When off, you can still start a recording from the sidebar or tray menu.</FieldDescription>
              </FieldContent>
              <Switch
                id="enabled"
                checked={settings.screenVideoEnabled}
                onCheckedChange={(screenVideoEnabled) => void patch({ screenVideoEnabled })}
              />
            </Field>
            <HotkeyField
              label="Screen Video hotkey"
              description="Three keys, with optional modifiers. Must differ from the other hotkeys. Default is Shift+V+V+V."
              value={settings.screenVideoHotkey}
              onChange={(screenVideoHotkey) => void patch({ screenVideoHotkey })}
            />
          </FieldGroup>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Sound</CardTitle>
          <CardDescription>
            Both can be recorded together. Icons next to the recorded area show what is on.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <SoundSourceField
              id="computer-audio"
              label="Computer audio"
              description="Everything the device plays, including notification sounds and the voices in a call."
              enabled={settings.screenVideoComputerAudio}
              onEnabledChange={(screenVideoComputerAudio) => void patch({ screenVideoComputerAudio })}
              devices={devices?.outputs ?? null}
              device={settings.screenVideoComputerAudioDevice}
              onDeviceChange={(screenVideoComputerAudioDevice) =>
                void patch({ screenVideoComputerAudioDevice })
              }
            />
            <SoundSourceField
              id="microphone"
              label="Microphone"
              description="Adds your voice. With computer audio on, use headphones, or the microphone also picks up the speakers."
              enabled={settings.screenVideoMicrophone}
              onEnabledChange={(screenVideoMicrophone) => void patch({ screenVideoMicrophone })}
              devices={devices?.microphones ?? null}
              device={settings.screenVideoMicrophoneDevice}
              onDeviceChange={(screenVideoMicrophoneDevice) =>
                void patch({ screenVideoMicrophoneDevice })
              }
            />
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  )
}
