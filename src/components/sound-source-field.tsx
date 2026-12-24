import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import type { SoundDevice } from "@/lib/types"

/** Stands for no chosen device; the ids of Windows look different. */
const DEFAULT_DEVICE = "default"

type Props = {
  id: string
  label: string
  description: string
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  /** The connected devices, or null while they load. */
  devices: SoundDevice[] | null
  /** The chosen device, or null for the default one. */
  device: string | null
  onDeviceChange: (device: string | null) => void
}

/** Turns one kind of sound on or off, with the device it comes from. */
export function SoundSourceField({
  id,
  label,
  description,
  enabled,
  onEnabledChange,
  devices,
  device,
  onDeviceChange,
}: Props) {
  const items = [
    { value: DEFAULT_DEVICE, label: "Windows default" },
    ...(devices ?? []).map(({ id: value, name }) => ({ value, label: name })),
  ]
  const missing = device !== null && !items.some((item) => item.value === device)
  if (missing) {
    items.push({ value: device, label: devices ? "Not connected" : "Loading…" })
  }

  return (
    <>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
        <Switch id={id} checked={enabled} onCheckedChange={onEnabledChange} />
      </Field>
      {enabled ? (
        <Field>
          <FieldLabel>{`${label} device`}</FieldLabel>
          <Select
            items={items}
            value={device ?? DEFAULT_DEVICE}
            onValueChange={(value) => {
              if (typeof value === "string") {
                onDeviceChange(value === DEFAULT_DEVICE ? null : value)
              }
            }}
          >
            <SelectTrigger aria-label={`${label} device`} className="w-80 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {missing && devices ? (
            <FieldDescription>
              The chosen device is not connected. Until it is back, the Windows default is recorded.
            </FieldDescription>
          ) : null}
        </Field>
      ) : null}
    </>
  )
}
