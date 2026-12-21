import type { RefObject } from "react"
import {
  Grid2x2Icon,
  Grid3x3Icon,
  ListIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  DATE_LABELS,
  KIND_LABELS,
  SORT_LABELS,
  type GalleryFilters,
  type GalleryPrefs,
  type GalleryView,
} from "@/lib/gallery"

const VIEWS: { value: GalleryView; label: string; icon: typeof ListIcon }[] = [
  { value: "grid", label: "Grid", icon: Grid3x3Icon },
  { value: "large", label: "Large grid", icon: Grid2x2Icon },
  { value: "list", label: "List", icon: ListIcon },
]

type GalleryToolbarProps = {
  searchRef: RefObject<HTMLInputElement | null>
  filters: GalleryFilters
  onFiltersChange: (patch: Partial<GalleryFilters>) => void
  prefs: GalleryPrefs
  onPrefsChange: (patch: Partial<GalleryPrefs>) => void
}

export function GalleryToolbar({
  searchRef,
  filters,
  onFiltersChange,
  prefs,
  onPrefsChange,
}: GalleryToolbarProps) {
  return (
    <div role="search" className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-48 flex-1">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchRef}
          value={filters.query}
          placeholder="Search by name, date, or size"
          aria-label="Search captures"
          className="px-8"
          onChange={(event) => onFiltersChange({ query: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            if (filters.query) onFiltersChange({ query: "" })
            else event.currentTarget.blur()
          }}
        />
        {filters.query ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Clear search"
            className="absolute top-1/2 right-1 -translate-y-1/2"
            onClick={() => {
              onFiltersChange({ query: "" })
              searchRef.current?.focus()
            }}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
      <Picker
        label="Date"
        labels={DATE_LABELS}
        value={filters.date}
        onChange={(date) => onFiltersChange({ date })}
      />
      <Picker
        label="Type"
        labels={KIND_LABELS}
        value={filters.kind}
        onChange={(kind) => onFiltersChange({ kind })}
      />
      <Picker
        label="Sort"
        labels={SORT_LABELS}
        value={prefs.sort}
        onChange={(sort) => onPrefsChange({ sort })}
      />
      <ToggleGroup
        variant="outline"
        spacing={0}
        aria-label="View"
        value={[prefs.view]}
        onValueChange={(value) => {
          const view = VIEWS.find((option) => option.value === value[0])
          if (view) onPrefsChange({ view: view.value })
        }}
      >
        {VIEWS.map(({ value, label, icon: Icon }) => (
          <ToggleGroupItem key={value} value={value} aria-label={label} title={label}>
            <Icon />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}

function Picker<T extends string>({
  label,
  labels,
  value,
  onChange,
}: {
  label: string
  labels: Record<T, string>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <Select
      items={labels}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next as T)
      }}
    >
      <SelectTrigger aria-label={label} className="w-34">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {(Object.keys(labels) as T[]).map((key) => (
            <SelectItem key={key} value={key}>
              {labels[key]}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
