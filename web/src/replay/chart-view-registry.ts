import type { SymbolMeta } from '../api/types'
import type { ChartSyncFlags } from '../chart-workspace/types'
import type { Bar1m } from '../fill-engine/types'
import type { ChartAdapter, ChartCrosshairSync, ChartViewportSync, DisplayBar, EconomicEventMarker, IndicatorRenderResult, OrderLine, ReplaySelectionState, TradeConnection, TradeMarker, ViewportDirection } from './chart-adapter'
import { ChartViewController } from './chart-view-controller'

// Stable references (not fresh literals per call) so a pane showing a
// different symbol — which always gets "no trading state" here — can also
// benefit from ChartViewController's own reference-equality memo instead of
// looking "changed" on every single call purely because `[]` is a new array.
const EMPTY_ORDER_LINES: OrderLine[] = []
const EMPTY_TRADE_MARKERS: TradeMarker[] = []
const EMPTY_TRADE_CONNECTIONS: TradeConnection[] = []

export class ChartViewRegistry {
  private views = new Map<string, ChartViewController>()
  private activeId: string | null = null
  private requestedActiveId: string | null = null
  private flushCursor = 0
  private syncTime = true

  register(view: ChartViewController): void {
    this.views.get(view.id)?.destroy()
    this.views.set(view.id, view)
    if (this.requestedActiveId === view.id || this.activeId === null) this.activeId = view.id
  }

  unregister(id: string, expectedAdapter?: ChartAdapter): void {
    const view = this.views.get(id)
    if (!view) return
    if (expectedAdapter && view.adapter !== expectedAdapter) return
    view.destroy()
    this.views.delete(id)
    if (this.activeId === id) this.activeId = this.views.keys().next().value ?? null
    if (this.requestedActiveId === id) this.requestedActiveId = this.activeId
  }

  activate(id: string): boolean {
    this.requestedActiveId = id
    if (!this.views.has(id)) return false
    this.activeId = id
    return true
  }

  active(): ChartViewController | null { return this.activeId ? this.views.get(this.activeId) ?? null : null }
  get(id: string): ChartViewController | null { return this.views.get(id) ?? null }
  all(): ChartViewController[] { return [...this.views.values()] }
  size(): number { return this.views.size }

  async initializeAll(symbol: SymbolMeta): Promise<void> { await Promise.all(this.all().map((view) => view.initialize(symbol))) }
  rebuildAll(raw: Bar1m[], symbol: SymbolMeta, preserveViewport = false): void {
    this.views.forEach((view) => view.rebuild(raw, symbol, preserveViewport))
  }
  rebuildSymbol(raw: Bar1m[], symbol: SymbolMeta, preserveViewport = false): void {
    this.views.forEach((view) => { if (view.symbol()?.symbol === symbol.symbol) view.rebuild(raw, symbol, preserveViewport) })
  }
  mergeViewportPage(id: string, page: DisplayBar[], direction: ViewportDirection): void {
    this.views.get(id)?.mergeViewportPage(page, direction)
  }
  pushRawBars(raw: Bar1m[], symbol: string, viewBudget = this.views.size): void {
    const views = this.all().filter((view) => view.symbol()?.symbol === symbol)
    if (views.length === 0) return
    if (viewBudget >= views.length) {
      views.forEach((view) => view.pushRawBars(raw))
      return
    }
    views.forEach((view) => view.queueRawBars(raw))
    const budget = Math.max(0, viewBudget)
    for (let index = 0; index < budget; index += 1) views[(this.flushCursor + index) % views.length]?.flushRawBars()
    this.flushCursor = (this.flushCursor + budget) % views.length
  }
  flushRawBars(): void { this.views.forEach((view) => view.flushRawBars()) }
  syncTrading(symbol: string, lines: OrderLine[], markers: TradeMarker[], connections: TradeConnection[]): void {
    this.views.forEach((view) => {
      if (view.symbol()?.symbol === symbol) view.syncTrading(lines, markers, connections)
      else view.syncTrading(EMPTY_ORDER_LINES, EMPTY_TRADE_MARKERS, EMPTY_TRADE_CONNECTIONS)
    })
  }
  syncEconomicEventMarkers(markers: EconomicEventMarker[]): void { this.views.forEach((view) => view.syncEconomicEventMarkers(markers)) }
  syncIndicators(id: string, results: IndicatorRenderResult[]): void { this.views.get(id)?.syncIndicators(results) }
  setSyncFlags(flags: ChartSyncFlags): void { this.syncTime = flags.time !== false }
  focusTime(timestamp: number): void {
    if (this.syncTime) this.views.forEach(view => view.focusTime(timestamp))
    else this.active()?.focusTime(timestamp)
  }
  resetView(id: string): void { this.views.get(id)?.resetView() }
  syncCrosshair(sourceId: string, state: ChartCrosshairSync | null): void {
    this.views.forEach((view, id) => { if (id !== sourceId) view.setCrosshairSync(state) })
  }
  syncViewport(sourceId: string, state: ChartViewportSync): void {
    this.views.forEach((view, id) => { if (id !== sourceId) view.setViewportSync(state) })
  }
  setReplaySelection(state: ReplaySelectionState): void { this.views.forEach((view) => view.setReplaySelection(state)) }

  destroy(): void {
    this.views.forEach((view) => view.destroy())
    this.views.clear()
    this.activeId = null
    this.requestedActiveId = null
  }
}
