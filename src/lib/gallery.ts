import { IS_WINDOWS } from "@/lib/platform"
import type { GalleryItem } from "@/lib/types"

export type DateFilter = "any" | "today" | "week" | "month"
export type KindFilter = "all" | "captured" | "edited" | "video"
export type SortOrder = "newest" | "oldest" | "name" | "largest"
export type GalleryView = "grid" | "large" | "list"

export type GalleryFilters = {
  date: DateFilter
  kind: KindFilter
}

export type GalleryPrefs = {
  sort: SortOrder
  view: GalleryView
}

export type GalleryGroup = {
  id: string
  label: string
  /** Set for the calendar months that the timeline lists under their year. */
  month?: { year: number; name: string }
  items: GalleryItem[]
}

/** A stop on the timeline: one group, or a year standing for its months. */
export type TimelineEntry = {
  id: string
  kind: "group" | "year"
  label: string
  /** The label in full, for a month that is listed under its year. */
  name: string
  count: number
  target: GalleryGroup
}

export const NO_FILTERS: GalleryFilters = { date: "any", kind: "all" }

export const DATE_LABELS: Record<DateFilter, string> = {
  any: "Any date",
  today: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
}

export const KIND_LABELS: Record<KindFilter, string> = {
  all: "All captures",
  captured: "Originals",
  edited: "Edited",
  video: "Videos",
}

/** Only Windows has videos for now. */
export const KINDS: readonly KindFilter[] = IS_WINDOWS
  ? ["all", "captured", "edited", "video"]
  : ["all", "captured", "edited"]

export const SORT_LABELS: Record<SortOrder, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name",
  largest: "Largest first",
}

const DATE_FILTER_DAYS: Record<Exclude<DateFilter, "any">, number> = {
  today: 1,
  week: 7,
  month: 30,
}

export function hasFilters(filters: GalleryFilters) {
  return filters.date !== "any" || filters.kind !== "all"
}

/** Start of the first local calendar day inside the filter, in Unix seconds. */
function earliestUnix(date: DateFilter, now: Date) {
  if (date === "any") return Number.NEGATIVE_INFINITY
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (DATE_FILTER_DAYS[date] - 1),
  )
  return start.getTime() / 1000
}

export function filterItems(items: GalleryItem[], filters: GalleryFilters, now = new Date()) {
  const earliest = earliestUnix(filters.date, now)
  return items.filter((item) => {
    if (item.modifiedUnix < earliest) return false
    if (filters.kind === "all") return true
    if (isVideo(item)) return filters.kind === "video"
    return filters.kind === (item.edited ? "edited" : "captured")
  })
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

export function sortItems(items: GalleryItem[], sort: SortOrder) {
  return [...items].sort((a, b) => {
    if (sort === "newest") return b.modifiedUnix - a.modifiedUnix
    if (sort === "oldest") return a.modifiedUnix - b.modifiedUnix
    if (sort === "largest") return b.sizeBytes - a.sizeBytes
    return byName.compare(a.fileName, b.fileName)
  })
}

const monthName = new Intl.DateTimeFormat("en", { month: "long" })

/** Days since the epoch of the local calendar day, unaffected by daylight saving time. */
function dayNumber(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

/** The period a capture belongs to. Weeks start on Monday. */
function periodOf(date: Date, now: Date): Omit<GalleryGroup, "items"> {
  const today = dayNumber(now)
  const day = dayNumber(date)
  const monday = today - ((now.getDay() + 6) % 7)
  if (day >= today) return { id: "today", label: "Today" }
  if (day === today - 1) return { id: "yesterday", label: "Yesterday" }
  if (day >= monday) return { id: "this-week", label: "This week" }
  if (day >= monday - 7) return { id: "last-week", label: "Last week" }

  const year = date.getFullYear()
  const month = date.getMonth()
  const monthsAgo = (now.getFullYear() - year) * 12 + now.getMonth() - month
  if (monthsAgo === 0) return { id: "this-month", label: "This month" }
  if (monthsAgo === 1) return { id: "last-month", label: "Last month" }
  const name = monthName.format(date)
  return { id: `${year}-${month + 1}`, label: `${name} ${year}`, month: { year, name } }
}

/** Date headings only make sense while the captures are in date order. */
export function groupItems(sorted: GalleryItem[], sort: SortOrder, now = new Date()): GalleryGroup[] {
  if (sorted.length === 0) return []
  if (sort === "name" || sort === "largest") {
    return [{ id: "all", label: SORT_LABELS[sort], items: sorted }]
  }
  const groups = new Map<string, GalleryGroup>()
  for (const item of sorted) {
    const period = periodOf(new Date(item.modifiedUnix * 1000), now)
    const group = groups.get(period.id)
    if (group) group.items.push(item)
    else groups.set(period.id, { ...period, items: [item] })
  }
  return [...groups.values()]
}

/** The groups in order, with only the year being viewed, or else the first, opened into months. */
export function timelineEntries(groups: GalleryGroup[], active?: GalleryGroup): TimelineEntry[] {
  const openYear = active?.month?.year ?? groups.find((group) => group.month)?.month?.year
  const entries: TimelineEntry[] = []
  let yearEntry: TimelineEntry | undefined
  for (const group of groups) {
    const count = group.items.length
    if (group.month) {
      const year = String(group.month.year)
      if (yearEntry?.label === year) yearEntry.count += count
      else {
        yearEntry = { id: `year-${year}`, kind: "year", label: year, name: year, count, target: group }
        entries.push(yearEntry)
      }
      if (group.month.year !== openYear) continue
    }
    entries.push({
      id: group.id,
      kind: "group",
      label: group.month?.name ?? group.label,
      name: group.label,
      count,
      target: group,
    })
  }
  return entries
}

export function isVideo(item: GalleryItem) {
  return item.durationMs !== null
}

/** Such as `0:07` or `1:02:45`. */
export function formatDuration(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const pad = (value: number) => String(value).padStart(2, "0")
  const minutes = Math.floor(seconds / 60)
  const rest = pad(seconds % 60)
  return minutes < 60
    ? `${minutes}:${rest}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${rest}`
}

export function dimensions(item: GalleryItem) {
  return item.width > 0 && item.height > 0 ? `${item.width}×${item.height}` : ""
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export function countLabel(count: number) {
  return count === 1 ? "1 capture" : `${count} captures`
}

const PREFS_KEY = "gallery-prefs"
const DEFAULT_PREFS: GalleryPrefs = { sort: "newest", view: "grid" }

export function loadPrefs(): GalleryPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<GalleryPrefs>
    return {
      sort: saved.sort && saved.sort in SORT_LABELS ? saved.sort : DEFAULT_PREFS.sort,
      view:
        saved.view === "grid" || saved.view === "large" || saved.view === "list"
          ? saved.view
          : DEFAULT_PREFS.view,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrefs(prefs: GalleryPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // Not being able to remember the view is harmless.
  }
}
