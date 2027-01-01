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
import { errorMessage, loadEditorImage, videoSource } from "@/lib/api"
import { dimensions, formatBytes, formatDuration, isVideo } from "@/lib/gallery"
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
          // Stays clear of the title bar.
          className="h-[calc(100%-5rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-[calc(100%-2rem)]"
          onKeyDown={(event) => {
            // The arrow keys seek in a focused video.
            if (event.target instanceof HTMLVideoElement && event.key !== "Delete") return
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
              {[
                item.modifiedDisplay,
                item.durationMs === null ? "" : formatDuration(item.durationMs),
                dimensions(item),
                formatBytes(item.sizeBytes),
              ]
                .filter(Boolean)
                .join(" · ")}
            </DialogDescription>
          </DialogHeader>
          <Preview key={`${item.path}|${item.modifiedUnix}`} item={item} />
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
              {isVideo(item) ? null : (
                <Button onClick={() => onEdit(item.path)}>
                  <PencilIcon data-icon="inline-start" />
                  Edit
                </Button>
              )}
              <Button variant="outline" onClick={() => onCopy(item.path)}>
                <CopyIcon data-icon="inline-start" />
                {isVideo(item) ? "Copy video" : "Copy image"}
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

function Preview({ item }: { item: GalleryItem }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const source = isVideo(item)
      ? videoSource(item.path)
      : loadEditorImage(item.path).then((image) => image.previewDataUrl)
    source
      .then((loaded) => {
        if (!cancelled) setUrl(loaded)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason, "Could not load the capture"))
      })
    return () => {
      cancelled = true
    }
  }, [item.path, item.durationMs])

  return (
    <div className="flex min-h-0 items-center justify-center overflow-hidden rounded-lg bg-muted/50">
      {url && isVideo(item) ? (
        <video
          src={url}
          controls
          autoPlay
          loop
          aria-label={item.fileName}
          className="max-h-full max-w-full"
          onError={() => {
            setUrl(null)
            setError("Could not play the video")
          }}
        />
      ) : url ? (
        <img src={url} alt={item.fileName} className="max-h-full max-w-full object-contain" />
      ) : error ? (
        <p className="text-sm text-muted-foreground">{error}</p>
      ) : (
        <Spinner />
      )}
    </div>
  )
}
