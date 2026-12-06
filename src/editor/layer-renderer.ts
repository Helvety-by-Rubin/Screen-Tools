import {
  arrowControlPoint,
  clamp,
  effectiveCornerRadius,
  evaluateQuadratic,
  evaluateQuadraticTangent,
  getMagnifierConnectorEndpoints,
  isArrowStraight,
  textCanvasFont,
  wrapTextLines,
} from "./geometry"
import type { ArrowLayer, BorderLayer, Layer, MagnifierLayer, TextLayer } from "./types"

/**
 * Draws all visible vector layers onto the target canvas context.
 * Shared identically between the interactive viewport and the lossless PNG exporter.
 */
export function renderVectorLayers(
  ctx: CanvasRenderingContext2D,
  layers: readonly Layer[],
  composedBase: HTMLCanvasElement,
  skipLayerId?: string | null,
) {
  for (const layer of layers) {
    if (!layer.visible || layer.id === skipLayerId) {
      continue
    }
    renderSingleVectorLayer(ctx, layer, composedBase)
  }
}

export function renderSingleVectorLayer(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  composedBase: HTMLCanvasElement,
) {
  switch (layer.type) {
    case "text":
      renderTextLayer(ctx, layer)
      break
    case "border":
      renderBorderLayer(ctx, layer)
      break
    case "arrow":
      renderArrowLayer(ctx, layer)
      break
    case "magnifier":
      renderMagnifierLayer(ctx, layer, composedBase)
      break
    case "blur":
    case "highlight":
      // Rendered in the pixel-effects base pass
      break
  }
}

// ---------------------------------------------------------------------------
// Text layer
// ---------------------------------------------------------------------------

function renderTextLayer(ctx: CanvasRenderingContext2D, layer: TextLayer) {
  const lines = wrapTextLines(layer)
  const lineHeight = Math.max(1, layer.size * 1.28)

  ctx.save()
  ctx.font = textCanvasFont(layer)
  ctx.textBaseline = "top"
  ctx.textAlign = "left"

  // Feathered multi-pass drop shadow
  if (layer.hasShadow) {
    const shadowSteps = [
      { offset: 2, alpha: 0.42 },
      { offset: 3, alpha: 0.24 },
      { offset: 4, alpha: 0.14 },
    ]
    for (const step of shadowSteps) {
      ctx.fillStyle = `rgba(0, 0, 0, ${step.alpha})`
      lines.forEach((line, i) => {
        ctx.fillText(line, layer.x + step.offset, layer.y + i * lineHeight + step.offset)
      })
    }
  }

  // Crisp circular-join outline border
  if (layer.hasBorder && layer.borderThickness > 0) {
    ctx.strokeStyle = layer.borderColor
    ctx.lineWidth = Math.max(1, layer.borderThickness * 2)
    ctx.lineJoin = "round"
    ctx.miterLimit = 2
    lines.forEach((line, i) => {
      ctx.strokeText(line, layer.x, layer.y + i * lineHeight)
    })
  }

  // Main text fill
  ctx.fillStyle = layer.color
  lines.forEach((line, i) => {
    ctx.fillText(line, layer.x, layer.y + i * lineHeight)
  })
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Border layer
// ---------------------------------------------------------------------------

function renderBorderLayer(ctx: CanvasRenderingContext2D, layer: BorderLayer) {
  const { rect } = layer
  if (rect.width <= 0 || rect.height <= 0) {
    return
  }
  const radius = effectiveCornerRadius(rect, layer.cornerRadius)

  ctx.save()
  if (layer.hasShadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)"
    ctx.shadowBlur = Math.max(4, layer.thickness * 1.2)
    ctx.shadowOffsetX = 2
    ctx.shadowOffsetY = 2
  }
  ctx.strokeStyle = layer.color
  ctx.lineWidth = Math.max(1, layer.thickness)
  ctx.lineJoin = "round"
  ctx.beginPath()
  if (radius > 0) {
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius)
  } else {
    ctx.rect(rect.x, rect.y, rect.width, rect.height)
  }
  ctx.stroke()
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Arrow layer (faithful port of legacy ArrowRendering.cs: Tapered & Straight)
// ---------------------------------------------------------------------------

function renderArrowLayer(ctx: CanvasRenderingContext2D, layer: ArrowLayer) {
  const chordLen = Math.hypot(layer.endX - layer.startX, layer.endY - layer.startY)
  if (chordLen < 1) {
    return
  }
  const baseThickness = Math.max(1, layer.thickness)
  const isTapered = layer.formStyle === "Tapered"

  ctx.save()

  // Feathered drop shadow
  if (layer.hasShadow) {
    ctx.save()
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)"
    ctx.shadowBlur = Math.max(4, baseThickness * 1.4)
    ctx.shadowOffsetX = 2
    ctx.shadowOffsetY = 2
    drawArrowPrimitive(ctx, layer, layer.color, baseThickness, 0)
    ctx.restore()
  }

  // Optional outer border
  if (layer.hasBorder && layer.borderThickness > 0) {
    const bt = clamp(layer.borderThickness, 1, 12)
    drawArrowPrimitive(
      ctx,
      layer,
      layer.borderColor,
      isTapered ? baseThickness : baseThickness + bt * 2,
      isTapered ? bt : 0,
    )
  }

  // Main arrow fill/stroke
  drawArrowPrimitive(ctx, layer, layer.color, baseThickness, 0)

  ctx.restore()
}

function drawArrowPrimitive(
  ctx: CanvasRenderingContext2D,
  layer: ArrowLayer,
  color: string,
  thickness: number,
  widthExpansion: number,
) {
  const { startX, startY, endX: tipX, endY: tipY } = layer
  const cp = arrowControlPoint(layer)
  const straight = isArrowStraight(layer)
  const isTapered = layer.formStyle === "Tapered"

  // Tip tangent
  let tdx = straight ? tipX - startX : tipX - cp.x
  let tdy = straight ? tipY - startY : tipY - cp.y
  let tLen = Math.hypot(tdx, tdy)
  if (tLen < 0.001) {
    tdx = tipX - startX
    tdy = tipY - startY
    tLen = Math.hypot(tdx, tdy)
  }
  if (tLen < 0.001) {
    return
  }
  const unitX = tdx / tLen
  const unitY = tdy / tLen
  const normalX = -unitY
  const normalY = unitX

  const headLength = isTapered ? Math.max(14, thickness * 4.0) : Math.max(12, thickness * 3.5)
  const headWidth = isTapered ? Math.max(16, thickness * 5.2) : Math.max(10, thickness * 3.2)

  const baseX = tipX - unitX * headLength
  const baseY = tipY - unitY * headLength
  const shaftHeadOverlap = 1.8
  const shaftEndX = baseX + unitX * shaftHeadOverlap
  const shaftEndY = baseY + unitY * shaftHeadOverlap
  const shaftEndT = straight
    ? 1
    : findDistanceFromTipT(
        startX,
        startY,
        cp.x,
        cp.y,
        tipX,
        tipY,
        Math.max(0, headLength - shaftHeadOverlap),
      )

  ctx.fillStyle = color
  ctx.strokeStyle = color

  if (isTapered) {
    drawTaperedShaft(
      ctx,
      startX,
      startY,
      cp.x,
      cp.y,
      tipX,
      tipY,
      shaftEndX,
      shaftEndY,
      shaftEndT,
      straight,
      normalX,
      normalY,
      thickness,
      widthExpansion,
    )
  } else if (straight) {
    ctx.lineWidth = thickness
    ctx.lineCap = "round"
    ctx.beginPath()
    ctx.moveTo(startX, startY)
    ctx.lineTo(shaftEndX, shaftEndY)
    ctx.stroke()
  } else {
    const splitCpX = startX + (cp.x - startX) * shaftEndT
    const splitCpY = startY + (cp.y - startY) * shaftEndT
    const splitEnd = evaluateQuadratic(startX, startY, cp.x, cp.y, tipX, tipY, shaftEndT)
    ctx.lineWidth = thickness
    ctx.lineCap = "round"
    ctx.beginPath()
    ctx.moveTo(startX, startY)
    ctx.quadraticCurveTo(splitCpX, splitCpY, splitEnd.x, splitEnd.y)
    ctx.stroke()
  }

  // Filled arrowhead polygon
  const headHalfW = headWidth / 2 + widthExpansion
  const tipExtendX = tipX + unitX * widthExpansion * 1.4
  const tipExtendY = tipY + unitY * widthExpansion * 1.4
  const backX = baseX - unitX * widthExpansion * 0.5
  const backY = baseY - unitY * widthExpansion * 0.5

  ctx.beginPath()
  ctx.moveTo(tipExtendX, tipExtendY)
  ctx.lineTo(backX + normalX * headHalfW, backY + normalY * headHalfW)
  ctx.lineTo(backX - normalX * headHalfW, backY - normalY * headHalfW)
  ctx.closePath()
  ctx.fill()
}

function drawTaperedShaft(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  cpx: number,
  cpy: number,
  tipX: number,
  tipY: number,
  shaftEndX: number,
  shaftEndY: number,
  shaftEndT: number,
  straight: boolean,
  straightNormalX: number,
  straightNormalY: number,
  thickness: number,
  widthExpansion: number,
) {
  const tailHalfW = Math.max(0.4, thickness * 0.15) + widthExpansion
  const headWidth = Math.max(16, thickness * 5.2)
  const nearHeadHalfW =
    Math.max(tailHalfW + 1.4, Math.min(headWidth / 2 - 0.9, thickness * 1.85)) + widthExpansion

  const topPts: { x: number; y: number }[] = []
  const botPts: { x: number; y: number }[] = []

  if (straight) {
    const sdx = shaftEndX - startX
    const sdy = shaftEndY - startY
    const sLen = Math.hypot(sdx, sdy)
    if (sLen < 0.5) return
    const segments = clamp(Math.round(sLen / 12), 8, 24)
    for (let i = 0; i <= segments; i++) {
      const t = i / segments
      const easedT = Math.pow(t, 1.15)
      const hw = tailHalfW + (nearHeadHalfW - tailHalfW) * easedT
      const x = startX + sdx * t
      const y = startY + sdy * t
      topPts.push({ x: x + straightNormalX * hw, y: y + straightNormalY * hw })
      botPts.push({ x: x - straightNormalX * hw, y: y - straightNormalY * hw })
    }
  } else {
    if (shaftEndT < 0.001) return
    const segments = 24
    for (let i = 0; i <= segments; i++) {
      const ratio = i / segments
      const t = shaftEndT * ratio
      const easedT = Math.pow(ratio, 1.15)
      const hw = tailHalfW + (nearHeadHalfW - tailHalfW) * easedT
      const pt = evaluateQuadratic(startX, startY, cpx, cpy, tipX, tipY, t)
      const tan = evaluateQuadraticTangent(startX, startY, cpx, cpy, tipX, tipY, t)
      const tLen = Math.hypot(tan.x, tan.y)
      const nx = tLen > 0.0001 ? -tan.y / tLen : 0
      const ny = tLen > 0.0001 ? tan.x / tLen : 0
      topPts.push({ x: pt.x + nx * hw, y: pt.y + ny * hw })
      botPts.push({ x: pt.x - nx * hw, y: pt.y - ny * hw })
    }
  }

  if (topPts.length < 2) return
  ctx.beginPath()
  ctx.moveTo(topPts[0]!.x, topPts[0]!.y)
  for (let i = 1; i < topPts.length; i++) {
    ctx.lineTo(topPts[i]!.x, topPts[i]!.y)
  }
  for (let i = botPts.length - 1; i >= 0; i--) {
    ctx.lineTo(botPts[i]!.x, botPts[i]!.y)
  }
  ctx.closePath()
  ctx.fill()
}

function findDistanceFromTipT(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  distanceFromTip: number,
): number {
  if (distanceFromTip <= 0) return 1
  const samples = 32
  let prevX = p2x
  let prevY = p2y
  let prevT = 1
  let remaining = distanceFromTip
  for (let i = samples - 1; i >= 0; i--) {
    const t = i / samples
    const pt = evaluateQuadratic(p0x, p0y, p1x, p1y, p2x, p2y, t)
    const segLen = Math.hypot(prevX - pt.x, prevY - pt.y)
    if (segLen >= remaining) {
      const frac = segLen < 0.0001 ? 0 : remaining / segLen
      return prevT - frac * (prevT - t)
    }
    remaining -= segLen
    prevX = pt.x
    prevY = pt.y
    prevT = t
  }
  return 0
}

// ---------------------------------------------------------------------------
// Magnifier layer (crisp nearest-neighbor loupe + tapered connector + shadows)
// ---------------------------------------------------------------------------

function renderMagnifierLayer(
  ctx: CanvasRenderingContext2D,
  layer: MagnifierLayer,
  composedBase: HTMLCanvasElement,
) {
  const { source, loupe, shape, color, thickness, hasShadow } = layer
  if (source.width <= 0 || source.height <= 0 || loupe.width <= 0 || loupe.height <= 0) {
    return
  }
  const isCircle = shape === "Circle"

  const traceShape = (r: { x: number; y: number; width: number; height: number }, rectRadius: number) => {
    ctx.beginPath()
    if (isCircle) {
      ctx.ellipse(
        r.x + r.width / 2,
        r.y + r.height / 2,
        r.width / 2,
        r.height / 2,
        0,
        0,
        Math.PI * 2,
      )
    } else {
      const cr = effectiveCornerRadius(r, rectRadius)
      if (cr > 0) ctx.roundRect(r.x, r.y, r.width, r.height, cr)
      else ctx.rect(r.x, r.y, r.width, r.height)
    }
  }

  // 1. Tapered connector from source boundary to loupe boundary
  const connector = getMagnifierConnectorEndpoints(layer)
  if (connector) {
    ctx.save()
    if (hasShadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.4)"
      ctx.shadowBlur = 4
      ctx.shadowOffsetX = 2
      ctx.shadowOffsetY = 2
    }
    drawTaperedConnector(ctx, connector.sourcePoint, connector.loupePoint, thickness, color)
    ctx.restore()
  }

  // 2. Source region outline
  ctx.save()
  if (hasShadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.4)"
    ctx.shadowBlur = 4
    ctx.shadowOffsetX = 1.5
    ctx.shadowOffsetY = 1.5
  }
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1.5, thickness * 0.75)
  traceShape(source, 4)
  ctx.stroke()
  ctx.restore()

  // 3. Loupe shadow backdrop (before clipping image)
  if (hasShadow) {
    ctx.save()
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)"
    ctx.shadowBlur = Math.max(8, thickness * 2.5)
    ctx.shadowOffsetX = 3
    ctx.shadowOffsetY = 4
    ctx.fillStyle = "rgba(0, 0, 0, 0.85)"
    traceShape(loupe, 10)
    ctx.fill()
    ctx.restore()
  }

  // 4. Clipped nearest-neighbor magnified loupe image
  ctx.save()
  traceShape(loupe, 10)
  ctx.clip()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(
    composedBase,
    source.x,
    source.y,
    source.width,
    source.height,
    loupe.x,
    loupe.y,
    loupe.width,
    loupe.height,
  )
  ctx.restore()

  // 5. Loupe frame border
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(2, thickness)
  traceShape(loupe, 10)
  ctx.stroke()
  ctx.restore()
}

function drawTaperedConnector(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  thickness: number,
  color: string,
) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  if (len < 2) return
  const nx = -dy / len
  const ny = dx / len
  const sourceHalfW = 0.85
  const loupeHalfW = clamp(Math.max(sourceHalfW + 1.25, thickness * 0.55), 2, 6)
  const segments = clamp(Math.round(len / 14), 6, 14)

  const top: { x: number; y: number }[] = []
  const bot: { x: number; y: number }[] = []
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const eased = Math.pow(t, 1.2)
    const hw = sourceHalfW + (loupeHalfW - sourceHalfW) * eased
    const x = from.x + dx * t
    const y = from.y + dy * t
    top.push({ x: x + nx * hw, y: y + ny * hw })
    bot.push({ x: x - nx * hw, y: y - ny * hw })
  }

  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(top[0]!.x, top[0]!.y)
  for (let i = 1; i < top.length; i++) ctx.lineTo(top[i]!.x, top[i]!.y)
  for (let i = bot.length - 1; i >= 0; i--) ctx.lineTo(bot[i]!.x, bot[i]!.y)
  ctx.closePath()
  ctx.fill()
}
