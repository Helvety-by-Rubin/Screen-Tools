import { useEffect, useState } from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { CopyIcon, MinusIcon, SquareIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { CompactButton } from "@/components/compact-button"
import { HelvetyMark } from "@/components/helvety-mark"
import { IS_WINDOWS } from "@/lib/platform"

const BUTTON =
  "flex h-full w-11.5 items-center justify-center text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"

type TitleBarProps = {
  compact: boolean
  onCompactChange: (compact: boolean) => void
}

/**
 * Replaces the title bar of Windows, which has no room for another button. Other systems keep
 * their own, and get a bar below it only in the compact form, which has no sidebar for the button.
 */
export function TitleBar({ compact, onCompactChange }: TitleBarProps) {
  if (!IS_WINDOWS && !compact) return null

  return (
    // Above dialogs, so the window can always be moved and closed.
    <div
      data-tauri-drag-region="deep"
      // Like in other title bars, a click does not focus a button. The ring of a focused one would
      // show up when the window gets the focus back.
      onMouseDown={(event) => event.preventDefault()}
      className="relative z-60 flex h-8 shrink-0 items-center border-b bg-sidebar text-sidebar-foreground select-none"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 pl-3">
        <HelvetyMark className="size-4 shrink-0 rounded-[3px]" />
        <span className="truncate text-xs">Screen Tools</span>
      </div>
      <CompactButton compact={compact} onCompactChange={onCompactChange} className={BUTTON} />
      {IS_WINDOWS ? <WindowButtons compact={compact} /> : null}
    </div>
  )
}

function WindowButtons({ compact }: { compact: boolean }) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const appWindow = getCurrentWindow()
    const update = () => void appWindow.isMaximized().then(setMaximized)
    update()
    const unlisten = appWindow.onResized(update)
    return () => void unlisten.then((fn) => fn())
  }, [])

  const maximizeLabel = maximized ? "Restore" : "Maximize"
  return (
    <>
      <button
        type="button"
        aria-label="Minimize"
        title="Minimize"
        className={BUTTON}
        onClick={() => void getCurrentWindow().minimize()}
      >
        <MinusIcon className="size-4" />
      </button>
      {compact ? null : (
        <button
          type="button"
          aria-label={maximizeLabel}
          title={maximizeLabel}
          className={BUTTON}
          onClick={() => void getCurrentWindow().toggleMaximize()}
        >
          {maximized ? <CopyIcon className="size-3.5 -scale-x-100" /> : <SquareIcon className="size-3" />}
        </button>
      )}
      <button
        type="button"
        aria-label="Close"
        title="Close"
        className={cn(BUTTON, "hover:bg-[#c42b1c] hover:text-white")}
        onClick={() => void getCurrentWindow().close()}
      >
        <XIcon className="size-4" />
      </button>
    </>
  )
}
