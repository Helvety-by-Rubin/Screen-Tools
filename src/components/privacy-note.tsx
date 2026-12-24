import { ShieldCheckIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useDismissed } from "@/hooks/use-dismissed"

/** A short privacy note at the top of the sidebar, shown until the user closes it. */
export function PrivacyNote() {
  const [dismissed, dismiss] = useDismissed("privacy-note")
  if (dismissed) return null

  return (
    <div
      role="note"
      aria-label="Privacy"
      className="relative mx-2 flex shrink-0 flex-col gap-1 rounded-lg bg-background p-2.5 text-xs ring-1 ring-sidebar-border"
    >
      <p className="flex items-center gap-1.5 pr-6 font-medium">
        <ShieldCheckIcon className="size-3.5 shrink-0" />
        Free and private
      </p>
      <p className="text-muted-foreground">
        Screen Tools is free and fully open source. There is no tracking, and your images and videos stay on
        this device. Helvety receives no information about you or how you use the app.
      </p>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Dismiss privacy note"
        title="Dismiss"
        className="absolute top-1.5 right-1.5"
        onClick={dismiss}
      >
        <XIcon />
      </Button>
    </div>
  )
}
