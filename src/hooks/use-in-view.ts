import { useEffect, useRef, useState } from "react"

/** Turns true once the element is on screen or close to it, and stays true. */
export function useInView<T extends HTMLElement>(rootMargin = "600px") {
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
