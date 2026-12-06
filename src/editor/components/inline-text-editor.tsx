import { useEffect, useLayoutEffect, useRef } from "react"

import type { TextLayer } from "../types"

type InlineTextEditorProps = {
  layer: TextLayer
  scale: number
  canvasWidth: number
  canvasHeight: number
  onCommit: (text: string) => void
  onCancel: () => void
}

export function InlineTextEditor({
  layer,
  scale,
  canvasWidth,
  canvasHeight,
  onCommit,
  onCancel,
}: InlineTextEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const settledRef = useRef(false)

  useEffect(() => {
    const textarea = ref.current
    if (!textarea) {
      return
    }
    textarea.focus()
    textarea.select()
  }, [])

  const autoResize = () => {
    const textarea = ref.current
    if (!textarea) {
      return
    }
    textarea.style.height = "auto"
    const maxH = Math.max(36, canvasHeight - layer.y * scale)
    textarea.style.height = `${Math.min(maxH, Math.max(Math.ceil(layer.size * scale * 1.4), textarea.scrollHeight))}px`
  }

  useLayoutEffect(() => {
    autoResize()
  }, [scale, layer.size, layer.wrapWidth])

  const scaledLeft = Math.max(0, layer.x * scale)
  const scaledTop = Math.max(0, layer.y * scale)
  const scaledWidth = Math.max(
    110,
    Math.min(layer.wrapWidth * scale + 12, Math.max(110, canvasWidth - scaledLeft)),
  )

  return (
    <textarea
      ref={ref}
      defaultValue={layer.text}
      spellCheck={false}
      placeholder="Type annotation…"
      className="absolute z-20 resize-none overflow-hidden rounded-md border border-[#FF0066] bg-black/55 px-1.5 py-0.5 shadow-lg backdrop-blur-[2px] outline-none"
      style={{
        left: scaledLeft,
        top: scaledTop,
        width: scaledWidth,
        fontSize: Math.max(10, layer.size * scale),
        lineHeight: 1.28,
        fontWeight: layer.bold ? 700 : 400,
        fontStyle: layer.italic ? "italic" : "normal",
        fontFamily: `"${layer.fontFamily}", "Geist Variable", sans-serif`,
        color: layer.color,
        textShadow: layer.hasShadow ? "1px 1px 3px rgba(0,0,0,0.75)" : undefined,
      }}
      onInput={autoResize}
      onPointerDown={(event) => event.stopPropagation()}
      onBlur={(event) => {
        if (!settledRef.current) {
          settledRef.current = true
          onCommit(event.target.value)
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          settledRef.current = true
          onCancel()
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault()
          event.stopPropagation()
          if (!settledRef.current) {
            settledRef.current = true
            onCommit(event.currentTarget.value)
          }
        }
      }}
    />
  )
}
