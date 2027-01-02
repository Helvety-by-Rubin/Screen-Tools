import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react"
import { flushSync } from "react-dom"
import { listen } from "@tauri-apps/api/event"
import {
  CopyIcon,
  ExpandIcon,
  FilesIcon,
  FolderOpenIcon,
  FolderSearchIcon,
  FunnelXIcon,
  ImageIcon,
  ListChecksIcon,
  PencilIcon,
  RefreshCwIcon,
  TextCursorInputIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { CapturePreview } from "@/components/gallery/capture-preview"
import { CompactCard, GalleryCard, LoadMore, type CardActions } from "@/components/gallery/gallery-card"
import { GalleryTimeline, groupElementId } from "@/components/gallery/gallery-timeline"
import { GalleryToolbar } from "@/components/gallery/gallery-toolbar"
import { RenameDialog } from "@/components/gallery/rename-dialog"
import { SelectionBar } from "@/components/gallery/selection-bar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import {
  copyCaptureFiles,
  copyImageFile,
  deleteCaptures,
  errorMessage,
  listCaptures,
  openEditor,
  openSaveFolder,
  revealCaptures,
} from "@/lib/api"
import {
  NO_FILTERS,
  countLabel,
  filterItems,
  formatBytes,
  groupItems,
  hasFilters,
  isVideo,
  loadPrefs,
  savePrefs,
  sortItems,
  type GalleryFilters,
  type GalleryPrefs,
  type GalleryView,
} from "@/lib/gallery"
import { IS_WINDOWS, MOD_KEY } from "@/lib/platform"
import type { GalleryItem } from "@/lib/types"
import { cn } from "cn"

// Only Windows moves captures to the Recycle Bin; elsewhere deleting is permanent.
const DELETES_TO_RECYCLE_BIN = IS_WINDOWS

const LAYOUTS: Record<GalleryView, string> = {
  grid: "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3",
  large: "grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] gap-4",
  list: "flex flex-col gap-1.5",
}

const COMPACT_LAYOUT = "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2"

/** Layers that handle the keyboard themselves while they are open. */
const OPEN_LAYER = ["dialog", "alertdialog", "menu", "listbox"]
  .map((role) => `[role="${role}"]:not([data-closed], [data-closed] *)`)
  .join(", ")

/** How many captures the compact window starts with and adds each time the end comes close. */
const COMPACT_STEP = 20

type GalleryPageProps = {
  /** Shows the captures from the newest on, without filters, timeline, or selection. */
  compact: boolean
  listenersEnabled: boolean
  onOpenSettings: () => void
}

/** Runs a command and reports a failure as a toast. */
async function attempt(action: () => Promise<unknown>, failure: string, success?: string) {
  try {
    await action()
    if (success) toast.success(success)
  } catch (error) {
    toast.error(errorMessage(error, failure))
  }
}

function captureElements() {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-capture]"))
}

function focusCapture(path: string) {
  const card = captureElements().find((element) => element.dataset.capture === path)
  card?.querySelector<HTMLElement>("[data-main]")?.focus()
}

/** The capture an arrow key leads to, judged by where the cards are on screen. */
function neighbor(from: string, key: string): string | undefined {
  const cards = captureElements()
  const index = cards.findIndex((card) => card.dataset.capture === from)
  const current = cards[index]
  if (!current) return undefined
  if (key === "Home") return cards[0]?.dataset.capture
  if (key === "End") return cards[cards.length - 1]?.dataset.capture
  if (key === "ArrowLeft") return cards[index - 1]?.dataset.capture
  if (key === "ArrowRight") return cards[index + 1]?.dataset.capture

  const step = key === "ArrowUp" ? -1 : 1
  const origin = current.getBoundingClientRect()
  let rowTop: number | null = null
  let best: { path: string | undefined; distance: number } | null = null
  for (let i = index + step; i >= 0 && i < cards.length; i += step) {
    const card = cards[i]
    if (!card) break
    const rect = card.getBoundingClientRect()
    if (Math.abs(rect.top - origin.top) < 2) continue
    if (rowTop === null) rowTop = rect.top
    else if (Math.abs(rect.top - rowTop) >= 2) break
    const distance = Math.abs(rect.left - origin.left)
    if (!best || distance < best.distance) best = { path: card.dataset.capture, distance }
  }
  return best?.path
}

export function GalleryPage({ compact, listenersEnabled, onOpenSettings }: GalleryPageProps) {
  const [items, setItems] = useState<GalleryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState<GalleryFilters>(NO_FILTERS)
  const [prefs, setPrefs] = useState<GalleryPrefs>(loadPrefs)
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set())
  const [focusedPath, setFocusedPath] = useState<string | null>(null)
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<GalleryItem | null>(null)
  const [confirming, setConfirming] = useState<string[]>([])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [menuPaths, setMenuPaths] = useState<string[]>([])

  const [compactCount, setCompactCount] = useState(COMPACT_STEP)

  const [headerHeight, setHeaderHeight] = useState(0)

  const pageRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const anchorRef = useRef<string | null>(null)
  const refreshIdRef = useRef(0)
  const deletingRef = useRef(false)

  const refresh = useCallback(async () => {
    const id = ++refreshIdRef.current
    try {
      const next = await listCaptures()
      if (id === refreshIdRef.current) setItems(next)
    } catch (error) {
      toast.error(errorMessage(error, "Gallery failed to load"))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const unlisten = listen("gallery-changed", () => void refresh())
    // Files may have been changed in the file manager meanwhile.
    const onFocus = () => void refresh()
    window.addEventListener("focus", onFocus)
    return () => {
      window.removeEventListener("focus", onFocus)
      void unlisten.then((fn) => fn())
    }
  }, [refresh])

  useEffect(() => {
    const header = headerRef.current
    if (!header) return
    // Its height changes when the toolbar wraps.
    const observer = new ResizeObserver(() => setHeaderHeight(header.offsetHeight))
    observer.observe(header)
    return () => observer.disconnect()
  }, [compact])

  const groups = useMemo(
    () => groupItems(sortItems(filterItems(items, filters), prefs.sort), prefs.sort),
    [items, filters, prefs.sort],
  )
  const visible = useMemo(
    () =>
      compact
        ? sortItems(items, "newest")
        : groups.flatMap((group) => group.items),
    [compact, items, groups],
  )
  // Not all at once, so the compact window opens just as fast with thousands of captures.
  const rendered = compact ? visible.slice(0, compactCount) : visible
  const showMore = useCallback(() => setCompactCount((count) => count + COMPACT_STEP), [])
  const newestPath = compact ? visible[0]?.path : undefined
  useEffect(() => {
    // A new capture has to be in view right away.
    if (!newestPath) return
    setCompactCount(COMPACT_STEP)
    pageRef.current?.closest("[data-scroller]")?.scrollTo({ top: 0 })
  }, [newestPath])
  // Captures hidden by a filter never count as selected, so no action can touch them unseen.
  const selected = useMemo(
    () => (compact ? [] : visible.filter((item) => selection.has(item.path))),
    [compact, visible, selection],
  )
  const selecting = selected.length > 0
  const tabStop = rendered.some((item) => item.path === focusedPath)
    ? focusedPath
    : (rendered[0]?.path ?? null)
  const menuItem = menuPaths.length === 1 ? items.find((item) => item.path === menuPaths[0]) : undefined

  function changePrefs(patch: Partial<GalleryPrefs>) {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    savePrefs(next)
  }

  function select(paths: Iterable<string>) {
    setSelection(new Set(paths))
  }

  function selectAll() {
    select(visible.map((item) => item.path))
  }

  function toggle(path: string, range: boolean) {
    const next = new Set(selected.map((item) => item.path))
    const anchor = visible.findIndex((item) => item.path === anchorRef.current)
    const target = visible.findIndex((item) => item.path === path)
    if (range && anchor >= 0 && target >= 0) {
      const [start, end] = anchor < target ? [anchor, target] : [target, anchor]
      for (const item of visible.slice(start, end + 1)) next.add(item.path)
    } else {
      if (!next.delete(path)) next.add(path)
      anchorRef.current = path
    }
    setSelection(next)
  }

  function toggleGroup(group: GalleryItem[], on: boolean) {
    const next = new Set(selected.map((item) => item.path))
    for (const item of group) {
      if (on) next.add(item.path)
      else next.delete(item.path)
    }
    setSelection(next)
  }

  function isVideoPath(path: string) {
    return items.some((item) => item.path === path && isVideo(item))
  }

  /** Opens the editor, or plays a video, which cannot be edited. */
  function edit(path: string) {
    if (isVideoPath(path)) {
      setPreviewPath(path)
      return
    }
    void attempt(() => openEditor(path), "Could not open the editor")
  }

  function rename(path: string) {
    setRenaming(items.find((item) => item.path === path) ?? null)
  }

  /** Copies the picture, or the file of a video. */
  function copyOne(path: string) {
    if (isVideoPath(path)) {
      copyFiles([path])
      return
    }
    void attempt(() => copyImageFile(path), "Could not copy the image", "Copied to clipboard")
  }

  function copyFiles(paths: string[]) {
    void attempt(
      () => copyCaptureFiles(paths),
      "Could not copy the files",
      paths.length === 1 ? "File copied" : `${paths.length} files copied`,
    )
  }

  function copy(paths: string[]) {
    if (paths.length === 1 && paths[0]) copyOne(paths[0])
    else copyFiles(paths)
  }

  function reveal(paths: string[]) {
    void attempt(() => revealCaptures(paths), "Could not open the folder")
  }

  function openFolder() {
    void attempt(openSaveFolder, "Could not open the folder")
  }

  /** One file going to the Recycle Bin needs no question; several, or a permanent delete, do. */
  function requestDelete(paths: string[]) {
    if (paths.length === 0) return
    if (DELETES_TO_RECYCLE_BIN && paths.length === 1) {
      void remove(paths)
      return
    }
    setConfirming(paths)
    setConfirmOpen(true)
  }

  async function remove(paths: string[]) {
    if (deletingRef.current) return
    deletingRef.current = true
    try {
      const outcome = await deleteCaptures(paths)
      const failed = new Set(outcome.failed)
      const gone = new Set(paths.filter((path) => !failed.has(path)))
      // The capture to continue with: the next one that is left, else the one before.
      const start = visible.findIndex((item) => gone.has(item.path))
      const successor =
        visible.slice(start).find((item) => !gone.has(item.path)) ?? visible[start - 1]

      flushSync(() => {
        setItems((current) => current.filter((item) => !gone.has(item.path)))
        setSelection((current) => new Set([...current].filter((path) => !gone.has(path))))
        setPreviewPath((current) =>
          current && gone.has(current) ? (successor?.path ?? null) : current,
        )
        if (successor) setFocusedPath(successor.path)
      })
      if (successor && !document.querySelector(OPEN_LAYER)) focusCapture(successor.path)
      if (outcome.deleted > 0) {
        toast.success(
          DELETES_TO_RECYCLE_BIN
            ? `Moved ${countLabel(outcome.deleted)} to the Recycle Bin`
            : `Deleted ${countLabel(outcome.deleted)}`,
        )
      }
      if (outcome.failed.length > 0) {
        toast.error(`Could not delete ${countLabel(outcome.failed.length)}`, {
          description: outcome.error,
        })
      }
    } catch (error) {
      toast.error(errorMessage(error, "Could not delete"))
    } finally {
      deletingRef.current = false
    }
  }

  function onRenamed(from: string, to: string) {
    setSelection((current) => new Set([...current].map((path) => (path === from ? to : path))))
    setFocusedPath(to)
    toast.success("Renamed")
    void refresh()
  }

  function activate(path: string, event: MouseEvent) {
    if (compact) edit(path)
    else if (event.shiftKey) toggle(path, true)
    else if (event.ctrlKey || event.metaKey || selecting) toggle(path, false)
    else {
      anchorRef.current = path
      edit(path)
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || document.querySelector(OPEN_LAYER)) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key
    const letter = key.toLowerCase()
    const handled = () => event.preventDefault()

    if (key === "F5") {
      handled()
      void refresh()
      return
    }

    const target = event.target instanceof HTMLElement ? event.target : null
    if (target?.closest("input, textarea, [contenteditable]")) return
    const focused = target?.closest<HTMLElement>("[data-capture]")?.dataset.capture
    const targets = selecting ? selected.map((item) => item.path) : focused ? [focused] : []

    if (mod && letter === "a") {
      handled()
      if (!compact) selectAll()
    } else if (mod && letter === "c" && targets.length > 0) {
      handled()
      copy(targets)
    } else if (key === "Escape" && selecting) {
      handled()
      select([])
    } else if (key === "Delete" && !event.repeat && targets.length > 0) {
      handled()
      requestDelete(targets)
    } else if (key === "F2" && targets.length === 1 && targets[0]) {
      handled()
      rename(targets[0])
    } else if (key === " " && focused) {
      handled()
      if (event.repeat) return
      if (!compact && (mod || event.shiftKey)) toggle(focused, event.shiftKey)
      else setPreviewPath(focused)
    } else if (/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(key) && focused) {
      handled()
      const next = neighbor(focused, key)
      if (!next) return
      focusCapture(next)
      if (event.shiftKey && !compact) {
        if (!selecting) anchorRef.current = focused
        toggle(next, true)
      }
    }
  }

  // The latest handlers, behind identities that never change: cards stay memoized and the
  // window listener is only added once.
  const latest = useRef({ activate, toggle, edit, rename, copyOne, requestDelete, onKeyDown })
  useEffect(() => {
    latest.current = { activate, toggle, edit, rename, copyOne, requestDelete, onKeyDown }
  })
  const actions = useMemo<CardActions>(
    () => ({
      onActivate: (path, event) => latest.current.activate(path, event),
      onToggle: (path, range) => latest.current.toggle(path, range),
      onPreview: setPreviewPath,
      onEdit: (path) => latest.current.edit(path),
      onRename: (path) => latest.current.rename(path),
      onCopy: (path) => latest.current.copyOne(path),
      onDelete: (path) => latest.current.requestDelete([path]),
      onFocusItem: setFocusedPath,
    }),
    [],
  )
  useEffect(() => {
    const listener = (event: KeyboardEvent) => latest.current.onKeyDown(event)
    window.addEventListener("keydown", listener)
    return () => window.removeEventListener("keydown", listener)
  }, [])

  const totalBytes = visible.reduce((sum, item) => sum + item.sizeBytes, 0)
  const filtered = hasFilters(filters)

  return (
    <div
      ref={pageRef}
      className={cn("flex flex-1 flex-col", compact ? "p-2" : "gap-6 px-6 pb-6")}
    >
      {compact ? null : (
        <header
          ref={headerRef}
          className="sticky top-0 z-20 -mx-6 flex flex-col gap-4 border-b bg-background px-6 pt-6 pb-4"
        >
          {selecting ? (
            <SelectionBar
              selected={selected}
              allSelected={selected.length === visible.length}
              onSelectAll={selectAll}
              onCopy={() => copy(selected.map((item) => item.path))}
              onReveal={() => reveal(selected.map((item) => item.path))}
              onDelete={() => requestDelete(selected.map((item) => item.path))}
              onClear={() => select([])}
            />
          ) : (
            <div className="flex min-h-12 items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <h1 className="font-heading text-xl">Captures</h1>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {loading
                    ? "Loading…"
                    : `${filtered ? `${visible.length} of ` : ""}${countLabel(items.length)} · ${formatBytes(totalBytes)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Refresh"
                  title="Refresh (F5)"
                  onClick={() => void refresh()}
                >
                  <RefreshCwIcon />
                </Button>
                <Button variant="outline" onClick={openFolder}>
                  <FolderOpenIcon data-icon="inline-start" />
                  Open folder
                </Button>
              </div>
            </div>
          )}
          <GalleryToolbar
            filters={filters}
            onFiltersChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
            prefs={prefs}
            onPrefsChange={changePrefs}
            showEditHint={visible.length > 0 && !selecting}
          />
        </header>
      )}
      {!listenersEnabled && !compact ? (
        <Alert>
          <AlertTitle>Global hotkeys are off</AlertTitle>
          <AlertDescription>
            The screenshot, Screen Video, Live Draw, and Live Cursor hotkeys do nothing until you turn them on again.{" "}
            <Button variant="link" onClick={onOpenSettings}>
              Open Settings
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className={compact ? COMPACT_LAYOUT : LAYOUTS.grid}>
          {Array.from({ length: compact ? COMPACT_STEP : 8 }, (_, index) => (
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
              Start a screenshot from the {compact ? "tray menu" : "sidebar"}{IS_WINDOWS ? " or with the screenshot hotkey" : ""} to
              save a PNG into your captures folder.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {items.length > 0 && visible.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FunnelXIcon />
            </EmptyMedia>
            <EmptyTitle>No matching captures</EmptyTitle>
            <EmptyDescription>Nothing matches the filters.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>
              Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}

      {visible.length > 0 ? (
        <div className="flex flex-1 gap-4">
          {groups.length > 1 && !compact ? (
            <GalleryTimeline
              groups={groups}
              headerHeight={headerHeight}
              onJump={(group) => setFocusedPath(group.items[0]?.path ?? null)}
            />
          ) : null}
          <ContextMenu>
            <ContextMenuTrigger
              className="flex min-w-0 flex-1 flex-col gap-6"
              onContextMenuCapture={(event) => {
                const path = (event.target as HTMLElement).closest<HTMLElement>("[data-capture]")
                  ?.dataset.capture
                const inSelection = selected.some((item) => item.path === path)
                setMenuPaths(inSelection ? selected.map((item) => item.path) : path ? [path] : [])
              }}
            >
              {compact ? (
                <div>
                  <div role="list" className={COMPACT_LAYOUT}>
                    {rendered.map((item) => (
                      <CompactCard
                        key={item.path}
                        item={item}
                        tabStop={item.path === tabStop}
                        actions={actions}
                      />
                    ))}
                  </div>
                  {rendered.length < visible.length ? (
                    <LoadMore key={rendered.length} onReach={showMore} />
                  ) : null}
                </div>
              ) : (
                <>
                  {groups.map((group) => {
                    const count = group.items.filter((item) => selection.has(item.path)).length
                    const all = count === group.items.length
                    return (
                      <section
                        key={group.id}
                        id={groupElementId(group.id)}
                        aria-label={group.label}
                        className="flex flex-col gap-3"
                        style={{ scrollMarginTop: headerHeight + 24 }}
                      >
                        <div className="flex items-center gap-2">
                          <Checkbox
                            checked={all}
                            indeterminate={count > 0 && !all}
                            aria-label={`Select all in ${group.label}`}
                            onCheckedChange={() => toggleGroup(group.items, !all)}
                          />
                          <h2 className="text-sm font-medium text-muted-foreground">
                            {group.label}
                            <span className="font-normal tabular-nums"> · {group.items.length}</span>
                          </h2>
                        </div>
                        <div role="list" className={LAYOUTS[prefs.view]}>
                          {group.items.map((item) => (
                            <GalleryCard
                              key={item.path}
                              item={item}
                              view={prefs.view}
                              selected={selection.has(item.path)}
                              selecting={selecting}
                              tabStop={item.path === tabStop}
                              actions={actions}
                            />
                          ))}
                        </div>
                      </section>
                    )
                  })}
                  <p className={cn("text-xs text-muted-foreground", selecting && "invisible")}>
                    Click to edit, hold or F2 to rename, {MOD_KEY}click or Shift+click to select, Space to
                    preview, Del to delete.
                  </p>
                </>
              )}
            </ContextMenuTrigger>
            <ContextMenuContent className="min-w-56">
              {menuPaths.length === 0 ? (
                <ContextMenuGroup>
                  <ContextMenuItem onClick={openFolder}>
                    <FolderOpenIcon />
                    Open folder
                  </ContextMenuItem>
                  {compact ? null : (
                    <ContextMenuItem onClick={selectAll}>
                      <ListChecksIcon />
                      Select all
                      <ContextMenuShortcut>{MOD_KEY}A</ContextMenuShortcut>
                    </ContextMenuItem>
                  )}
                  <ContextMenuItem onClick={() => void refresh()}>
                    <RefreshCwIcon />
                    Refresh
                    <ContextMenuShortcut>F5</ContextMenuShortcut>
                  </ContextMenuItem>
                </ContextMenuGroup>
              ) : (
                <>
                  <ContextMenuGroup>
                    {menuItem ? (
                      <>
                        {isVideo(menuItem) ? null : (
                          <ContextMenuItem onClick={() => edit(menuItem.path)}>
                            <PencilIcon />
                            Open in editor
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem onClick={() => setPreviewPath(menuItem.path)}>
                          <ExpandIcon />
                          Preview
                          <ContextMenuShortcut>Space</ContextMenuShortcut>
                        </ContextMenuItem>
                        {isVideo(menuItem) ? null : (
                          <ContextMenuItem onClick={() => copyOne(menuItem.path)}>
                            <CopyIcon />
                            Copy image
                            <ContextMenuShortcut>{MOD_KEY}C</ContextMenuShortcut>
                          </ContextMenuItem>
                        )}
                      </>
                    ) : null}
                    <ContextMenuItem onClick={() => copyFiles(menuPaths)}>
                      <FilesIcon />
                      {menuItem ? "Copy file" : `Copy ${menuPaths.length} files`}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => reveal(menuPaths)}>
                      <FolderSearchIcon />
                      Show in folder
                    </ContextMenuItem>
                    {menuItem ? (
                      <ContextMenuItem onClick={() => setRenaming(menuItem)}>
                        <TextCursorInputIcon />
                        Rename
                        <ContextMenuShortcut>F2</ContextMenuShortcut>
                      </ContextMenuItem>
                    ) : null}
                  </ContextMenuGroup>
                  <ContextMenuSeparator />
                  <ContextMenuGroup>
                    <ContextMenuItem variant="destructive" onClick={() => requestDelete(menuPaths)}>
                      <Trash2Icon />
                      {menuItem ? "Delete" : `Delete ${menuPaths.length} captures`}
                      <ContextMenuShortcut>Del</ContextMenuShortcut>
                    </ContextMenuItem>
                  </ContextMenuGroup>
                </>
              )}
            </ContextMenuContent>
          </ContextMenu>
        </div>
      ) : null}

      <CapturePreview
        items={visible}
        path={previewPath}
        onPathChange={setPreviewPath}
        onEdit={(path) => {
          setPreviewPath(null)
          edit(path)
        }}
        onCopy={copyOne}
        onReveal={(path) => reveal([path])}
        onDelete={(path) => requestDelete([path])}
      />
      <RenameDialog item={renaming} onClose={() => setRenaming(null)} onRenamed={onRenamed} />
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {countLabel(confirming.length)}?</AlertDialogTitle>
            <AlertDialogDescription>
              {DELETES_TO_RECYCLE_BIN
                ? "They go to the Recycle Bin, where you can restore them."
                : "This is permanent and cannot be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false)
                void remove(confirming)
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
