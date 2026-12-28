import { useEffect, useEffectEvent, useState } from "react"
import { listen } from "@tauri-apps/api/event"

import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { cancelHotkeyListen, startHotkeyListen } from "@/lib/api"
import { IS_WINDOWS } from "@/lib/platform"
import type { HotkeySettings } from "@/lib/types"

type Props = {
  label: string
  description: string
  value: HotkeySettings
  onChange: (hotkey: HotkeySettings) => void
}

export function HotkeyField({ label, description, value, onChange }: Props) {
  const [listening, setListening] = useState(false)
  /** The keys pressed so far. */
  const [draft, setDraft] = useState<HotkeySettings | null>(null)

  const complete = useEffectEvent((hotkey: HotkeySettings) => {
    onChange(hotkey)
    setListening(false)
  })

  useEffect(() => {
    if (!listening) {
      return
    }
    const unlistenStep = listen<HotkeySettings>("hotkey-listen-step", (event) => {
      setDraft(event.payload)
    })
    const unlistenDone = listen<HotkeySettings>("hotkey-listen-complete", (event) => {
      complete(event.payload)
    })
    const stop = () => setListening(false)
    const unlistenCancel = listen("hotkey-listen-cancelled", stop)
    window.addEventListener("blur", stop)
    return () => {
      window.removeEventListener("blur", stop)
      void unlistenStep.then((fn) => fn())
      void unlistenDone.then((fn) => fn())
      void unlistenCancel.then((fn) => fn())
      void cancelHotkeyListen()
    }
  }, [listening])

  async function toggleListen() {
    if (listening) {
      setListening(false)
      return
    }
    setDraft(null)
    await startHotkeyListen()
    setListening(true)
  }

  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <FieldDescription>
        {IS_WINDOWS ? description : "Not available on this platform yet. Use the sidebar or tray menu instead."}
      </FieldDescription>
      <FieldContent>
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-muted px-2.5 py-1.5 font-mono text-sm">
            {(listening && draft ? draft : value).display}
          </div>
          <Button
            variant={listening ? "secondary" : "outline"}
            size="sm"
            disabled={!IS_WINDOWS}
            onClick={() => void toggleListen()}
          >
            {listening ? "Press the keys… Esc to cancel" : "Change"}
          </Button>
        </div>
      </FieldContent>
    </Field>
  )
}
