import { HotkeyField } from "@/components/hotkey-field"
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
import type { AppSettings, LiveDrawModifier, LiveDrawShapeModifiers } from "@/lib/types"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
}

const MODIFIERS: LiveDrawModifier[] = ["shift", "control", "alt", "win", "none"]

export function LiveDrawSettingsPage({ settings, onChange }: Props) {
  async function patch(partial: Partial<AppSettings>) {
    await onChange({ ...settings, ...partial })
  }

  function patchModifiers(partial: Partial<LiveDrawShapeModifiers>) {
    void patch({
      liveDrawShapeModifiers: { ...settings.liveDrawShapeModifiers, ...partial },
    })
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">Live Draw</h1>
        <p className="text-sm text-muted-foreground">
          Draw on a transparent overlay over the live desktop. Esc ends the session.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Session</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="enabled">Live Draw</FieldLabel>
                <FieldDescription>Disable to ignore the Live Draw chord.</FieldDescription>
              </FieldContent>
              <Switch
                id="enabled"
                checked={settings.liveDrawEnabled}
                onCheckedChange={(checked) => void patch({ liveDrawEnabled: checked })}
              />
            </Field>
            <HotkeyField
              label="Live Draw hotkey"
              description="Must differ from the screenshot chord. Default is Shift+D+D+D."
              kind="liveDraw"
              value={settings.liveDrawHotkey}
              onChange={(liveDrawHotkey) => void patch({ liveDrawHotkey })}
            />
            <Field>
              <FieldLabel>Line thickness ({settings.liveDrawStrokeThickness})</FieldLabel>
              <Slider
                min={1}
                max={24}
                value={[settings.liveDrawStrokeThickness]}
                onValueChange={(value) => {
                  const next = Array.isArray(value) ? value[0] : value
                  if (typeof next === "number") {
                    void patch({ liveDrawStrokeThickness: next })
                  }
                }}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="sparkle">Sparkle</FieldLabel>
                <FieldDescription>Right-hold animation when no circle/ellipse modifier matches.</FieldDescription>
              </FieldContent>
              <Switch
                id="sparkle"
                checked={settings.liveDrawSparkleEnabled}
                onCheckedChange={(checked) => void patch({ liveDrawSparkleEnabled: checked })}
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Shape shortcuts</CardTitle>
          <CardDescription>
            Left drag: rectangle, arrow, straight line. Right drag: circle and ellipse. Unbound left drag is freehand.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <ModifierSelect
              label="Rectangle"
              value={settings.liveDrawShapeModifiers.rectangle}
              onChange={(rectangle) => patchModifiers({ rectangle })}
            />
            <ModifierSelect
              label="Arrow"
              value={settings.liveDrawShapeModifiers.arrow}
              onChange={(arrow) => patchModifiers({ arrow })}
            />
            <ModifierSelect
              label="Straight line"
              value={settings.liveDrawShapeModifiers.straightLine}
              onChange={(straightLine) => patchModifiers({ straightLine })}
            />
            <ModifierSelect
              label="Circle (right)"
              value={settings.liveDrawShapeModifiers.circleRight}
              onChange={(circleRight) => patchModifiers({ circleRight })}
            />
            <ModifierSelect
              label="Ellipse (right)"
              value={settings.liveDrawShapeModifiers.ellipseRight}
              onChange={(ellipseRight) => patchModifiers({ ellipseRight })}
            />
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  )
}

function ModifierSelect({
  label,
  value,
  onChange,
}: {
  label: string
  value: LiveDrawModifier
  onChange: (value: LiveDrawModifier) => void
}) {
  return (
    <Field orientation="horizontal">
      <FieldLabel>{label}</FieldLabel>
      <Select
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onChange(next as LiveDrawModifier)
          }
        }}
      >
        <SelectTrigger className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {MODIFIERS.map((modifier) => (
              <SelectItem key={modifier} value={modifier}>
                {modifier}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
