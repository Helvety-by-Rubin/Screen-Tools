import { CopyIcon, FolderSearchIcon, ListChecksIcon, Trash2Icon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { formatBytes, isVideo } from "@/lib/gallery"
import type { GalleryItem } from "@/lib/types"

type SelectionBarProps = {
  selected: GalleryItem[]
  allSelected: boolean
  onSelectAll: () => void
  onCopy: () => void
  onReveal: () => void
  onDelete: () => void
  onClear: () => void
}

export function SelectionBar({
  selected,
  allSelected,
  onSelectAll,
  onCopy,
  onReveal,
  onDelete,
  onClear,
}: SelectionBarProps) {
  const bytes = selected.reduce((sum, item) => sum + item.sizeBytes, 0)
  return (
    <div
      role="toolbar"
      aria-label="Selected captures"
      className="flex min-h-12 items-start justify-between gap-4"
    >
      <div className="flex flex-col gap-1 tabular-nums" aria-live="polite">
        <p className="font-heading text-xl whitespace-nowrap">{selected.length} selected</p>
        <p className="text-sm text-muted-foreground">{formatBytes(bytes)}</p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" disabled={allSelected} onClick={onSelectAll}>
          <ListChecksIcon data-icon="inline-start" />
          Select all
        </Button>
        <Button variant="outline" onClick={onCopy}>
          <CopyIcon data-icon="inline-start" />
          {selected.length > 1 ? "Copy files" : selected.some(isVideo) ? "Copy video" : "Copy image"}
        </Button>
        <Button variant="outline" onClick={onReveal}>
          <FolderSearchIcon data-icon="inline-start" />
          Show in folder
        </Button>
        <Button variant="destructive" onClick={onDelete}>
          <Trash2Icon data-icon="inline-start" />
          Delete
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="Clear selection"
          title="Clear selection (Esc)"
          onClick={onClear}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  )
}
