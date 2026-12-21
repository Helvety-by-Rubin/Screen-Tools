import { useEffect, useState } from "react"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  FolderSearchIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage, loadEditorImage } from "@/lib/api"
import { dimensions, formatBytes } from "@/lib/gallery"
import type { GalleryItem } from "@/lib/types"

type CapturePreviewProps = {
  items: GalleryItem[]
  path: string | null
  onPathChange: (path: string | null) => void
  onEdit: (path: string) => void
  onCopy: (path: string) => void
  onReveal: (path: string) => void
  onDelete: (path: string) => void
}

/** Full-size view of one capture, with the arrow keys moving through the visible ones. */
export function CapturePreview({
  items,
  path,
  onPathChange,
  onEdit,
  onCopy,
  onReveal,
  onDelete,
}: CapturePreviewProps) {
  const index = items.findIndex((item) => item.path === path)
  const item = items[index]
  const previous = items[index - 1]
  const next = items[index + 1]

  return (
    <Dialog open={item !== undefined} onOpenChange={(open) => !open && onPathChange(null)}>
      {item ? (
        <DialogContent
          className="h-[calc(100%-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-[calc(100%-2rem)]"
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" && previous) onPathChange(previous.path)
            else if (event.key === "ArrowRight" && next) onPathChange(next.path)
            else if (event.key === "Delete" && !event.repeat) onDelete(item.path)
            else return
            event.preventDefault()
          }}
        >
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="truncate leading-normal">{item.fileName}</DialogTitle>
            <DialogDescription>
              {[item.modifiedDisplay, dimensions(item), formatBytes(item.sizeBytes)]
                .filter(Boolean)
                .join(" · ")}
            </DialogDescription>
          </DialogHeader>
          <PreviewImage key={`${item.path}|${item.modifiedUnix}`} item={item} />
          {/* Toasts appear at the bottom right, so the actions stay on the left. */}
          <div className="flex flex-row-reverse flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous capture"
                disabled={!previous}
                focusableWhenDisabled
                onClick={() => previous && onPathChange(previous.path)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next capture"
                disabled={!next}
                focusableWhenDisabled
                onClick={() => next && onPathChange(next.path)}
              >
                <ChevronRightIcon />
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums">
                {index + 1} of {items.length}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => onEdit(item.path)}>
                <PencilIcon data-icon="inline-start" />
                Edit
              </Button>
              <Button variant="outline" onClick={() => onCopy(item.path)}>
                <CopyIcon data-icon="inline-start" />
                Copy image
              </Button>
              <Button variant="outline" onClick={() => onReveal(item.path)}>
                <FolderSearchIcon data-icon="inline-start" />
                Show in folder
              </Button>
              <Button variant="destructive" onClick={() => onDelete(item.path)}>
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
            </div>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}

function PreviewImage({ item }: { item: GalleryItem }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    loadEditorImage(item.path)
      .then((image) => {
        if (!cancelled) setUrl(image.previewDataUrl)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason, "Could not load the capture"))
      })
    return () => {
      cancelled = true
    }
  }, [item.path])

  return (
    <div className="flex min-h-0 items-center justify-center overflow-hidden rounded-lg bg-muted/50">
      {url ? (
        <img src={url} alt={item.fileName} className="max-h-full max-w-full object-contain" />
      ) : error ? (
        <p className="text-sm text-muted-foreground">{error}</p>
      ) : (
        <Spinner />
      )}
    </div>
  )
}
