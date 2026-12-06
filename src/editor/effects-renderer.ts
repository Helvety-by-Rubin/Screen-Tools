import { clamp, effectiveCornerRadius } from "./geometry"
import type { BlurLayer, HighlightLayer, Layer } from "./types"

export type PixelEffectsOptions = {
  blurInvert: boolean
  highlightDimPercent: number
  highlightInvert: boolean
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  return canvas
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = effectiveCornerRadius({ x, y, width, height }, radius)
  ctx.beginPath()
  if (r > 0) {
    ctx.roundRect(x, y, width, height, r)
  } else {
    ctx.rect(x, y, width, height)
  }
}

/**
 * Renders the base image plus all visible pixel-effect layers (Blur & Highlight)
 * onto an offscreen canvas at full native lossless resolution.
 *
 * - Blur: blurs inside each region (with per-layer radius, corner radius, and Gaussian feather).
 *   When `blurInvert` is true, blurs everything outside the union of all blur regions.
 * - Highlight: spotlights the union of highlight regions by dimming everything outside them.
 *   When `highlightInvert` is true, dims inside the regions instead.
 */
export function renderComposedBase(
  sourceImage: HTMLImageElement,
  width: number,
  height: number,
  layers: readonly Layer[],
  options: PixelEffectsOptions,
  targetCanvas?: HTMLCanvasElement,
): HTMLCanvasElement {
  const out = targetCanvas ?? createCanvas(width, height)
  if (out.width !== width) out.width = width
  if (out.height !== height) out.height = height
  const ctx = out.getContext("2d")
  if (!ctx) {
    return out
  }

  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(sourceImage, 0, 0, width, height)

  const blurLayers = layers.filter(
    (layer): layer is BlurLayer =>
      layer.visible && layer.type === "blur" && layer.rect.width > 0 && layer.rect.height > 0 && layer.radius > 0,
  )

  if (blurLayers.length > 0) {
    applyBlurLayers(ctx, sourceImage, width, height, blurLayers, options.blurInvert)
  }

  const highlightLayers = layers.filter(
    (layer): layer is HighlightLayer =>
      layer.visible && layer.type === "highlight" && layer.rect.width > 0 && layer.rect.height > 0,
  )

  if (highlightLayers.length > 0) {
    applyHighlightLayers(
      ctx,
      width,
      height,
      highlightLayers,
      options.highlightDimPercent,
      options.highlightInvert,
    )
  }

  return out
}

function makeBlurredCanvas(
  sourceImage: HTMLImageElement,
  width: number,
  height: number,
  radius: number,
): HTMLCanvasElement {
  // Expand padding slightly so edge pixels don't darken/transparent-bleed during Gaussian blur
  const pad = Math.ceil(radius * 2)
  const padded = createCanvas(width + pad * 2, height + pad * 2)
  const pCtx = padded.getContext("2d")
  if (pCtx) {
    // Clamp-edge fill by stretching border pixels before drawing the image
    pCtx.drawImage(sourceImage, 0, 0, width, 1, pad, 0, width, pad)
    pCtx.drawImage(sourceImage, 0, height - 1, width, 1, pad, pad + height, width, pad)
    pCtx.drawImage(sourceImage, 0, 0, 1, height, 0, pad, pad, height)
    pCtx.drawImage(sourceImage, width - 1, 0, 1, height, pad + width, pad, pad, height)
    pCtx.drawImage(sourceImage, 0, 0, 1, 1, 0, 0, pad, pad)
    pCtx.drawImage(sourceImage, width - 1, 0, 1, 1, pad + width, 0, pad, pad)
    pCtx.drawImage(sourceImage, 0, height - 1, 1, 1, 0, pad + height, pad, pad)
    pCtx.drawImage(sourceImage, width - 1, height - 1, 1, 1, pad + width, pad + height, pad, pad)
    pCtx.drawImage(sourceImage, pad, pad, width, height)
  }

  const blurred = createCanvas(width, height)
  const bCtx = blurred.getContext("2d")
  if (bCtx) {
    bCtx.filter = `blur(${radius}px)`
    bCtx.drawImage(padded, -pad, -pad)
    bCtx.filter = "none"
  }
  return blurred
}

function applyBlurLayers(
  ctx: CanvasRenderingContext2D,
  sourceImage: HTMLImageElement,
  width: number,
  height: number,
  blurLayers: BlurLayer[],
  invert: boolean,
) {
  if (invert) {
    // Blur everything outside the union of all blur regions using the max radius
    const maxRadius = blurLayers.reduce((acc, layer) => Math.max(acc, layer.radius), 1)
    const blurred = makeBlurredCanvas(sourceImage, width, height, maxRadius)

    const mask = createCanvas(width, height)
    const mCtx = mask.getContext("2d")
    if (!mCtx) return

    mCtx.fillStyle = "#ffffff"
    mCtx.fillRect(0, 0, width, height)
    mCtx.globalCompositeOperation = "destination-out"
    for (const layer of blurLayers) {
      mCtx.save()
      if (layer.feather > 0) {
        mCtx.filter = `blur(${layer.feather}px)`
      }
      traceRoundedRect(
        mCtx,
        layer.rect.x,
        layer.rect.y,
        layer.rect.width,
        layer.rect.height,
        layer.cornerRadius,
      )
      mCtx.fillStyle = "#ffffff"
      mCtx.fill()
      mCtx.restore()
    }

    const maskedBlur = createCanvas(width, height)
    const mbCtx = maskedBlur.getContext("2d")
    if (!mbCtx) return
    mbCtx.drawImage(blurred, 0, 0)
    mbCtx.globalCompositeOperation = "destination-in"
    mbCtx.drawImage(mask, 0, 0)

    ctx.drawImage(maskedBlur, 0, 0)
    return
  }

  // Group by radius to avoid redundant full-image blur passes when multiple regions share a radius
  const blurredByRadius = new Map<number, HTMLCanvasElement>()
  for (const layer of blurLayers) {
    const r = Math.max(1, Math.round(layer.radius))
    let blurred = blurredByRadius.get(r)
    if (!blurred) {
      blurred = makeBlurredCanvas(sourceImage, width, height, r)
      blurredByRadius.set(r, blurred)
    }

    if (layer.feather <= 0) {
      ctx.save()
      traceRoundedRect(
        ctx,
        layer.rect.x,
        layer.rect.y,
        layer.rect.width,
        layer.rect.height,
        layer.cornerRadius,
      )
      ctx.clip()
      ctx.drawImage(blurred, 0, 0)
      ctx.restore()
    } else {
      const feather = Math.round(layer.feather)
      const pad = Math.ceil(feather * 3)
      const bx = Math.max(0, layer.rect.x - pad)
      const by = Math.max(0, layer.rect.y - pad)
      const br = Math.min(width, layer.rect.x + layer.rect.width + pad)
      const bb = Math.min(height, layer.rect.y + layer.rect.height + pad)
      const bw = Math.max(1, br - bx)
      const bh = Math.max(1, bb - by)

      const patch = createCanvas(bw, bh)
      const pCtx = patch.getContext("2d")
      if (!pCtx) continue

      pCtx.filter = `blur(${feather}px)`
      traceRoundedRect(
        pCtx,
        layer.rect.x - bx,
        layer.rect.y - by,
        layer.rect.width,
        layer.rect.height,
        layer.cornerRadius,
      )
      pCtx.fillStyle = "#ffffff"
      pCtx.fill()
      pCtx.filter = "none"

      pCtx.globalCompositeOperation = "source-in"
      pCtx.drawImage(blurred, bx, by, bw, bh, 0, 0, bw, bh)

      ctx.drawImage(patch, bx, by)
    }
  }
}

function applyHighlightLayers(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  highlightLayers: HighlightLayer[],
  dimPercent: number,
  invert: boolean,
) {
  const dimAlpha = clamp(dimPercent, 0, 90) / 100
  if (dimAlpha <= 0) {
    return
  }

  const overlay = createCanvas(width, height)
  const oCtx = overlay.getContext("2d")
  if (!oCtx) {
    return
  }

  if (invert) {
    // Dim INSIDE the union of highlight regions (use union mask so overlapping regions don't double-dim)
    oCtx.fillStyle = "#000000"
    for (const layer of highlightLayers) {
      traceRoundedRect(
        oCtx,
        layer.rect.x,
        layer.rect.y,
        layer.rect.width,
        layer.rect.height,
        layer.cornerRadius,
      )
      oCtx.fill()
    }
    ctx.save()
    ctx.globalAlpha = dimAlpha
    ctx.drawImage(overlay, 0, 0)
    ctx.restore()
  } else {
    // Spotlight: dim everything OUTSIDE the union of highlight regions
    oCtx.fillStyle = `rgba(0, 0, 0, ${dimAlpha})`
    oCtx.fillRect(0, 0, width, height)
    oCtx.globalCompositeOperation = "destination-out"
    oCtx.fillStyle = "#ffffff"
    for (const layer of highlightLayers) {
      traceRoundedRect(
        oCtx,
        layer.rect.x,
        layer.rect.y,
        layer.rect.width,
        layer.rect.height,
        layer.cornerRadius,
      )
      oCtx.fill()
    }
    ctx.drawImage(overlay, 0, 0)
  }
}
