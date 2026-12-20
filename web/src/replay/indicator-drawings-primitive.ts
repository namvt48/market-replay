import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts'
import type { IndicatorDrawIntent } from '../api/types'
import type { TVCanvas } from './truevision/canvas'
import type { CameraLabels } from './camera-labels'
import { overlayKeys, overlayPainters } from './truevision/paint-overlay'

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function color(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.length > 0) return value
  if (typeof value !== 'object' || value === null) return fallback
  const item = value as Record<string, unknown>
  const r = Math.round(Math.max(0, Math.min(255, finite(item.r, 128))))
  const g = Math.round(Math.max(0, Math.min(255, finite(item.g, 128))))
  const b = Math.round(Math.max(0, Math.min(255, finite(item.b, 128))))
  const a = Math.max(0, Math.min(1, finite(item.a, 1)))
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

function lineDash(style: Record<string, unknown>, ratio: number): number[] {
  if (style.lineStyle === 'dashed') return [5 * ratio, 4 * ratio]
  if (style.lineStyle === 'dotted') return [2 * ratio, 3 * ratio]
  const legacy = finite(style.linestyle, 0)
  if (legacy === 1) return [5 * ratio, 4 * ratio]
  if (legacy === 2) return [2 * ratio, 3 * ratio]
  return []
}
function drawScreenText(
  context: CanvasRenderingContext2D,
  draw: IndicatorDrawIntent,
  bitmapSize: { width: number; height: number },
  horizontalPixelRatio: number,
  verticalPixelRatio: number,
): void {
  if (!draw.label) return
  const style = draw.style
  const anchor = typeof style.screenAnchor === 'string' ? style.screenAnchor : 'top-left'
  const [vertical, horizontal] = anchor.split('-')
  const x = horizontal === 'right' ? bitmapSize.width - 12 * horizontalPixelRatio
    : horizontal === 'center' ? bitmapSize.width / 2 : 12 * horizontalPixelRatio
  const y = vertical === 'bottom' ? bitmapSize.height - 12 * verticalPixelRatio
    : vertical === 'middle' ? bitmapSize.height / 2 : 12 * verticalPixelRatio
  const anchorX = x + finite(style.screenOffsetX, 0) * horizontalPixelRatio
  const anchorY = y + finite(style.screenOffsetY, 0) * verticalPixelRatio
  const scale = finite(style.textScale, 1)
  const size = Math.max(1, finite(style.fontSize, 12))
  const fontSize = size * scale * verticalPixelRatio
  const lineHeight = Math.max(fontSize, finite(style.lineHeight, size * 1.2) * scale * verticalPixelRatio)
  const paddingX = Math.max(0, finite(style.padding, 4)) * horizontalPixelRatio
  const paddingY = Math.max(0, finite(style.padding, 4)) * verticalPixelRatio
  const lines = draw.label.split('\n')
  context.font = `500 ${fontSize}px "Inter Variable", -apple-system, sans-serif`
  const measuredWidth = Math.max(...lines.map((line) => context.measureText(line).width))
  const width = Math.max(measuredWidth, Math.max(0, finite(style.screenWidth, 0)) * horizontalPixelRatio)
  const height = Math.max(lines.length * lineHeight, Math.max(0, finite(style.screenHeight, 0)) * verticalPixelRatio)
  const textAlign = style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left'
  const left = textAlign === 'right' ? anchorX - width - paddingX
    : textAlign === 'center' ? anchorX - width / 2 - paddingX : anchorX - paddingX
  const top = vertical === 'bottom' ? anchorY - height - paddingY * 2
    : vertical === 'middle' ? anchorY - height / 2 - paddingY : anchorY - paddingY
  if (style.backgroundColor !== undefined) {
    context.fillStyle = color(style.backgroundColor, 'transparent')
    context.fillRect(left, top, width + paddingX * 2, height + paddingY * 2)
  }
  const borderWidth = Math.max(0, finite(style.borderWidth, 0)) * Math.min(horizontalPixelRatio, verticalPixelRatio)
  if (style.borderColor !== undefined && borderWidth > 0) {
    context.strokeStyle = color(style.borderColor, '#898c96')
    context.lineWidth = borderWidth
    context.strokeRect(left, top, width + paddingX * 2, height + paddingY * 2)
  }
  context.fillStyle = color(style.textColor, '#202124')
  context.textAlign = textAlign
  context.textBaseline = 'top'
  lines.forEach((line, index) => context.fillText(line, anchorX, top + paddingY + index * lineHeight))
}

function paintPolygon(canvas: TVCanvas, style: Record<string, unknown>): void {
  if (!Array.isArray(style.points) || style.points.length < 3) return
  const ctx = canvas.ctx
  ctx.beginPath()
  let first = true
  for (const point of style.points) {
    if (!point || !Number.isFinite(point.time) || !Number.isFinite(point.value)) return
    const x = canvas.x(point.time), y = canvas.y(point.value)
    if (x === null || y === null) return
    if (first) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
    first = false
  }
  ctx.closePath()
  if (style.fillColor !== undefined) {
    ctx.fillStyle = color(style.fillColor, 'transparent')
    ctx.fill()
  }
  if (style.color !== undefined && finite(style.lineWidth, 1) > 0) {
    ctx.strokeStyle = color(style.color, 'transparent')
    ctx.lineWidth = finite(style.lineWidth, 1)
    ctx.setLineDash(lineDash(style, 1))
    ctx.stroke()
  }
}


class IndicatorDrawingsPaneView implements IPrimitivePaneView {
  private readonly primitive: IndicatorDrawingsPrimitive
  private readonly screenOnly: boolean
  constructor(primitive: IndicatorDrawingsPrimitive, screenOnly: boolean) {
    this.primitive = primitive
    this.screenOnly = screenOnly
  }
  zOrder(): 'bottom' | 'top' { return this.screenOnly ? 'top' : 'bottom' }
  renderer(): IPrimitivePaneRenderer { return new IndicatorDrawingsRenderer(this.primitive, this.screenOnly) }
}

function paintLevelLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number,
  fontSize: number, hx: number, vy: number, slots?: CameraLabels): void {
  // Chỉ tránh va chạm trong khung; để canvas cắt phần chữ vượt mép.
  if (slots && y >= fontSize + 4 * vy && y < ctx.canvas.height) {
    const width = ctx.measureText(text).width / hx
    const left = x / hx - (ctx.textAlign === 'right' ? width : ctx.textAlign === 'center' ? width / 2 : 0)
    if (left + width <= 0 || left * hx >= ctx.canvas.width) return
    const baseline = slots.place(y / vy, left, left + width, fontSize / vy + 3, 0, 4 * (fontSize / vy + 2))
    if (baseline === null) return
    if (Math.abs(baseline - y / vy) > 0.5) {
      const edge = (ctx.textAlign === 'right' ? left + width : left) * hx
      ctx.lineWidth = hx
      ctx.beginPath()
      ctx.moveTo(edge, y)
      ctx.lineTo(edge + (ctx.textAlign === 'right' ? 3 : -3) * hx, baseline * vy - fontSize / 2)
      ctx.stroke()
    }
    y = baseline * vy
  }
  ctx.fillText(text, x, y - 3 * vy)
}

class IndicatorDrawingsRenderer implements IPrimitivePaneRenderer {
  private readonly primitive: IndicatorDrawingsPrimitive
  private readonly screenOnly: boolean
  constructor(primitive: IndicatorDrawingsPrimitive, screenOnly: boolean) {
    this.primitive = primitive
    this.screenOnly = screenOnly
  }


  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    if (this.primitive.draws.length === 0) return
    target.useBitmapCoordinateSpace((scope) => {
      const { context, horizontalPixelRatio: hx, verticalPixelRatio: vy, bitmapSize } = scope
      let canvas: TVCanvas | undefined
      const slots = this.primitive.paintSlots(this.screenOnly, bitmapSize.width / hx, bitmapSize.height / vy)
      context.save()
      for (const draw of this.primitive.visibleDraws()) {
        const isScreenText = draw.kind === 'screenText'
        if ((isScreenText && draw.style.tvLayer !== 'below') !== this.screenOnly) continue
        const painter = isScreenText ? overlayKeys.find((key) => draw.style[key] !== undefined) : undefined
        if (painter || draw.kind === 'polygon') {
          canvas ??= this.primitive.canvas(context, bitmapSize.width / hx, bitmapSize.height / vy)
          if (!canvas) continue
          canvas.labelSlots = slots
          canvas.textScale = finite(draw.style.textScale, 1)
          context.save()
          try {
            context.scale(hx, vy)
            if (painter) overlayPainters[painter](canvas, draw.style[painter])
            else paintPolygon(canvas, draw.style)
          } finally {
            context.restore()
          }
          continue
        }
        if (isScreenText) {
          drawScreenText(context, draw, bitmapSize, hx, vy)
          continue
        }
        const x0 = this.primitive.timeCoordinate(draw.t0, draw.xOffset0 ?? 0)
        if (x0 === null) continue
        const style = draw.style
        const fontRatio = finite(style.textScale, 1) * vy
        const stroke = color(style.linecolor ?? style.color, '#898c96')
        const width = Math.max(0, finite(style.lineWidth ?? style.linewidth, 1)) * Math.min(hx, vy)

        if (draw.kind === 'vline') {
          const x = Math.round(x0 * hx) + 0.5
          if (x < 0 || x > bitmapSize.width) continue
          context.strokeStyle = stroke
          context.lineWidth = width
          context.setLineDash(lineDash(style, vy))
          context.beginPath()
          context.moveTo(x, 0)
          context.lineTo(x, bitmapSize.height)
          context.stroke()
          continue
        }
        if (draw.kind === 'rectangle' && style.display === 'background') {
          const extended = style.extendRight === true
          const rawX1 = extended
            ? bitmapSize.width / hx
            : this.primitive.timeCoordinate(draw.t1 ?? draw.t0, draw.xOffset1 ?? 0)
          if (rawX1 === null) continue
          const left = Math.min(x0, rawX1) * hx
          const rectWidth = Math.max(Math.abs(rawX1 - x0) * hx, hx)
          context.fillStyle = color(style.fillColor ?? style.backgroundColor, 'rgba(137, 140, 150, 0.14)')
          context.fillRect(left, 0, rectWidth, bitmapSize.height)
          if (draw.label) {
            context.font = `500 ${Math.max(1, finite(style.fontSize, 11)) * fontRatio}px "Inter Variable", -apple-system, sans-serif`
            context.textAlign = 'center'
            context.textBaseline = 'top'
            context.fillStyle = color(style.textColor ?? style.color, stroke)
            const end = extended ? this.primitive.latestX?.() ?? rawX1 : rawX1
            context.fillText(draw.label, (x0 + end) * hx / 2, 4 * vy)
          }
          continue
        }

        const y0 = this.primitive.priceCoordinate(draw.y0)
        if (y0 === null) continue

        if (draw.kind === 'marker') {
          const x = x0 * hx
          const y = y0 * vy
          const position = style.position
          const marker = draw.label || (typeof style.char === 'string' ? style.char : '•')
          const pointsDown = position === 'below' || (position !== 'above' && marker.includes('⮟'))
          const markerY = position === 'center' ? y : pointsDown ? y + 4 * vy : y - 4 * vy
          context.setLineDash([])
          context.font = `600 ${Math.max(1, finite(style.fontSize, 13)) * fontRatio}px "Inter Variable", -apple-system, sans-serif`
          context.textAlign = style.textAlign === 'left' || style.textAlign === 'right' ? style.textAlign : 'center'
          context.textBaseline = pointsDown ? 'top' : 'bottom'
          context.fillStyle = color(style.textColor ?? style.color, stroke)
          context.fillText(marker, x, markerY)
          continue
        }

        if (draw.kind === 'rectangle') {
          const y1 = this.primitive.priceCoordinate(draw.y1 ?? draw.y0)
          if (y1 === null) continue
          const extended = style.extendRight === true
          const rawX1 = extended ? bitmapSize.width / hx : this.primitive.timeCoordinate(draw.t1 ?? draw.t0, draw.xOffset1 ?? 0)
          if (rawX1 === null) continue
          const left = Math.min(x0, rawX1) * hx
          const top = Math.min(y0, y1) * vy
          const rectWidth = Math.max(Math.abs(rawX1 - x0) * hx, hx)
          const rectHeight = Math.max(Math.abs(y1 - y0) * vy, vy)
          const background = color(style.fillColor ?? style.backgroundColor, 'rgba(137, 140, 150, 0.14)')
          context.fillStyle = background
          context.fillRect(left, top, rectWidth, rectHeight)
          if (width > 0) {
            context.strokeStyle = color(style.borderColor ?? style.linecolor ?? style.color, stroke)
            context.lineWidth = Math.max(0, finite(style.borderWidth, width / Math.min(hx, vy))) * Math.min(hx, vy)
            context.strokeRect(left, top, rectWidth, rectHeight)
          }
          continue
        }

        if (draw.kind === 'line') {
          const x1 = this.primitive.timeCoordinate(draw.t1 ?? draw.t0, draw.xOffset1 ?? 0)
          const y1 = this.primitive.priceCoordinate(draw.y1 ?? draw.y0)
          if (x1 === null || y1 === null) continue
          context.strokeStyle = stroke
          context.lineWidth = width
          context.setLineDash(lineDash(style, hx))
          context.beginPath()
          context.moveTo(x0 * hx, y0 * vy)
          context.lineTo(x1 * hx, y1 * vy)
          context.stroke()
          const label = draw.label ?? (typeof style.text === 'string' ? style.text : undefined)
          if (label && style.showLabel !== false) {
            context.setLineDash([])
            context.font = `500 ${Math.max(1, finite(style.fontSize, 11)) * fontRatio}px "Inter Variable", -apple-system, sans-serif`
            context.textAlign = style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left'
            context.textBaseline = 'bottom'
            context.fillStyle = color(style.textColor ?? style.textcolor ?? style.linecolor, stroke)
            paintLevelLabel(context, label, (x1 + 3) * hx, y1 * vy, Math.max(1, finite(style.fontSize, 11)) * fontRatio, hx, vy, slots)
          }
          continue
        }

        const x = Math.max(0, x0 * hx)
        const y = Math.round(y0 * vy) + 0.5
        context.strokeStyle = stroke
        context.lineWidth = width
        context.setLineDash(lineDash(style, hx))
        context.beginPath()
        context.moveTo(x, y)
        context.lineTo(bitmapSize.width, y)
        context.stroke()
        if (draw.label && style.showLabel !== false) {
          const fontSize = Math.max(1, finite(style.fontSize, 11)) * fontRatio
          const labelAtRight = style.labelPosition === 'right'
          context.setLineDash([])
          context.font = `500 ${fontSize}px "Inter Variable", -apple-system, sans-serif`
          context.textAlign = labelAtRight
            ? 'right'
            : style.textAlign === 'left' || style.textAlign === 'center' || style.textAlign === 'right'
              ? style.textAlign
              : 'left'
          context.textBaseline = 'bottom'
          context.fillStyle = color(style.textColor ?? style.textcolor ?? style.linecolor, stroke)
          const labelX = labelAtRight ? ((this.primitive.latestX?.() ?? bitmapSize.width / hx) - 5) * hx : (x0 + 3) * hx
          paintLevelLabel(context, draw.label, labelX, y, fontSize, hx, vy, slots)
        }
      }
      if (slots && (this.screenOnly || !this.primitive.hasForeground)) {
        context.scale(hx, vy)
        slots.drawLevels(context)
      }
      context.restore()
    })
  }
}

interface VisibleDrawCache {
  source: readonly IndicatorDrawIntent[]
  from: number
  to: number
  visible: readonly IndicatorDrawIntent[]
}

export class IndicatorDrawingsPrimitive implements ISeriesPrimitive<Time> {
  light = false
  backgroundColor?: string
  chartTimezone = 'America/New_York'
  viewportNote?: TVCanvas['viewportNote']
  latestX?: () => number | undefined
  labelSlots?: (width: number, height: number) => CameraLabels | undefined
  private pointer: TVCanvas['pointer']
  private hasHover = false
  hasForeground = false
  private pendingSlots?: CameraLabels

  // LWC vẽ lớp dưới nến trước, lớp trên sau. Xếp nhãn chung một lần cho cả hai.
  paintSlots(foreground: boolean, width: number, height: number): CameraLabels | undefined {
    const slots = (foreground && this.pendingSlots) || this.labelSlots?.(width, height)
    this.pendingSlots = !foreground && this.hasForeground ? slots : undefined
    return slots
  }
  private declaredGutters = { left: 0, right: 0 }

  setPointer(point: TVCanvas['pointer']): void {
    if (!this.hasHover || (this.pointer?.x === point?.x && this.pointer?.y === point?.y)) return
    this.pointer = point
    this.attachedParams?.requestUpdate()
  }
  draws: readonly IndicatorDrawIntent[] = []
  private visibleDrawCache: VisibleDrawCache | null = null

  visibleDraws(): readonly IndicatorDrawIntent[] {
    const range = this.attachedParams?.chart.timeScale().getVisibleRange()
    if (!range || typeof range.from !== 'number' || typeof range.to !== 'number') return this.draws
    const from = range.from
    const to = range.to
    const cached = this.visibleDrawCache
    if (cached?.source === this.draws && cached.from === from && cached.to === to) return cached.visible
    const visible = this.draws.filter((draw) => {
      if (draw.kind === 'screenText' || (draw.kind === 'polygon' && draw.t1 === undefined)) return true
      if (draw.kind === 'vline' || draw.kind === 'marker') return draw.t0 >= from && draw.t0 <= to
      if (draw.kind === 'ray') return draw.t0 <= to
      const extended = draw.style.extendRight === true
      const end = extended ? to : draw.t1 ?? draw.t0
      return Math.max(draw.t0, end) >= from && Math.min(draw.t0, end) <= to
    })
    this.visibleDrawCache = { source: this.draws, from, to, visible }
    return visible
  }
  private attachedParams: SeriesAttachedParameter<Time> | null = null
  private readonly chartPaneView = new IndicatorDrawingsPaneView(this, false)
  private readonly screenPaneView = new IndicatorDrawingsPaneView(this, true)
  private readonly chartPaneViews: readonly IPrimitivePaneView[] = [this.chartPaneView]
  private readonly chartAndScreenPaneViews: readonly IPrimitivePaneView[] = [this.chartPaneView, this.screenPaneView]

  attached(params: SeriesAttachedParameter<Time>): void { this.attachedParams = params }
  detached(): void { this.attachedParams = null }
  paneViews(): readonly IPrimitivePaneView[] {
    return this.hasForeground
      ? this.chartAndScreenPaneViews
      : this.chartPaneViews
  }

  setDraws(draws: readonly IndicatorDrawIntent[]): void {
    this.draws = draws.filter((draw) => draw.kind === 'screenText' || draw.kind === 'polygon' ||
      (Number.isFinite(draw.t0) && (draw.kind === 'vline' || Number.isFinite(draw.y0))))
    this.hasForeground = false
    this.pendingSlots = undefined
    this.hasHover = false
    const widths = { left: 0, right: 0 }
    for (const draw of this.draws) {
      this.hasForeground ||= draw.kind === 'screenText' && draw.style.tvLayer !== 'below'
      this.hasHover ||= draw.style.tvHover === true
      const strip = draw.style.tvGutter
      if (strip && typeof strip === 'object' && 'side' in strip && 'width' in strip &&
        (strip.side === 'left' || strip.side === 'right') && typeof strip.width === 'number' && Number.isFinite(strip.width)) {
        widths[strip.side] += Math.max(0, strip.width)
      }
    }
    this.declaredGutters = widths
    if (!this.hasHover) this.pointer = undefined
    this.visibleDrawCache = null
    this.attachedParams?.requestUpdate()
  }

  canvas(ctx: CanvasRenderingContext2D, width: number, height: number): TVCanvas | undefined {
    const attached = this.attachedParams
    if (!attached) return undefined
    const scale = attached.chart.timeScale()
    const range = scale.getVisibleRange()
    const gutters = { left: 0, right: 0 }
    const totals = this.declaredGutters
    const { barSpacing, rightOffset } = scale.options()
    return {
      ctx, width, height, barSpacing, rightOffset, light: this.light, pointer: this.pointer,
      backgroundColor: this.backgroundColor,
      chartTimezone: this.chartTimezone,
      viewportNote: this.viewportNote,
      latestX: this.latestX?.(),
      visibleFrom: typeof range?.from === 'number' ? range.from : -Infinity,
      visibleTo: typeof range?.to === 'number' ? range.to : Infinity,
      x: (time) => scale.timeToCoordinate(time as UTCTimestamp),
      y: (value) => attached.series.priceToCoordinate(value),
      priceAtY: (y) => attached.series.coordinateToPrice(y),
      reserveGutter(side, size) {
        if (size === 0) return Math.max(totals[side], gutters[side])
        const previous = gutters[side]
        gutters[side] += Math.max(0, size)
        return previous
      },
    }
  }

  // Historical session rays may start before the chart's loaded bars; snap
  // those anchors to the nearest available logical bar instead of hiding them.

  timeCoordinate(timestamp: number, offset = 0): number | null {
    const timeScale = this.attachedParams?.chart.timeScale()
    if (!timeScale) return null
    if (offset !== 0) {
      const index = timeScale.timeToIndex(timestamp as UTCTimestamp, true)
      return index === null ? null : timeScale.logicalToCoordinate((Number(index) + offset) as Logical)
    }
    const exact = timeScale.timeToCoordinate(timestamp as UTCTimestamp)
    if (exact !== null) return exact
    const nearest = timeScale.timeToIndex(timestamp as UTCTimestamp, true)
    return nearest === null ? null : timeScale.logicalToCoordinate(Number(nearest) as Logical)
  }

  priceCoordinate(price: number): number | null {
    return this.attachedParams?.series.priceToCoordinate(price) ?? null
  }
}
