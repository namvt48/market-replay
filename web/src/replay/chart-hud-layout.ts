import type { IChartApi } from 'lightweight-charts'

export const VOLUME_PANE_KEY = 'chart:volume'

export interface ChartHudEvents {
  onPaneTops: (tops: ReadonlyMap<string, number>) => void
  onTrendAnchor: (anchored: boolean) => void
}

/** Measure the real pane rows after Lightweight Charts has laid out its canvases.
 * Observe every pane because resizing a preceding pane also moves the legend. */
export class ChartHudLayout {
  private frame = 0
  private observer: ResizeObserver
  private tops = new Map<string, number>()

  private chart: IChartApi
  private host: HTMLElement
  private indexes: () => Iterable<readonly [string, number]>
  private events: ChartHudEvents

  constructor(chart: IChartApi, host: HTMLElement, indexes: () => Iterable<readonly [string, number]>, events: ChartHudEvents) {
    this.chart = chart
    this.host = host
    this.indexes = indexes
    this.events = events
    this.observer = new ResizeObserver(() => this.measure())
    chart.timeScale().subscribeSizeChange(this.syncScale)
    this.refresh()
  }

  private syncScale = (): void => {
    this.host.parentElement?.style.setProperty('--price-axis-width', this.chart.priceScale('right').width() + 'px')
  }

  refresh(): void {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.observer.disconnect()
      for (const pane of this.chart.panes()) {
        const row = pane.getHTMLElement()
        if (row) this.observer.observe(row)
      }
      this.syncScale()
      this.measure()
    })
  }

  private measure(): void {
    const panes = this.chart.panes()
    const top = this.host.getBoundingClientRect().top
    const next = new Map<string, number>()
    for (const [id, index] of this.indexes()) {
      const row = panes[index]?.getHTMLElement()
      if (row) next.set(id, row.getBoundingClientRect().top - top)
    }
    if (next.size === this.tops.size && [...next].every(([id, offset]) => offset === this.tops.get(id))) return
    this.tops = next
    this.events.onPaneTops(next)
  }

  destroy(): void {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.chart.timeScale().unsubscribeSizeChange(this.syncScale)
    this.host.parentElement?.style.removeProperty('--price-axis-width')
    if (this.tops.size) this.events.onPaneTops(new Map())
  }
}
