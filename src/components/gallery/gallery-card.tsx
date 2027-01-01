import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react"
import { CopyIcon, ExpandIcon, ImageOffIcon, PencilIcon, PlayIcon, TextCursorInputIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import { captureThumbnail } from "@/lib/api"
import { dimensions, formatBytes, formatDuration, type GalleryView } from "@/lib/gallery"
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
      // The margin only counts for the element that scrolls.
      { root: element.closest("[data-scroller]"), rootMargin },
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

function Duration({ ms, className }: { ms: number; className: string }) {
  return (
    <span
      className={cn(
        "absolute flex items-center gap-1 rounded bg-black/75 px-1 text-xs text-white tabular-nums",
        className,
      )}
    >
      <PlayIcon className="size-2.5 fill-current" />
      {formatDuration(ms)}
    </span>
  )
}

const HOLD_MS = 1500
/** How far the pointer may drift, in pixels, before it no longer counts as holding still. */
const HOLD_TOLERANCE = 8

/** Swallows the click that follows releasing a hold, so it neither edits nor closes the dialog. */
function ignoreNextClick() {
  const swallow = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const release = () => {
    window.removeEventListener("pointerup", release, true)
    window.removeEventListener("pointercancel", release, true)
    // The click, if there is one, comes right after the release.
    setTimeout(() => window.removeEventListener("click", swallow, true))
  }
  window.addEventListener("click", swallow, true)
  window.addEventListener("pointerup", release, true)
  window.addEventListener("pointercancel", release, true)
}

/** Press and hold with a mouse or pen. Holding a finger opens the context menu instead. */
function useHold(onHold: () => void, enabled: boolean) {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)

  function cancel() {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => cancel, [])

  return {
    onPointerDown: (event: PointerEvent) => {
      cancel()
      const modified = event.ctrlKey || event.metaKey || event.shiftKey
      if (!enabled || modified || event.button !== 0 || event.pointerType === "touch") return
      const timer = window.setTimeout(() => {
        press.current = null
        ignoreNextClick()
        onHold()
      }, HOLD_MS)
      press.current = { timer, x: event.clientX, y: event.clientY }
    },
    onPointerMove: (event: PointerEvent) => {
      const start = press.current
      if (!start) return
      const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y)
      if (distance > HOLD_TOLERANCE) cancel()
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: cancel,
  }
}

export type CardActions = {
  onActivate: (path: string, event: MouseEvent) => void
  onToggle: (path: string, range: boolean) => void
  onPreview: (path: string) => void
  onEdit: (path: string) => void
  onRename: (path: string) => void
  onCopy: (path: string) => void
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
  const hold = useHold(() => actions.onRename(item.path), !selecting)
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
        {...hold}
        onClick={(event) => actions.onActivate(item.path, event)}
        onFocus={() => actions.onFocusItem(item.path)}
        className={cn(
          "min-w-0 text-left outline-none",
          list ? "flex flex-1 items-center gap-3 p-2" : "flex w-full flex-col",
        )}
      >
        <span
          className={cn(
            "relative block shrink-0 overflow-hidden bg-muted",
            list ? "h-12 w-20 rounded-md" : "aspect-video w-full",
          )}
        >
          <Thumbnail item={item} visible={inView} />
          {item.durationMs === null ? null : (
            <Duration ms={item.durationMs} className={list ? "right-0.5 bottom-0.5" : "right-2 bottom-2"} />
          )}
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
          <span className="block w-full p-3">
            <span className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm">{item.fileName}</span>
              {item.edited ? <Badge variant="secondary">Edited</Badge> : null}
            </span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">
              {item.modifiedDisplay} · {item.relativeAge}
            </span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">{details}</span>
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
          {item.durationMs === null ? (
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
          ) : null}
          <Button
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            aria-label={`Rename ${item.fileName}`}
            title="Rename (F2)"
            onClick={() => actions.onRename(item.path)}
          >
            <TextCursorInputIcon />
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

type CompactCardProps = Pick<GalleryCardProps, "item" | "tabStop" | "actions">

/** A capture in the compact window: click to open it, or copy it with one button. */
export const CompactCard = memo(function CompactCard({ item, tabStop, actions }: CompactCardProps) {
  const { ref, inView } = useInView<HTMLDivElement>()

  return (
    <div
      ref={ref}
      role="listitem"
      data-capture={item.path}
      className="overflow-hidden rounded-lg bg-card ring-1 ring-foreground/10 transition-colors hover:bg-muted/40 has-[[data-main]:focus-visible]:ring-2 has-[[data-main]:focus-visible]:ring-ring"
    >
      <button
        type="button"
        data-main=""
        tabIndex={tabStop ? 0 : -1}
        aria-label={`${item.fileName}, ${item.modifiedDisplay}`}
        title={item.durationMs === null ? "Open in editor" : "Play"}
        onClick={(event) => actions.onActivate(item.path, event)}
        onFocus={() => actions.onFocusItem(item.path)}
        className="relative block aspect-video w-full overflow-hidden bg-muted outline-none"
      >
        <Thumbnail item={item} visible={inView} />
        {item.durationMs === null ? null : (
          <Duration ms={item.durationMs} className="right-2 bottom-2" />
        )}
      </button>
      <div className="flex items-center gap-1 py-1 pr-1 pl-2.5">
        <span
          className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums"
          title={`${item.fileName} · ${item.modifiedDisplay}`}
        >
          {item.relativeAge}
        </span>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Copy ${item.fileName}`}
          onClick={() => actions.onCopy(item.path)}
        >
          <CopyIcon data-icon="inline-start" />
          Copy
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Delete ${item.fileName}`}
          title="Delete (Del)"
          onClick={() => actions.onDelete(item.path)}
        >
          <Trash2Icon />
        </Button>
      </div>
    </div>
  )
})
