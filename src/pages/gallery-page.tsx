import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { listen } from "@tauri-apps/api/event"
import { CopyIcon, ImageIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import {
  captureThumbnail,
  copyImageFile,
  deleteCapture,
  listCaptures,
  openEditor,
} from "@/lib/api"
import type { GalleryItem, GallerySection } from "@/lib/types"

const SECTION_LABELS: Record<GallerySection, string> = {
  today: "Today",
  yesterday: "Yesterday",
  lastWeek: "Last week",
  older: "Older",
}

type GalleryPageProps = {
  listenersEnabled: boolean
  onOpenSettings: () => void
}

export function GalleryPage({ listenersEnabled, onOpenSettings }: GalleryPageProps) {
  const [items, setItems] = useState<GalleryItem[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setItems(await listCaptures())
    setLoading(false)
  }, [])

  useEffect(() => {
    void refresh().catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : "Gallery failed to load")
      setLoading(false)
    })
    const unlisten = listen("gallery-changed", () => {
      void refresh()
    })
    return () => {
      void unlisten.then((fn) => fn())
    }
  }, [refresh])

  const grouped = useMemo(() => {
    const sections: GallerySection[] = ["today", "yesterday", "lastWeek", "older"]
    return sections
      .map((section) => ({
        section,
        items: items.filter((item) => item.section === section),
      }))
      .filter((group) => group.items.length > 0)
  }, [items])

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-xl">Helvety Screen Tools</h1>
        <p className="text-sm text-muted-foreground">
          Left-click opens the editor. Right-click copies. The bin sends the file to the Recycle Bin.
        </p>
      </header>
      {!listenersEnabled ? (
        <Alert>
          <AlertTitle>Global hotkeys are off</AlertTitle>
          <AlertDescription>
            Screenshot and Live Draw shortcuts are paused.{" "}
            <Button variant="link" onClick={onOpenSettings}>
              Enable them in Settings
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="aspect-video rounded-xl" />
          ))}
        </div>
      ) : null}
      {!loading && items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImageIcon />
            </EmptyMedia>
            <EmptyTitle>No captures yet</EmptyTitle>
            <EmptyDescription>
              Press Shift+S+S+S to freeze the screen and save a PNG into your captures folder.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {grouped.map((group) => (
        <section key={group.section} className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            {SECTION_LABELS[group.section]}
          </h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {group.items.map((item) => (
              <GalleryCard
                key={item.path}
                item={item}
                onDeleted={() => void refresh()}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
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

function GalleryCard({
  item,
  onDeleted,
}: {
  item: GalleryItem
  onDeleted: () => void
}) {
  const [thumb, setThumb] = useState<string | null>(null)
  const { ref, inView } = useInView<HTMLButtonElement>()

  useEffect(() => {
    if (!inView) {
      return
    }
    let cancelled = false
    void captureThumbnail(item.path)
      .then((url) => {
        if (!cancelled) {
          setThumb(url)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setThumb(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [inView, item.path])

  async function onCopy() {
    await copyImageFile(item.path)
    toast.success("Copied to clipboard")
  }

  async function onDelete() {
    await deleteCapture(item.path)
    toast.success("Moved to Recycle Bin")
    onDeleted()
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <button
          ref={ref}
          type="button"
          onClick={() => void openEditor(item.path)}
          className="group flex flex-col overflow-hidden rounded-xl bg-card text-left ring-1 ring-foreground/10 transition-colors hover:bg-muted/40"
        >
          <div className="aspect-video bg-muted">
            {thumb ? (
              <img src={thumb} alt="" className="size-full object-cover" />
            ) : (
              <Skeleton className="size-full rounded-none" />
            )}
          </div>
          <div className="flex items-start justify-between gap-2 p-3">
            <div className="min-w-0">
              <p className="truncate text-sm">{item.modifiedDisplay}</p>
              <p className="text-xs text-muted-foreground">{item.relativeAge}</p>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Delete capture"
              onClick={(event) => {
                event.stopPropagation()
                void onDelete()
              }}
            >
              <Trash2Icon />
            </Button>
          </div>
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuGroup>
          <ContextMenuItem onClick={() => void openEditor(item.path)}>
            Open in editor
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void onCopy()}>
            <CopyIcon data-icon="inline-start" />
            Copy image
          </ContextMenuItem>
          <ContextMenuItem variant="destructive" onClick={() => void onDelete()}>
            Delete
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  )
}
