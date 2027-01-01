import { useEffect, useRef, useState } from "react"
import { cn } from "cn"

import { countLabel, timelineEntries, type GalleryGroup } from "@/lib/gallery"

export function groupElementId(id: string) {
  return `captures-${id}`
}

type GalleryTimelineProps = {
  groups: GalleryGroup[]
  /** Height of the sticky page header, which covers the top of the scrolled captures. */
  headerHeight: number
  onJump: (group: GalleryGroup) => void
}

/** Jumps between the periods of the gallery and shows which one is on screen. */
export function GalleryTimeline({ groups, headerHeight, onJump }: GalleryTimelineProps) {
  const navRef = useRef<HTMLElement>(null)
  // The last periods may be too short to reach the top, so a jump holds until the next scroll.
  const jumpRef = useRef<{ id: string; scrollTop: number } | null>(null)
  const [scrolledId, setScrolledId] = useState<string | null>(null)
  const active = groups.find((group) => group.id === scrolledId) ?? groups[0]
  const activeId = active?.id

  useEffect(() => {
    const scroller = navRef.current?.closest<HTMLElement>("[data-scroller]")
    if (!scroller) return
    const update = () => {
      const jump = jumpRef.current
      if (jump && Math.abs(scroller.scrollTop - jump.scrollTop) < 2) {
        setScrolledId(jump.id)
        return
      }
      jumpRef.current = null
      const start = scroller.getBoundingClientRect().top + headerHeight + 48
      let current = groups[0]?.id ?? null
      for (const group of groups) {
        const top = document.getElementById(groupElementId(group.id))?.getBoundingClientRect().top
        if (top === undefined || top > start) break
        current = group.id
      }
      const { scrollTop, clientHeight, scrollHeight } = scroller
      const atEnd = scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 2
      setScrolledId(atEnd ? (groups[groups.length - 1]?.id ?? null) : current)
    }
    update()
    scroller.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    return () => {
      scroller.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [groups, headerHeight])

  // Keeps the current period visible when the timeline itself has to scroll.
  useEffect(() => {
    const nav = navRef.current
    const entry = nav?.querySelector<HTMLElement>("[aria-current]")
    if (!nav || !entry) return
    const bottom = entry.offsetTop + entry.offsetHeight
    if (entry.offsetTop < nav.scrollTop) nav.scrollTop = entry.offsetTop
    else if (bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = bottom - nav.clientHeight
  }, [activeId])

  function jump(group: GalleryGroup) {
    document.getElementById(groupElementId(group.id))?.scrollIntoView({ block: "start" })
    const scrollTop = navRef.current?.closest("[data-scroller]")?.scrollTop ?? 0
    jumpRef.current = { id: group.id, scrollTop }
    setScrolledId(group.id)
    onJump(group)
  }

  return (
    <nav
      ref={navRef}
      aria-label="Timeline"
      className="sticky -mt-1 w-28 shrink-0 self-start overflow-y-auto [scrollbar-width:none]"
      // The rows are 8px taller than the group headings; 4px up puts their centers level.
      // 2rem leaves room for the title bar.
      style={{ top: headerHeight + 20, maxHeight: `calc(100svh - 2rem - ${headerHeight + 44}px)` }}
    >
      <ul className="relative flex flex-col before:absolute before:inset-y-3.5 before:left-[5px] before:w-0.5 before:bg-border">
        {timelineEntries(groups, active).map((entry) => {
          const current = entry.kind === "group" && entry.target.id === activeId
          return (
            <li key={entry.id}>
              <button
                type="button"
                aria-current={current ? "true" : undefined}
                aria-label={`${entry.name}, ${countLabel(entry.count)}`}
                title={`${entry.name} · ${countLabel(entry.count)}`}
                onClick={() => jump(entry.target)}
                className={cn(
                  "group/entry relative flex h-7 w-full items-center gap-2 rounded-md pr-1 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  entry.kind === "year" && "font-medium",
                  current && "font-medium text-foreground",
                )}
              >
                <span className="flex w-3 shrink-0 justify-center">
                  <span
                    className={cn(
                      "rounded-full ring-2 ring-background transition-colors",
                      entry.kind === "year" ? "size-2" : "size-1.5",
                      current
                        ? "size-2.5 bg-foreground"
                        : "bg-muted-foreground group-hover/entry:bg-foreground",
                    )}
                  />
                </span>
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                <span className="font-normal text-muted-foreground tabular-nums">
                  {entry.count}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
