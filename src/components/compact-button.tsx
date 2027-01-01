import { Maximize2Icon, PictureInPicture2Icon } from "lucide-react"

type CompactButtonProps = {
  compact: boolean
  onCompactChange: (compact: boolean) => void
  className?: string
}

/** Switches between the full app and a small window with only the last captures. */
export function CompactButton({ compact, onCompactChange, className }: CompactButtonProps) {
  const label = compact ? "Full size" : "Compact"
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={className}
      onClick={() => onCompactChange(!compact)}
    >
      {compact ? <Maximize2Icon className="size-3.5" /> : <PictureInPicture2Icon className="size-3.5" />}
    </button>
  )
}
