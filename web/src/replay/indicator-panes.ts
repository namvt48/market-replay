import { LineSeries, type IChartApi, type IPaneApi, type ISeriesApi, type Time, type UTCTimestamp } from 'lightweight-charts'
import type { IndicatorRenderResult } from './chart-adapter'
import { IndicatorDrawingsPrimitive } from './indicator-drawings-primitive'
import { CameraLabels } from './camera-labels'
import { cameraSettings } from './camera-settings'

type PlotSeries = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>

interface DrawHost {
  series: ISeriesApi<'Line'>
  primitive: IndicatorDrawingsPrimitive
  time?: number
}

/** Pane numbers change as other panes disappear. Resolve them from live series handles. */
export class IndicatorPanes {
  private hosts = new Map<string, DrawHost>()
  private scales = new Map<string, { series: PlotSeries; height: number; range: IndicatorRenderResult['paneRange'] }>()
  private requestedHeights = new Set<string>()
  // LWC owns the live separator drag. Remember the uncompressed pixel preference
  // and the factor we wrote: a changed factor means the user chose a new size.
  private preferred = new WeakMap<IPaneApi<Time>, { pixels: number; stretch: number }>()
  private manualHeights = new WeakSet<IPaneApi<Time>>()
  private layoutDirty = false
  private light = false
  private backgroundColor?: string
  private timezone?: string

  private onPaneChange?: () => void

  private readonly latestX: () => number | undefined

  constructor(onPaneChange: () => void, latestX: () => number | undefined) {
    this.onPaneChange = onPaneChange
    this.latestX = latestX
  }

  *indexes(): Iterable<readonly [string, number]> {
    for (const [id, { series }] of this.scales) yield [id, series.getPane().paneIndex()]
  }

  setTimezone(timezone: string): void {
    this.timezone = timezone
    for (const { primitive } of this.hosts.values()) primitive.chartTimezone = timezone
  }

  setTheme(light: boolean, backgroundColor: string): void {
    this.light = light
    this.backgroundColor = backgroundColor
    for (const { primitive } of this.hosts.values()) {
      primitive.light = light
      primitive.backgroundColor = backgroundColor
    }
  }

  setPointer(index: number, point: { x: number; y: number } | undefined): void {
    for (const { series, primitive } of this.hosts.values()) {
      primitive.setPointer(point && series.getPane().paneIndex() === index ? point : undefined)
    }
  }

  invalidateData(): void {
    for (const host of this.hosts.values()) {
      host.primitive.setDraws([])
      if (host.time !== undefined) host.series.setData([])
      host.time = undefined
    }
  }

  prepare(chart: IChartApi, result: IndicatorRenderResult, existing: PlotSeries | undefined, time: number | undefined, changed: boolean): void {
    const id = result.indicatorId
    if (result.onMainPanel !== false) {
      this.removeHost(chart, id)
      return
    }
    let host = this.hosts.get(id)
    // Plot-only panes normally need no drawing host. If all plots disappear
    // (e.g. a seek into warm-up), keep their pane alive until results return.
    if (!host && !result.draws.length && result.plots.length) return
    if (!host) {
      const series = chart.addSeries(LineSeries, {
        color: 'transparent', lineVisible: false, lastValueVisible: false, priceLineVisible: false,
        crosshairMarkerVisible: false, autoscaleInfoProvider: () => null,
      }, existing?.getPane().paneIndex() ?? chart.panes().length)
      host = { series, primitive: new IndicatorDrawingsPrimitive() }
      host.primitive.light = this.light
      host.primitive.latestX = this.latestX
      host.primitive.labelSlots = (width, height) => cameraSettings().labels ? new CameraLabels(width, height, null) : undefined
      host.primitive.backgroundColor = this.backgroundColor
      if (this.timezone) host.primitive.chartTimezone = this.timezone
      series.attachPrimitive(host.primitive)
      this.hosts.set(id, host)
      changed = true
    }
    // LWC needs a firstValue even for coordinate conversion on a fixed price scale.
    // Use a real chart time, never a sentinel timestamp that expands the time axis.
    if (!result.draws.length) time = undefined
    if (host.time !== time) {
      host.series.setData(time === undefined ? [] : [{ time: time as UTCTimestamp, value: 1 }])
      host.time = time
    }
    if (changed) host.primitive.setDraws(result.draws)
  }

  index(id: string): number | undefined { return this.hosts.get(id)?.series.getPane().paneIndex() }

  configure(result: IndicatorRenderResult, plot: PlotSeries | undefined): void {
    const id = result.indicatorId
    const series = this.hosts.get(id)?.series ?? plot
    if (!series || result.onMainPanel !== false) {
      if (this.scales.delete(id)) {
        this.layoutDirty = true
        this.onPaneChange?.()
      }
      return
    }
    const previous = this.scales.get(id)
    if (previous?.series !== series) this.onPaneChange?.()
    const empty = !result.plots.length && !result.draws.length
    const height = result.paneHeight ?? (empty ? previous?.height : undefined) ?? 120
    if (!previous || previous.height !== height) {
      this.requestedHeights.add(id)
      this.layoutDirty = true
    }
    const range = result.paneRange
    if ((range && previous?.series !== series) || previous?.range?.min !== range?.min || previous?.range?.max !== range?.max) {
      const scale = series.priceScale()
      if (range && range.max > range.min) scale.setVisibleRange({ from: range.min, to: range.max })
      else scale.setAutoScale(true)
    }
    this.scales.set(id, { series, height, range })
  }

  /** Allocate auxiliary panes first; only price absorbs added or removed space.
   * This must also run when the last study is removed, or LWC shares its freed
   * height between price and volume in proportion to their stretch factors. */
  layout(chart: IChartApi, totalHeight: number, resized = false): void {
    if ((!this.layoutDirty && !resized) || totalHeight <= 0) return
    const panes = chart.panes()
    if (panes.length < 2 || (!this.layoutDirty && !this.scales.size && !this.preferred.has(panes[1]) && totalHeight >= 350)) return
    const available = totalHeight - chart.timeScale().height() - (panes.length - 1)
    if (available < panes.length * 2) return
    const heights = panes.map(pane => {
      const saved = this.preferred.get(pane)
      if (saved && saved.stretch !== pane.getStretchFactor()) this.manualHeights.add(pane)
      return saved && saved.stretch === pane.getStretchFactor() ? saved.pixels : pane.getHeight()
    })
    for (const [id, {series, height}] of this.scales) {
      const index = series.getPane().paneIndex()
      const pane = panes[index]
      if (this.requestedHeights.has(id)) this.manualHeights.delete(pane)
      if (!this.manualHeights.has(pane)) heights[index] = Math.max(height, Math.min(height * 2.5, available * 0.14))
    }
    let subHeight = 0
    for (let i = 1; i < heights.length; i++) subHeight += Math.max(2, heights[i])
    const hasManualSize = panes.some(pane => this.manualHeights.has(pane))
    // When a ticket or a split leaves little height, keep enough of the
    // price pane for the order lines. Restore preferred heights on expansion.
    const priceSpace = Math.max(available * 0.6, Math.min(available * 0.8, 220))
    const reservedPrice = hasManualSize ? Math.min(80, available / 2) : priceSpace
    const ratio = Math.min(1, (available - reservedPrice) / subHeight)
    for (let i = 1; i < panes.length; i++) {
      const pixels = Math.max(2, heights[i]), stretch = pixels * ratio
      this.preferred.set(panes[i], { pixels, stretch })
      panes[i].setStretchFactor(stretch)
    }
    panes[0].setStretchFactor(available - subHeight * ratio)
    this.requestedHeights.clear()
    this.layoutDirty = false
  }

  private removeHost(chart: IChartApi, id: string): void {
    const host = this.hosts.get(id)
    if (!host) return
    host.series.detachPrimitive(host.primitive)
    chart.removeSeries(host.series)
    this.hosts.delete(id)
  }

  remove(chart: IChartApi, id: string): void {
    this.removeHost(chart, id)
    if (this.scales.delete(id)) {
      this.layoutDirty = true
      this.onPaneChange?.()
    }
    this.requestedHeights.delete(id)
  }

  clear(): void { this.hosts.clear(); this.scales.clear(); this.requestedHeights.clear(); this.layoutDirty = false }
}
