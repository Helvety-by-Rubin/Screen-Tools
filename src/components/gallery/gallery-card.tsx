import { memo, useEffect, useRef, useState, type MouseEvent } from "react"
import { ExpandIcon, ImageOffIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import { captureThumbnail } from "@/lib/api"
import { dimensions, formatBytes, type GalleryView } from "@/lib/gallery"
import type { GalleryItem } from "@/lib/types"

/** Recent thumbnails, so filtering and switching views does not reload them. */
const thumbnails = new Map<string, string>()
const MAX_THUMBNAILS = 400

function rememberThumbnail(key: string, url: string) {
  thumbnails.set(key, url)
  if (thumbnails.size > MAX_THUMBNAILS) {
    const oldest = thumbnails.keys().next().value
    if (oldest !== undefined) thumbnails.delete(oldest)
  }
}

function useInView<T extends HTMLElement>(rootMargin = "600px") {
  const ref = useRef<T | null>(null)
  const [inView, setInView] = useState(false)

  useEffect(() => {
    if (inView) {
      return
    }
    const element = ref.current
    if (!element || typeof IntersectionObserver === "undefined") {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { rootMargin },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [inView, rootMargin])

  return { ref, inView }
}

function Thumbnail({ item, visible }: { item: GalleryItem; visible: boolean }) {
  const key = `${item.path}|${item.modifiedUnix}|${item.sizeBytes}`
  const [thumb, setThumb] = useState(() => thumbnails.get(key) ?? null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
    const cached = thumbnails.get(key)
    if (cached) {
      setThumb(cached)
      return
    }
    if (!visible) {
      return
    }
    let cancelled = false
    captureThumbnail(item.path)
      .then((url) => {
        rememberThumbnail(key, url)
        if (!cancelled) setThumb(url)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [visible, item.path, key])

  if (failed) {
    return (
      <span className="flex size-full items-center justify-center text-muted-foreground">
        <ImageOffIcon className="size-5" />
      </span>
    )
  }
  return thumb ? (
    <img src={thumb} alt="" draggable={false} className="size-full object-cover" />
  ) : (
    <Skeleton className="size-full rounded-none" />
  )
}

export type CardActions = {
  onActivate: (path: string, event: MouseEvent) => void
  onToggle: (path: string, range: boolean) => void
  onPreview: (path: string) => void
  onEdit: (path: string) => void
  onDelete: (path: string) => void
  onFocusItem: (path: string) => void
}

type GalleryCardProps = {
  item: GalleryItem
  view: GalleryView
  selected: boolean
  selecting: boolean
  /** The one card reachable with Tab; arrow keys move between the others. */
  tabStop: boolean
  actions: CardActions
}

export const GalleryCard = memo(function GalleryCard({
  item,
  view,
  selected,
  selecting,
  tabStop,
  actions,
}: GalleryCardProps) {
  const { ref, inView } = useInView<HTMLDivElement>()
  const list = view === "list"
  const details = [dimensions(item), formatBytes(item.sizeBytes)].filter(Boolean).join(" · ")
  const reveal = "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"

  return (
    <div
      ref={ref}
      role="listitem"
      data-capture={item.path}
      className={cn(
        "group relative overflow-hidden bg-card ring-1 ring-foreground/10 transition-colors hover:bg-muted/40 has-[[data-main]:focus-visible]:ring-2 has-[[data-main]:focus-visible]:ring-ring",
        list ? "flex items-center rounded-lg pl-10" : "rounded-xl",
        selected && "bg-muted ring-2 ring-primary hover:bg-muted",
      )}
    >
      <button
        type="button"
        data-main=""
        tabIndex={tabStop ? 0 : -1}
        aria-label={`${item.fileName}, ${item.modifiedDisplay}${selected ? ", selected" : ""}`}
        title={item.fileName}
        onClick={(event) => actions.onActivate(item.path, event)}
        onFocus={() => actions.onFocusItem(item.path)}
        className={cn(
          "min-w-0 text-left outline-none",
          list ? "flex flex-1 items-center gap-3 p-2" : "flex w-full flex-col",
        )}
      >
        <span
          className={cn(
            "block shrink-0 overflow-hidden bg-muted",
            list ? "h-12 w-20 rounded-md" : "aspect-video w-full",
          )}
        >
          <Thumbnail item={item} visible={inView} />
        </span>
        {list ? (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{item.fileName}</span>
              <span className="block truncate text-xs text-muted-foreground tabular-nums lg:hidden">
                {item.modifiedDisplay}
              </span>
            </span>
            {item.edited ? <Badge variant="secondary">Edited</Badge> : null}
            <span className="hidden w-24 shrink-0 text-xs text-muted-foreground tabular-nums xl:block">
              {dimensions(item)}
            </span>
            <span className="hidden w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums lg:block">
              {formatBytes(item.sizeBytes)}
            </span>
            <span className="hidden w-32 shrink-0 text-right text-xs text-muted-foreground tabular-nums lg:block">
              {item.modifiedDisplay}
            </span>
          </>
        ) : (
          <span className="flex w-full items-start justify-between gap-2 p-3">
            <span className="min-w-0">
              <span className="block truncate text-sm">{item.modifiedDisplay}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {item.relativeAge}
                {details ? ` · ${details}` : ""}
              </span>
            </span>
            {item.edited ? <Badge variant="secondary">Edited</Badge> : null}
          </span>
        )}
      </button>
      <span
        className={cn(
          "absolute flex rounded-md transition-opacity",
          list ? "top-1/2 left-3 -translate-y-1/2" : "top-2 left-2 bg-background/80 p-1",
          !selected && !selecting && reveal,
        )}
      >
        <Checkbox
          checked={selected}
          tabIndex={-1}
          aria-label={`Select ${item.fileName}`}
          onClick={(event) => {
            event.preventDefault()
            actions.onToggle(item.path, event.shiftKey)
          }}
        />
      </span>
      {selecting ? null : (
        <span
          className={cn(
            "flex gap-1 transition-opacity",
            list ? "pr-2" : "absolute top-2 right-2 rounded-md bg-background/80",
            reveal,
          )}
        >
          <Button
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            aria-label={`Preview ${item.fileName}`}
            title="Preview (Space)"
            onClick={() => actions.onPreview(item.path)}
          >
            <ExpandIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            aria-label={`Open ${item.fileName} in the editor`}
            title="Open in editor"
            onClick={() => actions.onEdit(item.path)}
          >
            <PencilIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            aria-label={`Delete ${item.fileName}`}
            title="Delete (Del)"
            onClick={() => actions.onDelete(item.path)}
          >
            <Trash2Icon />
          </Button>
        </span>
      )}
    </div>
  )
})
