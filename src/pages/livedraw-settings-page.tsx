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
import { BRUSH_RANGES, type BrushSetting } from "@/lib/live-draw"
import type { AppSettings, LiveDrawModifier, LiveDrawShapeModifiers } from "@/lib/types"

type Props = {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<boolean>
}

const MODIFIER_LABELS: Record<LiveDrawModifier, string> = {
  shift: "Shift",
  control: "Ctrl",
  alt: "Alt",
  win: "Win",
  none: "None",
}
const MODIFIERS = Object.keys(MODIFIER_LABELS) as LiveDrawModifier[]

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
          Draw on top of everything on your screen. Press Esc to stop.
        </p>
      </header>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Drawing</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="enabled">Use the Live Draw hotkey</FieldLabel>
                <FieldDescription>When off, you can still start Live Draw from the sidebar or tray menu.</FieldDescription>
              </FieldContent>
              <Switch
                id="enabled"
                checked={settings.liveDrawEnabled}
                onCheckedChange={(checked) => void patch({ liveDrawEnabled: checked })}
              />
            </Field>
            <HotkeyField
              label="Live Draw hotkey"
              description="Three keys, with optional modifiers. Must differ from the other hotkeys. Default is Shift+D+D+D."
              value={settings.liveDrawHotkey}
              onChange={(liveDrawHotkey) => void patch({ liveDrawHotkey })}
            />
            <BrushSlider
              label={`Line thickness (${settings.liveDrawStrokeThickness})`}
              description="Scroll while drawing to change it. Middle-click resets all three."
              setting="thickness"
              value={settings.liveDrawStrokeThickness}
              onChange={(liveDrawStrokeThickness) => void patch({ liveDrawStrokeThickness })}
            />
            <BrushSlider
              label={`Animation speed (${settings.liveDrawAnimationSpeed}%)`}
              description="Shift+scroll while drawing."
              setting="speed"
              value={settings.liveDrawAnimationSpeed}
              onChange={(liveDrawAnimationSpeed) => void patch({ liveDrawAnimationSpeed })}
            />
            <BrushSlider
              label={`Color saturation (${settings.liveDrawColorSaturation}%)`}
              description="Ctrl+scroll while drawing."
              setting="saturation"
              value={settings.liveDrawColorSaturation}
              onChange={(liveDrawColorSaturation) => void patch({ liveDrawColorSaturation })}
            />
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="sparkle">Sparkle</FieldLabel>
                <FieldDescription>Hold the right mouse button to show a pulsing light at the pointer.</FieldDescription>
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
            Hold the key while you drag to draw the shape. Drag with the left mouse button and no key to draw freehand.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <ModifierSelect
              label="Rectangle (left button)"
              value={settings.liveDrawShapeModifiers.rectangle}
              onChange={(rectangle) => patchModifiers({ rectangle })}
            />
            <ModifierSelect
              label="Arrow (left button)"
              value={settings.liveDrawShapeModifiers.arrow}
              onChange={(arrow) => patchModifiers({ arrow })}
            />
            <ModifierSelect
              label="Straight line (left button)"
              value={settings.liveDrawShapeModifiers.straightLine}
              onChange={(straightLine) => patchModifiers({ straightLine })}
            />
            <ModifierSelect
              label="Circle (right button)"
              value={settings.liveDrawShapeModifiers.circleRight}
              onChange={(circleRight) => patchModifiers({ circleRight })}
            />
            <ModifierSelect
              label="Ellipse (right button)"
              value={settings.liveDrawShapeModifiers.ellipseRight}
              onChange={(ellipseRight) => patchModifiers({ ellipseRight })}
            />
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  )
}

function BrushSlider({
  label,
  description,
  setting,
  value,
  onChange,
}: {
  label: string
  description: string
  setting: BrushSetting
  value: number
  onChange: (value: number) => void
}) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Slider
        aria-label={label}
        {...BRUSH_RANGES[setting]}
        value={[value]}
        onValueChange={(next) => {
          const first = Array.isArray(next) ? next[0] : next
          if (typeof first === "number") {
            onChange(first)
          }
        }}
      />
      <FieldDescription>{description}</FieldDescription>
    </Field>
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
        items={MODIFIER_LABELS}
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onChange(next as LiveDrawModifier)
          }
        }}
      >
        <SelectTrigger aria-label={label} className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {MODIFIERS.map((modifier) => (
              <SelectItem key={modifier} value={modifier}>
                {MODIFIER_LABELS[modifier]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
