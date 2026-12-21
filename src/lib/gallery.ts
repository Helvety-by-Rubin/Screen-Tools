import type { GalleryItem, GallerySection } from "@/lib/types"

export type DateFilter = "any" | "today" | "week" | "month"
export type KindFilter = "all" | "captured" | "edited"
export type SortOrder = "newest" | "oldest" | "name" | "largest"
export type GalleryView = "grid" | "large" | "list"

export type GalleryFilters = {
  query: string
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
  items: GalleryItem[]
}

export const NO_FILTERS: GalleryFilters = { query: "", date: "any", kind: "all" }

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
}

export const SORT_LABELS: Record<SortOrder, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name",
  largest: "Largest first",
}

const SECTION_LABELS: Record<GallerySection, string> = {
  today: "Today",
  yesterday: "Yesterday",
  lastWeek: "Last week",
  older: "Older",
}

const DATE_FILTER_DAYS: Record<Exclude<DateFilter, "any">, number> = {
  today: 1,
  week: 7,
  month: 30,
}

export function hasFilters(filters: GalleryFilters) {
  return filters.query.trim() !== "" || filters.date !== "any" || filters.kind !== "all"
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
  const words = filters.query.toLowerCase().split(/\s+/).filter(Boolean)
  const earliest = earliestUnix(filters.date, now)
  return items.filter((item) => {
    if (item.modifiedUnix < earliest) return false
    if (filters.kind !== "all" && item.edited !== (filters.kind === "edited")) return false
    const text = `${item.fileName} ${item.modifiedDisplay} ${dimensions(item)}`.toLowerCase()
    return words.every((word) => text.includes(word))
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

/** Date headings only make sense while the captures are in date order. */
export function groupItems(sorted: GalleryItem[], sort: SortOrder): GalleryGroup[] {
  if (sorted.length === 0) return []
  if (sort === "name" || sort === "largest") {
    return [{ id: "all", label: SORT_LABELS[sort], items: sorted }]
  }
  const groups = new Map<GallerySection, GalleryItem[]>()
  for (const item of sorted) {
    const group = groups.get(item.section)
    if (group) group.push(item)
    else groups.set(item.section, [item])
  }
  return Array.from(groups, ([section, items]) => ({
    id: section,
    label: SECTION_LABELS[section],
    items,
  }))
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
