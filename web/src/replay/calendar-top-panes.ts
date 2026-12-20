import type { IndicatorRenderResult } from './chart-adapter'
import type { IndicatorDrawingsPrimitive } from './indicator-drawings-primitive'
import { paintLevelOverlay } from './truevision/levels/paint'

interface CalendarRow {
  result?: IndicatorRenderResult
  element: HTMLDivElement
  canvas: HTMLCanvasElement
}

export function isTopCalendar(result: IndicatorRenderResult): boolean {
  return result.onMainPanel === false && result.draws[0]?.style.tvTopPane === true
}

/** Keep price, trade hit targets and the drawing manager in the same local coordinates.
 * Calendar rows share the real price time scale but have no price scale of their own. */
export class CalendarTopPanes {
  private readonly rows = new Map<string, CalendarRow>()
  private readonly stack: HTMLDivElement
  private readonly observer: ResizeObserver
  private frame = 0
  private height = 0
  private readonly host: HTMLElement
  private readonly price: IndicatorDrawingsPrimitive
  private readonly width: () => number

  constructor(host: HTMLElement, price: IndicatorDrawingsPrimitive, width: () => number) {
    this.host = host
    this.price = price
    this.width = width
    this.stack = host.ownerDocument.createElement('div')
    this.stack.dataset.calendarPanes = 'above'
    this.stack.style.cssText = 'position:absolute;inset:0 0 auto;display:flex;flex-direction:column;max-height:45%;overflow:hidden'
    host.before(this.stack)
    this.observer = new ResizeObserver(() => this.invalidate())
    this.observer.observe(this.stack)
  }

  sync(results: readonly IndicatorRenderResult[]): void {
    for (const [id, row] of this.rows) {
      if (results.some(r => r.indicatorId === id && isTopCalendar(r))) continue
      this.observer.unobserve(row.element)
      row.element.remove()
      this.rows.delete(id)
    }
    let index = 0
    for (const result of results) {
      if (!isTopCalendar(result)) continue
      const id = result.indicatorId
      let row = this.rows.get(id)
      if (!row) {
        const element = this.host.ownerDocument.createElement('div')
        element.style.cssText = `position:relative;box-sizing:content-box;height:${result.paneHeight ?? 64}px;min-height:0;resize:vertical;overflow:hidden;border-bottom:3px solid #2a2e39`
        const canvas = this.host.ownerDocument.createElement('canvas')
        canvas.style.cssText = 'position:absolute;inset:0 auto auto 0;pointer-events:none'
        canvas.setAttribute('aria-label', id)
        element.append(canvas)
        row = { element, canvas, result }
        this.rows.set(id, row)
        this.observer.observe(element)
      }
      row.result = result
      const next = this.stack.children[index++]
      if (next !== row.element) this.stack.insertBefore(row.element, next ?? null)
    }
    this.invalidate()
  }

  invalidateData(): void {
    for (const row of this.rows.values()) {
      row.result = undefined
      row.canvas.width = 0 // clear the bitmap now; keep the resizable row mounted
    }
  }

  invalidate(): void {
    if (this.frame) return
    this.frame = this.host.ownerDocument.defaultView!.requestAnimationFrame(() => {
      this.frame = 0
      this.paint()
    })
  }

  private paint(): void {
    const h = this.stack.offsetHeight
    if (h !== this.height) {
      this.height = h
      this.host.parentElement?.style.setProperty('--calendar-pane-height', `${h}px`)
    }
    const width = this.width()
    const dpr = this.host.ownerDocument.defaultView!.devicePixelRatio || 1
    for (const { element, canvas, result } of this.rows.values()) {
      const height = element.clientHeight
      if (!result || width <= 0 || height <= 0) continue
      const w = Math.round(width * dpr), h = Math.round(height * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h
        canvas.style.width = `${width}px`; canvas.style.height = `${height}px`
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) continue
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const surface = this.price.canvas(ctx, width, height)
      if (!surface) continue
      this.stack.style.backgroundColor = surface.backgroundColor ?? '#131722'
      const { textScale, tvLevels } = result.draws[0].style
      surface.textScale = typeof textScale === 'number' ? textScale : 1
      paintLevelOverlay(surface, tvLevels)
    }
  }

  snapshot(chart: HTMLCanvasElement): HTMLCanvasElement {
    this.paint()
    const ratio = chart.width / this.host.clientWidth
    const header = Math.round(ratio * this.height)
    if (!header) return chart
    const out = this.host.ownerDocument.createElement('canvas')
    out.width = chart.width; out.height = header + chart.height
    const ctx = out.getContext('2d')!
    ctx.fillStyle = this.stack.style.backgroundColor
    ctx.fillRect(0, 0, out.width, header)
    for (const { canvas, element, result } of this.rows.values()) {
      const y = Math.round(element.offsetTop * ratio), h = Math.round(element.clientHeight * ratio)
      if (result && canvas.width) ctx.drawImage(canvas, 0, y, Math.round(canvas.clientWidth * ratio), h)
      ctx.fillStyle = '#2a2e39'; ctx.fillRect(0, y + h, out.width, Math.round(3 * ratio))
    }
    ctx.drawImage(chart, 0, header)
    return out
  }

  destroy(): void {
    this.host.ownerDocument.defaultView?.cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.stack.remove()
    this.host.parentElement?.style.removeProperty('--calendar-pane-height')
  }
}
