import { useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"

import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { cancelHotkeyListen, startHotkeyListen } from "@/lib/api"
import type { HotkeySettings } from "@/lib/types"

// Global hotkeys exist only on Windows for now.
const HAS_GLOBAL_HOTKEYS = navigator.userAgent.includes("Windows")

type Props = {
  label: string
  description: string
  kind: "screenshot" | "liveDraw"
  value: HotkeySettings
  onChange: (hotkey: HotkeySettings) => void
}

export function HotkeyField({ label, description, kind, value, onChange }: Props) {
  const [listening, setListening] = useState(false)
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  useEffect(() => {
    if (!listening) {
      return
    }
    const unlistenStep = listen<HotkeySettings>("hotkey-listen-step", (event) => {
      setDraft(event.payload)
    })
    const unlistenDone = listen<HotkeySettings>("hotkey-listen-complete", (event) => {
      setDraft(event.payload)
      onChange(event.payload)
      setListening(false)
    })
    const unlistenCancel = listen("hotkey-listen-cancelled", () => {
      setListening(false)
      setDraft(value)
    })
    return () => {
      void unlistenStep.then((fn) => fn())
      void unlistenDone.then((fn) => fn())
      void unlistenCancel.then((fn) => fn())
      void cancelHotkeyListen()
    }
  }, [listening, onChange, value])

  async function toggleListen() {
    if (listening) {
      await cancelHotkeyListen()
      setListening(false)
      setDraft(value)
      return
    }
    await startHotkeyListen(kind)
    setListening(true)
  }

  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <FieldDescription>
        {HAS_GLOBAL_HOTKEYS ? description : "Not available on this platform yet. Use the sidebar or tray menu instead."}
      </FieldDescription>
      <FieldContent>
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-muted px-2.5 py-1.5 font-mono text-sm">
            {draft.display}
          </div>
          <Button
            variant={listening ? "secondary" : "outline"}
            size="sm"
            disabled={!HAS_GLOBAL_HOTKEYS}
            onClick={() => void toggleListen()}
          >
            {listening ? "Press the keys… Esc to cancel" : "Change"}
          </Button>
        </div>
      </FieldContent>
    </Field>
  )
}
