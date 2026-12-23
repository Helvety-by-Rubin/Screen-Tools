import { HotkeyField } from "@/components/hotkey-field"
import { LiveCursorPreview } from "@/components/live-cursor-preview"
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { ColorPicker } from "@/editor/components/color-picker"
import { CURSOR_SIZE_RANGE } from "@/lib/live-cursor"
import type { AppSettings, LiveCursorStyle } from "@/lib/types"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
}

const STYLE_LABELS: Record<LiveCursorStyle, string> = {
  animated: "Animated colors",
  solid: "One color",
  system: "My Windows cursor",
}
const STYLES = Object.keys(STYLE_LABELS) as LiveCursorStyle[]

export function LiveCursorSettingsPage({ settings, onChange }: Props) {
  async function patch(partial: Partial<AppSettings>) {
    await onChange({ ...settings, ...partial })
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">Live Cursor</h1>
        <p className="text-sm text-muted-foreground">
          Make your cursor easy to follow while you work or present. It stays on until you stop it with the hotkey, sidebar, or tray menu.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <CardDescription>Move over the area, click with each mouse button, or scroll.</CardDescription>
        </CardHeader>
        <CardContent>
          <LiveCursorPreview settings={settings} />
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Cursor</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="enabled">Use the Live Cursor hotkey</FieldLabel>
                <FieldDescription>When off, you can still start Live Cursor from the sidebar or tray menu.</FieldDescription>
              </FieldContent>
              <Switch
                id="enabled"
                checked={settings.liveCursorEnabled}
                onCheckedChange={(checked) => void patch({ liveCursorEnabled: checked })}
              />
            </Field>
            <HotkeyField
              label="Live Cursor hotkey"
              description="Three keys, with optional modifiers. Must differ from the other hotkeys. Default is Shift+F+F+F."
              value={settings.liveCursorHotkey}
              onChange={(liveCursorHotkey) => void patch({ liveCursorHotkey })}
            />
            <Field>
              <FieldLabel>Style</FieldLabel>
              <FieldDescription>Apps that draw their own cursor, such as some games, keep it.</FieldDescription>
              <Select
                items={STYLE_LABELS}
                value={settings.liveCursorStyle}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    void patch({ liveCursorStyle: value as LiveCursorStyle })
                  }
                }}
              >
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {STYLES.map((style) => (
                      <SelectItem key={style} value={style}>
                        {STYLE_LABELS[style]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            {settings.liveCursorStyle === "solid" ? (
              <ColorPicker
                label="Color"
                value={settings.liveCursorColorHex}
                onChange={(liveCursorColorHex) => void patch({ liveCursorColorHex })}
              />
            ) : null}
            {settings.liveCursorStyle !== "system" ? (
              <Field>
                <FieldLabel>{`Size (${settings.liveCursorSize}%)`}</FieldLabel>
                <Slider
                  {...CURSOR_SIZE_RANGE}
                  value={[settings.liveCursorSize]}
                  onValueChange={(next) => {
                    const first = Array.isArray(next) ? next[0] : next
                    if (typeof first === "number") {
                      void patch({ liveCursorSize: first })
                    }
                  }}
                />
                <FieldDescription>100% is the normal Windows cursor size.</FieldDescription>
              </Field>
            ) : null}
          </FieldGroup>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Effects</CardTitle>
          <CardDescription>Their strength follows Animated border in the General settings. Click pulses and scroll arrows do not show over apps that run as administrator.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="glow">Glow</FieldLabel>
                <FieldDescription>Shows a soft light and an animated ring around the cursor.</FieldDescription>
              </FieldContent>
              <Switch
                id="glow"
                checked={settings.liveCursorGlowEnabled}
                onCheckedChange={(checked) => void patch({ liveCursorGlowEnabled: checked })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="pulses">Click pulses</FieldLabel>
                <FieldDescription>Waves open to the left for a left-click and to the right for a right-click. The wheel button shows a full ring.</FieldDescription>
              </FieldContent>
              <Switch
                id="pulses"
                checked={settings.liveCursorPulsesEnabled}
                onCheckedChange={(checked) => void patch({ liveCursorPulsesEnabled: checked })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="scroll">Scroll arrows</FieldLabel>
                <FieldDescription>Shows arrows that move up or down when you turn the mouse wheel.</FieldDescription>
              </FieldContent>
              <Switch
                id="scroll"
                checked={settings.liveCursorScrollEnabled}
                onCheckedChange={(checked) => void patch({ liveCursorScrollEnabled: checked })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="tail">Comet tail</FieldLabel>
                <FieldDescription>Pulls a glowing tail behind the cursor whenever you move the mouse.</FieldDescription>
              </FieldContent>
              <Switch
                id="tail"
                checked={settings.liveCursorTailEnabled}
                onCheckedChange={(checked) => void patch({ liveCursorTailEnabled: checked })}
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  )
}
