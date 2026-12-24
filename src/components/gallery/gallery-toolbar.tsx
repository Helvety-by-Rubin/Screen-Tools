import { Grid2x2Icon, Grid3x3Icon, InfoIcon, ListIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useDismissed } from "@/hooks/use-dismissed"
import {
  DATE_LABELS,
  KIND_LABELS,
  KINDS,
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
  filters: GalleryFilters
  onFiltersChange: (patch: Partial<GalleryFilters>) => void
  prefs: GalleryPrefs
  onPrefsChange: (patch: Partial<GalleryPrefs>) => void
  /** Whether a click on a capture opens the editor right now. */
  showEditHint: boolean
}

export function GalleryToolbar({
  filters,
  onFiltersChange,
  prefs,
  onPrefsChange,
  showEditHint,
}: GalleryToolbarProps) {
  const [hintDismissed, dismissHint] = useDismissed("gallery-edit-hint")

  return (
    <div role="group" aria-label="Filter, sort, and view" className="flex flex-wrap items-center gap-2">
      <Picker
        label="Date"
        labels={DATE_LABELS}
        value={filters.date}
        onChange={(date) => onFiltersChange({ date })}
      />
      <Picker
        label="Type"
        labels={KIND_LABELS}
        options={KINDS}
        value={filters.kind}
        onChange={(kind) => onFiltersChange({ kind })}
      />
      <Picker
        label="Sort"
        labels={SORT_LABELS}
        value={prefs.sort}
        onChange={(sort) => onPrefsChange({ sort })}
      />
      {/* Keeps its space while hidden, so nothing jumps, until it is dismissed for good. */}
      {!hintDismissed ? (
        <div
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-lg bg-orange-400 pr-1 pl-2.5 text-xs font-medium text-orange-950",
            !showEditHint && "invisible",
          )}
        >
          <InfoIcon className="size-3.5 shrink-0" />
          Click an image to edit, hold to rename
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss hint"
            title="Dismiss"
            className="hover:bg-orange-950/15 hover:text-orange-950 focus-visible:border-orange-950 focus-visible:ring-orange-950/50 dark:hover:bg-orange-950/15"
            onClick={dismissHint}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      <ToggleGroup
        variant="outline"
        spacing={0}
        aria-label="View"
        className="ml-auto"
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
  options = Object.keys(labels) as T[],
  value,
  onChange,
}: {
  label: string
  labels: Record<T, string>
  /** All of the labels if not set. */
  options?: readonly T[]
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
      <SelectTrigger aria-label={label} className="min-w-30">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {options.map((key) => (
            <SelectItem key={key} value={key}>
              {labels[key]}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
