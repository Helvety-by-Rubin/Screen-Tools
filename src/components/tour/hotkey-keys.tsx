import { cn } from "cn"

const MODIFIERS = new Set(["Ctrl", "Alt", "Shift", "Win"])
const TIMES = ["", "", " twice", " three times"]

function splitHotkey(display: string) {
  const parts = display.split("+")
  return {
    modifiers: parts.filter((part) => MODIFIERS.has(part)),
    keys: parts.filter((part) => !MODIFIERS.has(part)),
  }
}

/** Says how to press a hotkey, such as "Hold Shift and tap S three times". */
export function describeHotkey(display: string) {
  const { modifiers, keys } = splitHotkey(display)
  const tap = keys.every((key) => key === keys[0])
    ? `tap ${keys[0]}${TIMES[keys.length] ?? ""}`
    : `tap ${keys.join(", then ")}`
  return modifiers.length > 0
    ? `Hold ${modifiers.join(" and ")} and ${tap}`
    : tap.charAt(0).toUpperCase() + tap.slice(1)
}

export function HotkeyKeys({ display }: { display: string }) {
  const { modifiers, keys } = splitHotkey(display)
  return (
    <span className="flex shrink-0 items-center gap-1">
      {[...modifiers, ...keys].map((key, index) => (
        <Key key={index}>{key}</Key>
      ))}
    </span>
  )
}

export function Key({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-b-2 bg-muted px-1.5 font-sans text-xs font-medium text-foreground",
        className,
      )}
      {...props}
    />
  )
}
