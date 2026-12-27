import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BarFrame } from '../api/binary-frame'
import type { ClosedTrade, IndicatorDescriptor, IndicatorRunResult, ReplaySession, SymbolMeta } from '../api/types'
import type { ChartAdapter, ChartCrosshairSync, ChartViewportSync, OrderLine, OrderLineAction, ReplaySelectionState, TradeMarker, ViewportDemand } from './chart-adapter'
import { aggregateRange } from './aggregate'
import { DEFAULT_CHART_PANE_SETTINGS } from './chart-settings-store'
import { HoverBarStore } from './hover-bar-store'
import { ReplayEngine } from './replay-engine'
import { changeStudyTemplate, DEFAULT_STUDY_TEMPLATE } from './indicator-templates'
import { EVAL_PRESETS, shortEvalAccountHash } from '../eval/rules'
import { getEvalState, loadEvalAccounts, useEvalStore } from '../store/eval-store'
import type { ViewportDataClient } from './viewport-data'
import { createLayoutPreset } from '../chart-workspace/layout-presets'
import {
  loadSessionWorkspaceSnapshot,
  registerChartWorkspaceSnapshotBridge,
} from './session-workspace-snapshot'
import type { SerializedDrawing } from 'lightweight-charts-drawing'
import type { UTCTimestamp } from 'lightweight-charts'

const engineMocks = vi.hoisted(() => ({
  stepCalls: vi.fn(),
  fetchSymbols: vi.fn(),
  fetchBarsAt: vi.fn(),
  fetchCalendar: vi.fn(),
  fetchTrades: vi.fn().mockResolvedValue([]),
  putTrades: vi.fn().mockResolvedValue([]),
  fetchDrawings: vi.fn().mockResolvedValue([]),
  createSession: vi.fn().mockResolvedValue('session-1'),
  patchSession: vi.fn().mockResolvedValue(undefined),
  runIndicator: vi.fn().mockResolvedValue({ draws: [], plots: [] }),
  fetchWorkspaceSnapshot: vi.fn().mockResolvedValue(null),
  putWorkspaceSnapshot: vi.fn().mockResolvedValue({ revision: 1, capturedAt: 0, conflict: false }),
}))
const apiData = vi.hoisted(() => ({
  symbol: { symbol: 'NQ', name: 'Nasdaq', kind: 'future', tickSize: 0.25, pointValue: 20, currency: 'USD', priceDecimals: 2, sessionTz: 'America/New_York', rollRule: '', commissionPerSide: 0, defaultSlippageTicks: 0, ranges: { '1m': { from: 0, to: 300 } } } as SymbolMeta,
  frame: { count: 5, tickNum: 1, tickDen: 4, ts: new Uint32Array([0, 60, 120, 180, 240]), open: new Int32Array([400, 401, 402, 403, 404]), high: new Int32Array([404, 405, 406, 407, 408]), low: new Int32Array([396, 397, 398, 399, 400]), close: new Int32Array([402, 403, 404, 405, 406]), volume: new Uint32Array([10, 10, 10, 10, 10]) } as BarFrame,
}))
const displayBars = Array.from({ length: 5 }, (_, index) => ({
  time: index * 60,
  open: (400 + index) * 0.25,
  high: (404 + index) * 0.25,
  low: (396 + index) * 0.25,
  close: (402 + index) * 0.25,
  volume: 10,
}))

vi.mock('../api/client', () => ({
  fetchSymbols: engineMocks.fetchSymbols, fetchBarsAt: engineMocks.fetchBarsAt,
  fetchCalendar: engineMocks.fetchCalendar,
  fetchSessions: vi.fn().mockResolvedValue([]), fetchTrades: engineMocks.fetchTrades,
  createSession: engineMocks.createSession, fetchDrawings: engineMocks.fetchDrawings,
  patchSession: engineMocks.patchSession, upsertDrawings: vi.fn().mockResolvedValue(undefined), putTrades: engineMocks.putTrades,
  runIndicator: engineMocks.runIndicator,
  fetchWorkspaceSnapshot: engineMocks.fetchWorkspaceSnapshot,
  putWorkspaceSnapshot: engineMocks.putWorkspaceSnapshot,
}))

vi.mock('../fill-engine/engine', async (importOriginal) => {
  const original = await importOriginal<typeof import('../fill-engine/engine')>()
  return {
    ...original,
    stepFillEngine: (state: Parameters<typeof original.stepFillEngine>[0], bar: Parameters<typeof original.stepFillEngine>[1]): ReturnType<typeof original.stepFillEngine> => {
      engineMocks.stepCalls()
      return original.stepFillEngine(state, bar)
    },
  }
})

function adapter(drawings: object[] = []) {
  const init = vi.fn().mockResolvedValue(undefined)
  const setSymbol = vi.fn()
  const pushBars = vi.fn()
  const setHistory = vi.fn()
  const loadDrawings = vi.fn()
  const setTradeMarkers = vi.fn()
  const setEconomicEventMarkers = vi.fn()
  const setIndicators = vi.fn()
  const setTradeConnections = vi.fn()
  const setOrderLines = vi.fn()
  const setDrawingTool = vi.fn()
  const setCursorMode = vi.fn()
  const focusTime = vi.fn()
  const visibleRange = vi.fn().mockReturnValue({ from: 0, to: 0 })
  const setViewportSync = vi.fn()
  const resetView = vi.fn()
  let drawingChanged = (_drawingId?: string): void => undefined
  let viewportDemand = (_demand: ViewportDemand): void => undefined
  let crosshairSync = (_state: ChartCrosshairSync | null): void => undefined
  let viewportSync = (_state: ChartViewportSync): void => undefined
  let replayBarSelect = (_timestamp: number): void => undefined
  let chartOrder = (_side: 'buy' | 'sell', _type: 'limit' | 'stop', _price: number): void => undefined
  let orderAction = (_action: OrderLineAction): void => undefined
  let orderMove = (_id: string, _price: number): void => undefined
  let orderDragStart = (_id: string): void => undefined
  const setReplaySelection = vi.fn()
  const value = {
    init, setSymbol, setHistory, pushBar: vi.fn(), pushBars, truncateTo: vi.fn(), setSpacerTimes: vi.fn(), syncContainerSize: vi.fn(),
    applyAppearance: vi.fn(), setDisplayTimezone: vi.fn(), onHoveredBar: vi.fn(), onViewportDemand: vi.fn((handler: typeof viewportDemand) => { viewportDemand = handler }),
    onCrosshairSync: vi.fn((handler: typeof crosshairSync) => { crosshairSync = handler }), setCrosshairSync: vi.fn(),
    onViewportSync: vi.fn((handler: typeof viewportSync) => { viewportSync = handler }), setViewportSync,
    setReplaySelection, onReplayBarSelect: vi.fn((handler: typeof replayBarSelect) => { replayBarSelect = handler }), setTradeMarkers, setEconomicEventMarkers, setIndicators, setTradeConnections, setOrderLines,
    onOrderLineMove: vi.fn((handler: typeof orderMove) => { orderMove = handler }),
    onOrderLineDragStart: vi.fn((handler: typeof orderDragStart) => { orderDragStart = handler }),
    onOrderLineAction: vi.fn((handler: typeof orderAction) => { orderAction = handler }),
    onChartOrder: vi.fn((handler: typeof chartOrder) => { chartOrder = handler }), drawingTools: vi.fn().mockReturnValue([]), setCursorMode, setDrawingTool, deselectDrawing: vi.fn(),
    deleteSelectedDrawing: vi.fn(), lockSelectedDrawing: vi.fn(), deleteAllDrawings: vi.fn(), updateSelectedDrawing: vi.fn(), setNextDrawingAppearance: vi.fn(),
    copySelectedDrawing: vi.fn().mockReturnValue(null), pasteDrawing: vi.fn(), undoDrawing: vi.fn().mockReturnValue(false), redoDrawing: vi.fn().mockReturnValue(false),
    nudgeSelectedDrawing: vi.fn().mockReturnValue(false), toggleDrawingsVisibility: vi.fn(), setDrawingsHidden: vi.fn(), setAllDrawingsLocked: vi.fn(), setKeepDrawing: vi.fn(), drawingCount: vi.fn().mockReturnValue(drawings.length),
    getDrawings: vi.fn().mockReturnValue(drawings), loadDrawings, onDrawingsChanged: vi.fn((handler: (drawingId?: string) => void) => { drawingChanged = handler }), onDrawingSelection: vi.fn(),
    onDrawingEditRequest: vi.fn(), onDrawingToolChanged: vi.fn(), beginAreaZoom: vi.fn(), resetAreaZoom: vi.fn(), areaZoomState: vi.fn().mockReturnValue({ selecting: false, zoomed: false }), onAreaZoomChanged: vi.fn(), visibleRange, destroy: vi.fn(),
    focusTime, panView: vi.fn(), zoomView: vi.fn(), toggleInvertScale: vi.fn(), togglePriceScaleMode: vi.fn(), takeSnapshot: vi.fn(), resetView,
  }
  return {
    value: value as ChartAdapter, init, setSymbol, setHistory, pushBars, loadDrawings, setTradeMarkers, setTradeConnections, setIndicators, setOrderLines, setCursorMode, setDrawingTool, setReplaySelection, focusTime, visibleRange, setViewportSync, resetView,
    fireDrawingChanged: (drawingId?: string) => drawingChanged(drawingId),
    fireViewportDemand: (demand: ViewportDemand) => viewportDemand(demand),
    fireCrosshairSync: (state: ChartCrosshairSync | null) => crosshairSync(state),
    fireViewportSync: (state: ChartViewportSync) => viewportSync(state),
    fireReplayBarSelect: (timestamp: number) => replayBarSelect(timestamp),
    fireChartOrder: (side: 'buy' | 'sell', type: 'limit' | 'stop', price: number) => chartOrder(side, type, price),
    fireOrderAction: (action: OrderLineAction) => orderAction(action),
    fireOrderMove: (id: string, price: number) => orderMove(id, price),
    fireOrderDragStart: (id: string) => orderDragStart(id),
  }
}

beforeEach(() => {
  localStorage.clear()
  getEvalState().abandon()
  engineMocks.fetchSymbols.mockReset()
  engineMocks.fetchSymbols.mockResolvedValue([apiData.symbol])
  engineMocks.fetchDrawings.mockReset()
  engineMocks.fetchDrawings.mockResolvedValue([])
  engineMocks.createSession.mockClear()
  engineMocks.patchSession.mockClear()
  engineMocks.putTrades.mockClear()
  engineMocks.fetchTrades.mockReset()
  engineMocks.fetchTrades.mockResolvedValue([])
  engineMocks.fetchBarsAt.mockReset()
  engineMocks.fetchBarsAt.mockResolvedValue(apiData.frame)
  engineMocks.fetchCalendar.mockReset()
  engineMocks.fetchCalendar.mockResolvedValue([{ date: '1970-01-01', firstTs: 0, lastTs: 240, bars: 5 }])
  engineMocks.runIndicator.mockReset()
  engineMocks.runIndicator.mockResolvedValue({ draws: [], plots: [] })
  engineMocks.fetchWorkspaceSnapshot.mockReset()
  engineMocks.fetchWorkspaceSnapshot.mockResolvedValue(null)
  engineMocks.putWorkspaceSnapshot.mockClear()
})

describe('ReplayEngine multi-view invariant', () => {
  it('keeps the selected cursor mode synchronized across existing and newly registered panes', async () => {
    const engine = new ReplayEngine()
    const first = adapter()
    const second = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), second.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    first.setCursorMode.mockClear()
    second.setCursorMode.mockClear()

    engine.setCursorMode('demonstration')

    expect(first.setCursorMode).toHaveBeenLastCalledWith('demonstration')
    expect(second.setCursorMode).toHaveBeenLastCalledWith('demonstration')
    expect(engine.getSnapshot().cursorMode).toBe('demonstration')

    const added = adapter()
    await engine.registerChartView('pane-c', document.createElement('div'), added.value, '15m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    expect(added.setCursorMode).toHaveBeenLastCalledWith('demonstration')
    engine.destroy()
  })

  it('does not activate a stale descriptor for a retired script', () => {
    const engine = new ReplayEngine()
    engine.addIndicator({ id: 'ema', name: 'EMA', version: 1, inputs: [], meta: { onMainPanel: true } })
    expect(engine.getSnapshot().indicators).toEqual([])
    engine.destroy()
  })

  it('updates a background-only study at each paused cursor, including rewind', async () => {
    const engine = new ReplayEngine()
    const second = adapter()
    await engine.registerChartView('clock', document.createElement('div'), adapter().value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('study', document.createElement('div'), second.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.seek(120)
    engineMocks.runIndicator.mockImplementation(async (_s, _tf, _id, at) => ({ draws: [], plots: [], legend: String(at) }))
    engine.addIndicator({ id: 'background', name: 'Background', version: 1, inputs: [], meta: { onMainPanel: true } }, 'study')
    const legend = () => second.setIndicators.mock.lastCall?.[0]?.[0]?.legend
    await vi.waitFor(() => expect(legend()).toBe('120'))
    expect(engine.getSnapshot().indicators).toEqual([])
    engine.stepForward()
    await vi.waitFor(() => expect(legend()).toBe('180'))
    engine.stepBack()
    await vi.waitFor(() => expect(legend()).toBe('120'))
    await engine.seek(60)
    await vi.waitFor(() => expect(legend()).toBe('60'))
    engine.destroy()
  })

  it('shares warmup pages and aborts obsolete cursor history even when a seek reuses raw bars', async () => {
    const symbol = { ...apiData.symbol, ranges: { '1m': { from: 0, to: 2_000_000_000 } } }
    engineMocks.fetchSymbols.mockResolvedValue([symbol])
    engineMocks.fetchBarsAt.mockResolvedValue({ ...apiData.frame, ts: new Uint32Array([600, 660, 720, 780, 840]) })
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: [], hasMore: false })
    const engine = new ReplayEngine({ load })
    const panes = [adapter(), adapter()]
    for (const [id, pane] of panes.entries()) {
      await engine.registerChartView(String(id), document.createElement('div'), pane.value, '1h', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    }
    load.mockClear()
    const stale: AbortSignal[] = []
    const prefix = { ...displayBars[0], time: 0, volume: 1000 }
    load.mockImplementation(async ({ maxTs }, signal) => {
      if (maxTs === 660) {
        stale.push(signal)
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      }
      return { bars: [{ ...prefix, volume: maxTs }], hasMore: false }
    })
    const old = engine.seek(660)
    await vi.waitFor(() => expect(stale.length).toBeGreaterThan(0))
    await engine.seek(780)
    expect(stale.every(s => s.aborted)).toBe(true)
    await old
    await vi.waitFor(() => expect(panes.map(p => p.setHistory.mock.lastCall?.[0]?.at(-1)?.volume)).toEqual([780, 780]))
    expect(load.mock.calls.map(([q]) => q.maxTs)).toEqual([660, 780])
    engine.destroy()
  })

  it('isolates added and removed indicators per chart view', async () => {
    const engine = new ReplayEngine()
    const first = adapter()
    const second = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), second.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.seek(120)
    engineMocks.runIndicator.mockClear()
    first.setIndicators.mockClear()
    second.setIndicators.mockClear()

    engine.addIndicator({
      id: 'line-study', name: 'Line Study', version: 1, meta: { onMainPanel: true },
      inputs: [{ kind: 'bool', key: 'show_lines', label: 'Show lines', default: true }],
    })

    await vi.waitFor(() => expect(first.setIndicators).toHaveBeenLastCalledWith([expect.objectContaining({ indicatorId: 'line-study' })]))
    expect(engineMocks.runIndicator).toHaveBeenCalledTimes(1)
    expect(engineMocks.runIndicator).toHaveBeenCalledWith('NQ', '1m', 'line-study', 120, { show_lines: true }, expect.any(AbortSignal), 'eth', false)
    expect(second.setIndicators).not.toHaveBeenCalledWith([expect.objectContaining({ indicatorId: 'line-study' })])
    expect(engine.getSnapshot().indicatorsByView['pane-a']).toHaveLength(1)
    expect(engine.getSnapshot().indicatorsByView['pane-b']).toBeUndefined()

    engine.activateChartView('pane-b')
    expect(engine.getSnapshot().indicators).toEqual([])
    engine.addIndicator({
      id: 'other-study', name: 'Other Study', version: 1, meta: { onMainPanel: true },
      inputs: [],
    })
    await vi.waitFor(() => expect(second.setIndicators).toHaveBeenLastCalledWith([expect.objectContaining({ indicatorId: 'other-study' })]))
    expect(engine.getSnapshot().indicatorsByView['pane-a']).toHaveLength(1)
    expect(engine.getSnapshot().indicatorsByView['pane-b']).toHaveLength(1)

    engine.removeIndicator('other-study', 'pane-b')
    expect(engine.getSnapshot().indicatorsByView['pane-b']).toBeUndefined()
    expect(engine.getSnapshot().indicatorsByView['pane-a']).toHaveLength(1)
    engine.destroy()
  })

  it('keeps valid chart results when a sibling cannot load its historical feed', async () => {
    const engine = new ReplayEngine()
    const pane = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), pane.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.seek(120)
    const plot = { name: 'EMA', time: 120, value: 100.25 }
    engineMocks.runIndicator.mockImplementation(async (_symbol, _tf, id) => {
      if (id === 'TV_SMT') throw new Error('Missing peer history')
      return { plots: [plot], draws: [] }
    })
    for (const id of ['EMA', 'TV_SMT']) engine.addIndicator({ id, name: id, version: 1, inputs: [], meta: { onMainPanel: true } })
    await vi.waitFor(() => expect(pane.setIndicators).toHaveBeenLastCalledWith([
      expect.objectContaining({ plots: [plot] }), expect.objectContaining({ legend: 'Missing peer history', plots: [] }),
    ]))
    expect(engine.getSnapshot().indicatorError).toContain('TV_SMT: Missing peer history')
    engine.destroy()
  })
  it('restores edited indicator inputs after hiding, removal, and engine recreation', () => {
    const storageKey = 'market-replay:indicator-settings:v1'
    const previousSettings = window.localStorage.getItem(storageKey)
    window.localStorage.removeItem(storageKey)
    const descriptor: IndicatorDescriptor = {
      id: 'line-study', name: 'Line Study', version: 1, meta: { onMainPanel: true },
      inputs: [{ kind: 'bool', key: 'show_lines', label: 'Show lines', default: true }],
    }

    try {
      const firstEngine = new ReplayEngine()
      firstEngine.addIndicator(descriptor)
      const indicator = firstEngine.getSnapshot().indicators[0]
      expect(indicator?.inputs).toEqual({ show_lines: true })
      if (!indicator) throw new Error('expected indicator to be added')

      firstEngine.updateIndicatorInputs(indicator.id, { show_lines: false })
      firstEngine.setIndicatorVisibility(indicator.id, false)
      firstEngine.setIndicatorVisibility(indicator.id, true)
      expect(firstEngine.getSnapshot().indicators[0]?.inputs).toEqual({ show_lines: false })
      firstEngine.removeIndicator(indicator.id)
      firstEngine.destroy()

      const secondEngine = new ReplayEngine()
      secondEngine.addIndicator(descriptor)
      expect(secondEngine.getSnapshot().indicators[0]?.inputs).toEqual({ show_lines: false })
      secondEngine.destroy()
    } finally {
      if (previousSettings === null) window.localStorage.removeItem(storageKey)
      else window.localStorage.setItem(storageKey, previousSettings)
    }
  })

  it('uses an explicit default for new instances without overriding the current instance', () => {
    const descriptor: IndicatorDescriptor = { id: 'style-default-fixture', name: 'Line', version: 1, meta: { onMainPanel: true },
      inputs: [{ kind: 'int', key: 'width', label: 'Width', default: 1 }] }
    const engine = new ReplayEngine()
    try {
      engine.addIndicator(descriptor)
      changeStudyTemplate(descriptor.id, DEFAULT_STUDY_TEMPLATE, { width: 3 })
      expect(engine.getSnapshot().indicators[0].inputs.width).toBe(1)
      engine.removeIndicator(descriptor.id)
      engine.addIndicator(descriptor)
      expect(engine.getSnapshot().indicators[0].inputs.width).toBe(3)
    } finally {
      changeStudyTemplate(descriptor.id, DEFAULT_STUDY_TEMPLATE)
      engine.destroy()
    }
  })


  it('executes one indicator request for panes sharing symbol, timeframe, cursor, and inputs', async () => {
    const engine = new ReplayEngine()
    const panes = [adapter(), adapter(), adapter(), adapter()]
    for (const [index, pane] of panes.entries()) {
      await engine.registerChartView(`pane-${index}`, document.createElement('div'), pane.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    }
    await engine.seek(120)
    engineMocks.runIndicator.mockClear()
    panes.forEach((pane) => pane.setIndicators.mockClear())

    for (let index = 0; index < panes.length; index += 1) {
      engine.addIndicator({
        id: 'session-study', name: 'Session Study', version: 1, meta: { onMainPanel: true },
        inputs: [{ kind: 'bool', key: 'show_asia', label: 'Show Asia', default: true }],
      }, `pane-${index}`)
    }
    await vi.waitFor(() => expect(panes.every((pane) => (
      pane.setIndicators.mock.calls.some(([results]) => results.length === 1)
    ))).toBe(true))
    engineMocks.runIndicator.mockClear()
    panes.forEach((pane) => pane.setIndicators.mockClear())
    await engine.seek(180)

    await vi.waitFor(() => expect(panes.every((pane) => (
      pane.setIndicators.mock.calls.some(([results]) => results.length === 1)
    ))).toBe(true))
    expect(engineMocks.runIndicator).toHaveBeenCalledOnce()
    expect(engineMocks.runIndicator).toHaveBeenCalledWith(
      'NQ', '1m', 'session-study', 180, { show_asia: true }, expect.any(AbortSignal), 'eth', false,
    )
    engine.destroy()
  })

  it('fans three indicator executions out to four identical panes', async () => {
    const engine = new ReplayEngine()
    const panes = [adapter(), adapter(), adapter(), adapter()]
    for (const [index, pane] of panes.entries()) {
      await engine.registerChartView(`pane-${index}`, document.createElement('div'), pane.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    }
    await engine.seek(120)
    for (const id of ['session-study', 'pivot-study', 'line-study']) {
      for (let index = 0; index < panes.length; index += 1) {
        engine.addIndicator({ id, name: id, version: 1, meta: { onMainPanel: true }, inputs: [] }, `pane-${index}`)
      }
      await vi.waitFor(() => expect(panes.every((pane) => (
        pane.setIndicators.mock.calls.some(([results]) => results.length === engine.getSnapshot().indicators.length)
      ))).toBe(true))
    }
    engineMocks.runIndicator.mockClear()
    panes.forEach((pane) => pane.setIndicators.mockClear())

    await engine.seek(180)

    await vi.waitFor(() => expect(panes.every((pane) => (
      pane.setIndicators.mock.calls.some(([results]) => results.length === 3)
    ))).toBe(true))
    expect(engineMocks.runIndicator).toHaveBeenCalledTimes(3)
    expect(new Set(engineMocks.runIndicator.mock.calls.map((call) => call[2]))).toEqual(
      new Set(['session-study', 'pivot-study', 'line-study']),
    )
    engine.destroy()
  })

  it('keeps showing the previous indicator output while stepping forward, instead of flashing empty', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.seek(120)
    engineMocks.runIndicator.mockResolvedValueOnce({
      draws: [{ id: 1, kind: 'ray', label: 'old', t0: 60, y0: 100, style: {} }],
      plots: [],
    })

    engine.addIndicator({
      id: 'cursor-study', name: 'Cursor Study', version: 1, meta: { onMainPanel: true }, inputs: [],
    })
    await vi.waitFor(() => expect(view.setIndicators).toHaveBeenLastCalledWith([
      expect.objectContaining({ indicatorId: 'cursor-study', draws: [expect.objectContaining({ label: 'old' })] }),
    ]))

    let resolveRun: (result: IndicatorRunResult) => void = () => undefined
    const runCallCount = engineMocks.runIndicator.mock.calls.length
    engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>((resolve) => { resolveRun = resolve }))
    view.setIndicators.mockClear()

    // A forward step can never turn the already-visible output into a
    // spoiler — it was computed from strictly less data than the cursor now
    // allows — so the chart must keep it rather than blanking while the
    // request for the new cursor is in flight.
    engine.stepForward()
    await vi.waitFor(() => expect(engineMocks.runIndicator.mock.calls.length).toBeGreaterThan(runCallCount))
    expect(view.setIndicators).not.toHaveBeenCalled()
    resolveRun({ draws: [{ id: 2, kind: 'marker', label: 'new', t0: 180, y0: 101, style: {} }], plots: [] })
    await vi.waitFor(() => expect(view.setIndicators).toHaveBeenLastCalledWith([
      expect.objectContaining({ indicatorId: 'cursor-study', draws: [expect.objectContaining({ label: 'new' })] }),
    ]))
    expect(view.setIndicators).not.toHaveBeenCalledWith([])
    engine.destroy()
  })

  it('clears stale indicator output immediately on a rewind, before the replacement arrives', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.seek(180)
    engineMocks.runIndicator.mockResolvedValueOnce({
      draws: [{ id: 1, kind: 'ray', label: 'old', t0: 60, y0: 100, style: {} }],
      plots: [],
    })

    engine.addIndicator({
      id: 'cursor-study', name: 'Cursor Study', version: 1, meta: { onMainPanel: true }, inputs: [],
    })
    await vi.waitFor(() => expect(view.setIndicators).toHaveBeenLastCalledWith([
      expect.objectContaining({ indicatorId: 'cursor-study', draws: [expect.objectContaining({ label: 'old' })] }),
    ]))

    let resolveRun!: (result: IndicatorRunResult) => void
    const pending = new Promise<IndicatorRunResult>((resolve) => { resolveRun = resolve })
    engineMocks.runIndicator.mockReturnValueOnce(pending)
    view.setIndicators.mockClear()

    // A rewind moves the cursor backwards, so the currently displayed output
    // was computed from bars the replay can no longer see — it must come off
    // the chart before the replacement request even settles.
    engine.stepBack()

    expect(view.setIndicators).toHaveBeenCalledWith([])
    resolveRun({ draws: [{ id: 2, kind: 'marker', label: 'new', t0: 60, y0: 101, style: {} }], plots: [] })
    await vi.waitFor(() => expect(view.setIndicators).toHaveBeenLastCalledWith([
      expect.objectContaining({ indicatorId: 'cursor-study', draws: [expect.objectContaining({ label: 'new' })] }),
    ]))
    engine.destroy()
  })

  it('does not rebuild trade markers/connections when only unrealized P&L changes across replay bars', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection()
    view.fireReplayBarSelect(0)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward() // a market order fills on the next processed bar, not synchronously on confirm
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)

    const markersCallsBefore = view.setTradeMarkers.mock.calls.length
    const connectionsCallsBefore = view.setTradeConnections.mock.calls.length
    view.setOrderLines.mockClear()

    // Every remaining bar in the fixture moves the close price while the
    // position stays open, so unrealizedCents changes on every one of these
    // steps — the exact condition that used to force a full trade-history
    // rebuild every replay bar.
    engine.stepForward()
    engine.stepForward()

    // The position line has to keep refreshing to show the moving P&L...
    expect(view.setOrderLines.mock.calls.length).toBeGreaterThanOrEqual(2)
    // ...but fill.trades never changed (no trade closed), so the O(closed
    // trades) rebuild — walking the journal, eval visuals, the sort — must
    // not run at all across those steps.
    expect(view.setTradeMarkers.mock.calls.length).toBe(markersCallsBefore)
    expect(view.setTradeConnections.mock.calls.length).toBe(connectionsCallsBefore)

    // Closing the position is the one thing that must still trigger a
    // rebuild, proving the guard is actually watching `fill.trades` and not
    // just permanently skipping this work. flatten() only places the exit
    // order; like the entry, it fills on the next processed bar.
    engine.flatten()
    engine.stepForward()
    expect(engine.getSnapshot().fill?.trades).toHaveLength(1)
    expect(view.setTradeMarkers.mock.calls.length).toBeGreaterThan(markersCallsBefore)
    expect(view.setTradeConnections.mock.calls.length).toBeGreaterThan(connectionsCallsBefore)

    engine.destroy()
  })

  it('surfaces why trading shortcuts cannot place orders before bar replay is active', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    expect(engine.getSnapshot().replayMode).toBe('inactive')

    engine.placeMarket('buy')
    expect(engine.getSnapshot().error).toBe('Start bar replay before placing orders')

    engine.placePendingAtLast('sell', 'limit')
    expect(engine.getSnapshot().error).toBe('Start bar replay before placing orders')
    engine.destroy()
  })

  it('steps the canonical 1-minute replay source by the selected interval', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection()
    view.fireReplayBarSelect(0)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    expect(engine.getSnapshot()).toMatchObject({ speed: 1, stepTimeframe: '1m', cursorTs: 0 })
    engine.setSpeed(16)
    engine.setStepTimeframe('3m')
    engine.stepForward()
    expect(engine.getSnapshot()).toMatchObject({ speed: 16, stepTimeframe: '3m', cursorTs: 180 })

    engine.stepBack()
    expect(engine.getSnapshot().cursorTs).toBe(0)
    engine.destroy()
  })

  it('steps seconds replay intervals against the canonical 5-second source', async () => {
    const secondsSymbol: SymbolMeta = {
      ...apiData.symbol,
      ranges: { '5s': { from: 0, to: 40 }, '1m': { from: 0, to: 0 } },
    }
    const secondsFrame: BarFrame = {
      ...apiData.frame,
      count: 9,
      ts: new Uint32Array([0, 5, 10, 15, 20, 25, 30, 35, 40]),
      open: new Int32Array([400, 401, 402, 403, 404, 405, 406, 407, 408]),
      high: new Int32Array([404, 405, 406, 407, 408, 409, 410, 411, 412]),
      low: new Int32Array([396, 397, 398, 399, 400, 401, 402, 403, 404]),
      close: new Int32Array([402, 403, 404, 405, 406, 407, 408, 409, 410]),
      volume: new Uint32Array(9).fill(10),
    }
    engineMocks.fetchSymbols.mockResolvedValue([secondsSymbol])
    engineMocks.fetchBarsAt.mockResolvedValue(secondsFrame)
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '15s', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection()
    view.fireReplayBarSelect(0)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    expect(engineMocks.fetchBarsAt).toHaveBeenCalledWith('NQ', '5s', expect.any(Number), 3000, 10000, expect.any(AbortSignal))
    engine.setStepTimeframe('15s')
    engine.stepForward()
    expect(engine.getSnapshot()).toMatchObject({ stepTimeframe: '15s', cursorTs: 15 })

    engine.stepBack()
    expect(engine.getSnapshot().cursorTs).toBe(0)
    engine.destroy()
  })

  it('restores only elapsed 5s bars in a multi-day candle after switching and rewinding', async () => {
    const meta = { ...apiData.symbol, kind: 'stock', sessionTz: 'UTC', ranges: { '5s': { from: 60, to: 80 }, '1m': { from: 0, to: 60 } } }
    engineMocks.fetchSymbols.mockResolvedValue([meta])
    engineMocks.fetchBarsAt.mockResolvedValue({ ...apiData.frame, ts: new Uint32Array([60, 65, 70, 75, 80]) })
    const prefix = { time: 0, open: 90, high: 110, low: 80, close: 101, volume: 1500 }
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: [prefix], hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '5s', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.setChartViewTimeframe('pane-a', '2d')
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ visibleTimeframe: '2d', maxTs: 59 }), expect.any(AbortSignal))
    const forming = { ...prefix, volume: 1510, close: 100.5 }
    expect(view.setHistory.mock.calls.at(-1)?.[0]).toEqual([forming])
    engine.setStepTimeframe('5s')
    engine.stepForward()
    expect(view.pushBars.mock.calls.at(-1)?.[0]).toEqual([{ ...forming, volume: 1520, close: 100.75 }])
    engine.stepBack()
    await vi.waitFor(() => expect(view.setHistory.mock.calls.at(-1)?.[0]).toEqual([forming]))
    engine.destroy()
  })

  it('prefetches the next raw page before replay reaches the loaded window edge', async () => {
    const nextFrame: BarFrame = {
      count: 5,
      tickNum: 1,
      tickDen: 4,
      ts: new Uint32Array([240, 300, 360, 420, 480]),
      open: new Int32Array([404, 405, 406, 407, 408]),
      high: new Int32Array([408, 409, 410, 411, 412]),
      low: new Int32Array([400, 401, 402, 403, 404]),
      close: new Int32Array([406, 407, 408, 409, 410]),
      volume: new Uint32Array([10, 10, 10, 10, 10]),
    }
    engineMocks.fetchBarsAt.mockResolvedValueOnce(apiData.frame).mockResolvedValueOnce(nextFrame)
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection()
    view.fireReplayBarSelect(180)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    engine.stepForward()
    await vi.waitFor(() => expect(engineMocks.fetchBarsAt).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => {
      engine.stepForward()
      expect(engine.getSnapshot().cursorTs).toBe(300)
    })
    expect(engine.getSnapshot().status).toBe('ready')
    engine.destroy()
  })

  it.each(['session', 'evaluation'] as const)('keeps every visible symbol current across replay buffers in a %s', async (mode) => {
    const es: SymbolMeta = { ...apiData.symbol, symbol: 'ES', name: 'E-mini S&P', ranges: { '1m': { from: 0, to: 300 } } }
    const ym: SymbolMeta = { ...apiData.symbol, symbol: 'YM', name: 'E-mini Dow', ranges: { '1m': { from: 0, to: 300 } } }
    const initialPeerFrame: BarFrame = {
      ...apiData.frame,
      count: 3,
      ts: new Uint32Array([0, 60, 120]),
      open: new Int32Array([500, 501, 502]), high: new Int32Array([504, 505, 506]),
      low: new Int32Array([496, 497, 498]), close: new Int32Array([502, 503, 504]), volume: new Uint32Array([10, 10, 10]),
    }
    const nextPeerFrame: BarFrame = {
      ...apiData.frame,
      count: 3,
      ts: new Uint32Array([180, 240, 300]),
      open: new Int32Array([503, 504, 505]), high: new Int32Array([507, 508, 509]),
      low: new Int32Array([499, 500, 501]), close: new Int32Array([505, 506, 507]), volume: new Uint32Array([10, 10, 10]),
    }
    const requests = new Map<string, number>()
    let releaseNextPeerFrame: (frame: BarFrame) => void = () => { throw new Error('Expected delayed peer prefetch to be pending') }
    const delayedNextPeerFrame = new Promise<BarFrame>((resolve) => { releaseNextPeerFrame = resolve })
    engineMocks.fetchSymbols.mockResolvedValueOnce([apiData.symbol, es, ym])
    engineMocks.fetchBarsAt.mockImplementation((symbol: string) => {
      if (symbol === 'NQ') return Promise.resolve(apiData.frame)
      const count = (requests.get(symbol) ?? 0) + 1
      requests.set(symbol, count)
      return count === 1 ? Promise.resolve(initialPeerFrame) : delayedNextPeerFrame
    })
    if (mode === 'evaluation') getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 0, 'America/New_York')
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const nqView = adapter()
    const esView = adapter()
    const ymView = adapter()
    await engine.registerChartView('pane-nq', document.createElement('div'), nqView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-es', document.createElement('div'), esView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'ES')
    await engine.registerChartView('pane-ym', document.createElement('div'), ymView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'YM')
    if (mode === 'session') {
      engine.beginReplaySelection()
      nqView.fireReplayBarSelect(0)
      await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
    }
    esView.pushBars.mockClear()
    ymView.pushBars.mockClear()

    engine.stepForward()
    await vi.waitFor(() => expect(Object.fromEntries(requests)).toMatchObject({ ES: 2, YM: 2 }))
    engine.stepForward()
    engine.stepForward()

    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 120, status: 'buffering' })
    releaseNextPeerFrame(nextPeerFrame)
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('ready'))
    engine.stepForward()

    expect(esView.pushBars.mock.calls.flatMap(([bars]) => bars)).toContainEqual(expect.objectContaining({ time: 180 }))
    expect(ymView.pushBars.mock.calls.flatMap(([bars]) => bars)).toContainEqual(expect.objectContaining({ time: 180 }))
    engine.destroy()
  })

  it('pauses high-speed playback at the shared data barrier and resumes every pane together', async () => {
    const es: SymbolMeta = { ...apiData.symbol, symbol: 'ES', name: 'E-mini S&P', ranges: { '1m': { from: 0, to: 300 } } }
    const initialPeerFrame: BarFrame = {
      ...apiData.frame,
      count: 3,
      ts: new Uint32Array([0, 60, 120]),
      open: new Int32Array([500, 501, 502]), high: new Int32Array([504, 505, 506]),
      low: new Int32Array([496, 497, 498]), close: new Int32Array([502, 503, 504]), volume: new Uint32Array([10, 10, 10]),
    }
    const nextPeerFrame: BarFrame = {
      ...initialPeerFrame,
      ts: new Uint32Array([180, 240, 300]),
    }
    let releasePeerFrame: (frame: BarFrame) => void = () => { throw new Error('Expected a peer prefetch request') }
    const delayedPeerFrame = new Promise<BarFrame>((resolve) => { releasePeerFrame = resolve })
    let esRequests = 0
    engineMocks.fetchSymbols.mockResolvedValueOnce([apiData.symbol, es])
    engineMocks.fetchBarsAt.mockImplementation((symbol: string) => {
      if (symbol === 'NQ') return Promise.resolve(apiData.frame)
      esRequests += 1
      return esRequests === 1 ? Promise.resolve(initialPeerFrame) : delayedPeerFrame
    })

    const engine = new ReplayEngine({ load: vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false }) })
    const nqView = adapter()
    const esView = adapter()
    await engine.registerChartView('pane-nq', document.createElement('div'), nqView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-es', document.createElement('div'), esView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'ES')
    engine.beginReplaySelection()
    nqView.fireReplayBarSelect(0)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
    nqView.pushBars.mockClear()
    esView.pushBars.mockClear()

    let nextAnimationFrame: FrameRequestCallback = () => { throw new Error('Expected playback animation frame') }
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      nextAnimationFrame = callback
      return 1
    })
    try {
      engine.setSpeed(16)
      engine.play()
      nextAnimationFrame(performance.now() + 250)

      expect(engine.getSnapshot()).toMatchObject({ cursorTs: 120, status: 'buffering', playing: false })
      expect(nqView.pushBars.mock.calls.flatMap(([bars]) => bars).at(-1)).toEqual(expect.objectContaining({ time: 120 }))
      expect(esView.pushBars.mock.calls.flatMap(([bars]) => bars).at(-1)).toEqual(expect.objectContaining({ time: 120 }))

      releasePeerFrame(nextPeerFrame)
      await vi.waitFor(() => expect(engine.getSnapshot()).toMatchObject({ status: 'ready', playing: true }))
      nextAnimationFrame(performance.now() + 100)

      const resumedCursor = engine.getSnapshot().cursorTs
      expect(resumedCursor).toBeGreaterThan(120)
      expect(nqView.pushBars.mock.calls.flatMap(([bars]) => bars).at(-1)).toEqual(expect.objectContaining({ time: resumedCursor }))
      expect(esView.pushBars.mock.calls.flatMap(([bars]) => bars).at(-1)).toEqual(expect.objectContaining({ time: resumedCursor }))
    } finally {
      requestFrame.mockRestore()
      engine.destroy()
    }
  })

  it('keeps drawing-tool ownership on a pane activated before its adapter finishes registering', async () => {
    const engine = new ReplayEngine()
    const first = adapter()
    const intended = adapter()

    engine.activateChartView('pane-b')
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), intended.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    first.setDrawingTool.mockClear()
    intended.setDrawingTool.mockClear()

    engine.setDrawingTool('rectangle')

    expect(intended.setDrawingTool).toHaveBeenCalledWith('rectangle')
    expect(first.setDrawingTool).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('rebuilds every pane and restores trading overlays when the shared ETH/RTH session changes', async () => {
    const engine = new ReplayEngine()
    const first = adapter()
    const second = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), second.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    first.setHistory.mockClear()
    second.setHistory.mockClear()
    first.setOrderLines.mockClear()
    second.setOrderLines.mockClear()
    first.setTradeMarkers.mockClear()
    second.setTradeMarkers.mockClear()

    engine.setMarketSession('rth')

    expect(first.setHistory).toHaveBeenLastCalledWith([], { preserveViewport: false, resetView: true, timeframe: '1m' })
    expect(second.setHistory).toHaveBeenLastCalledWith([], { preserveViewport: false, resetView: true, timeframe: '5m' })
    expect(first.setOrderLines).toHaveBeenCalledOnce()
    expect(second.setOrderLines).toHaveBeenCalledOnce()
    expect(first.setTradeMarkers).toHaveBeenCalledOnce()
    expect(second.setTradeMarkers).toHaveBeenCalledOnce()
    engine.destroy()
  })

  it('boots an evaluation at its selected instrument/time with forward-only replay navigation', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 120, 'America/New_York')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    expect(engine.getSnapshot()).toMatchObject({ symbol: expect.objectContaining({ symbol: 'NQ' }), cursorTs: 120, replayMode: 'active', replayStartTs: 120 })
    engine.stepForward()
    expect(engine.getSnapshot().cursorTs).toBe(180)
    engine.stepBack()
    expect(engine.getSnapshot().cursorTs).toBe(180)
    await engine.seek(60)
    expect(engine.getSnapshot().cursorTs).toBe(180)
    await engine.seek(240)
    expect(engine.getSnapshot().cursorTs).toBe(240)
    engine.beginReplaySelection()
    expect(engine.getSnapshot().replayMode).toBe('active')
    view.fireReplayBarSelect(60)
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, replayMode: 'active', replayStartTs: 120 })
    engine.exitReplay()
    expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', replayStartTs: 120 })
    engine.destroy()
  })

  it('applies the evaluation contract limit to quantity and open exposure', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[2], 'NQ', '1970-01-01', 120, 'America/New_York')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    engine.setQty(100)
    expect(engine.getSnapshot().qty).toBe(6)
    expect(engine.getSnapshot().fill?.config.maxContracts).toBe(6)
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    expect(engine.getSnapshot().fill?.position?.qty).toBe(6)

    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    expect(engine.getSnapshot().error).toBe('Position size cannot exceed 6 contracts')
    expect(engine.getSnapshot().fill?.orders).toEqual([])

    engine.setQty(1)
    engine.placeMarket('sell')
    view.fireOrderAction({ type: 'confirm' })
    expect(engine.getSnapshot().fill?.orders).toHaveLength(1)
    engine.destroy()
  })

  it('blocks evaluation rewinds and re-anchors accounting only on forward reposition', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 120, 'America/New_York')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.stepForward()
    expect(getEvalState().needsFillRebase).toBe(false)

    engine.stepBack()
    expect(engine.getSnapshot().cursorTs).toBe(180)
    expect(getEvalState().needsFillRebase).toBe(false)

    await engine.seek(240)
    expect(getEvalState().needsFillRebase).toBe(true)
    const snapshot = engine.getSnapshot()
    if (!snapshot.fill) throw new Error('expected fill state at the replay cursor')
    getEvalState().tick({ cursorTs: snapshot.cursorTs, fill: snapshot.fill })
    expect(getEvalState()).toMatchObject({ phase: 'running', needsFillRebase: false, lastCursorTs: snapshot.cursorTs })
    engine.destroy()
  })

  it('projects saved eval trades onto the chart when the replayed fill has none', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 120, 'America/New_York')
    useEvalStore.setState({
      trades: [{
        id: 'eval-trade-1',
        symbol: 'NQ',
        side: 'long',
        qty: 1,
        entryTime: 120,
        entryPriceTicks: 400,
        exitTime: 180,
        exitPriceTicks: 408,
        realizedCents: 4000,
        mfeTicks: 8,
        maeTicks: 0,
      }],
    })
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    const lastMarkers = view.setTradeMarkers.mock.calls.at(-1)?.[0] as TradeMarker[] | undefined
    expect(lastMarkers).toEqual([
      { time: 120, price: 100, text: '+1 @ 100.00', color: '#089981', shape: 'arrowUp' },
      { time: 180, price: 102, text: '-1 @ 102.00', color: '#089981', shape: 'circle' },
    ])
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([
      {
        entryTime: 120, entryPrice: 100, exitTime: 180, exitPrice: 102, priceDecimals: 2, side: 'long',
        initialStop: null, initialTakeProfit: null, protectionAdjustments: [], exitReason: 'manual',
      },
    ])
    engine.destroy()
  })

  it('moves from bar selection to an active replay marker and can exit cleanly', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    view.setReplaySelection.mockClear()
    expect(engine.getSnapshot()).toMatchObject({ sessionId: null, sessionStatus: null })
    expect(engineMocks.createSession).not.toHaveBeenCalled()
    engine.placeMarket('buy')
    expect(engine.getSnapshot().fill?.orders).toHaveLength(0)

    engine.beginReplaySelection({ createSession: true })
    expect(engine.getSnapshot().replayMode).toBe('selecting')
    expect(view.setReplaySelection).toHaveBeenLastCalledWith({ mode: 'selecting' } satisfies ReplaySelectionState)

    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
    expect(view.resetView).toHaveBeenCalledOnce()
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 120, replayStartTs: 120, sessionId: 'session-1', sessionStatus: 'active' })
    expect(engineMocks.createSession).toHaveBeenCalledOnce()
    expect(engineMocks.createSession).toHaveBeenCalledWith('NQ', '1m', 120, { kind: 'replay', initialBalanceCents: 1_000_000 })
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    engine.flatten()
    engine.stepForward()
    expect(engine.getSnapshot().fill?.trades).toHaveLength(1)
    engine.placeMarket('buy')
    expect(engine.getSnapshot().fill?.orders).toHaveLength(0)
    expect(view.setOrderLines).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'ticket-entry', kind: 'market', stage: 'draft' }),
    ])
    expect(view.setReplaySelection).toHaveBeenLastCalledWith({ mode: 'active', timestamp: 120 } satisfies ReplaySelectionState)

    await engine.pauseReplaySession()

    expect(engine.getSnapshot()).toMatchObject({
      cursorTs: 240,
      replayMode: 'inactive',
      replayStartTs: null,
      sessionId: null,
      sessionStatus: null,
    })
    expect(engine.getSnapshot().fill?.orders).toEqual([])
    expect(engine.getSnapshot().fill?.trades).toEqual([])
    expect(view.setReplaySelection).toHaveBeenLastCalledWith({ mode: 'inactive' } satisfies ReplaySelectionState)
    expect(engineMocks.patchSession).toHaveBeenCalledWith('session-1', expect.objectContaining({
      status: 'paused',
      config: expect.objectContaining({ fill: expect.objectContaining({ orders: [] }) }),
    }))
    expect(engineMocks.putTrades).toHaveBeenCalledWith('session-1', [expect.objectContaining({
      sessionId: 'session-1',
      entryTs: 180,
      exitTs: 240,
    })])
    expect(view.setTradeMarkers).toHaveBeenLastCalledWith([
      expect.objectContaining({ time: 180, shape: 'arrowUp' }),
      expect.objectContaining({ time: 240, shape: 'circle' }),
    ])
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([
      expect.objectContaining({ entryTime: 180, exitTime: 240, side: 'long' }),
    ])
    engine.destroy()
  })

  it('recovers a journal workspace from the last closed trade and overwrites it on explicit exit', async () => {
    const workspace = createLayoutPreset('single')
    const restoreLayout = vi.fn()
    const unregisterBridge = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: restoreLayout })
    const drawing: SerializedDrawing = {
      id: 'recovery-line',
      type: 'trend-line',
      anchors: [{ time: 120 as UTCTimestamp, price: 100 }, { time: 180 as UTCTimestamp, price: 101 }],
      style: { lineColor: '#22c55e', lineWidth: 2 },
      options: { visible: true, locked: false },
    }
    const engine = new ReplayEngine()
    const view = adapter([drawing])
    view.visibleRange.mockReturnValue({ from: 60, to: 180 })
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    view.fireDrawingChanged()

    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(60)
    await vi.waitFor(() => expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', sessionId: 'session-1' }))
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    engine.flatten()
    engine.stepForward()

    expect(loadSessionWorkspaceSnapshot({ kind: 'replay', id: 'session-1' })).toMatchObject({
      reason: 'trade-close',
      cursorTs: 180,
      drawings: { NQ: [expect.objectContaining({ id: 'recovery-line' })] },
      fills: { NQ: expect.objectContaining({ trades: [expect.objectContaining({ exitTs: 180 })] }) },
    })

    engine.stepForward()
    window.dispatchEvent(new Event('pagehide'))
    expect(loadSessionWorkspaceSnapshot({ kind: 'replay', id: 'session-1' })?.cursorTs).toBe(180)

    engine.destroy()
    const resumedEngine = new ReplayEngine()
    const resumedView = adapter()
    await resumedEngine.registerChartView('pane-a', document.createElement('div'), resumedView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await resumedEngine.resumeSession({
      id: 'session-1', name: '', symbol: 'NQ', tf: '1m', startTs: 60, cursorTs: 240,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: null, createdAt: 60, updatedAt: 240,
    })

    expect(resumedEngine.getSnapshot()).toMatchObject({ cursorTs: 180, replayMode: 'active' })
    expect(resumedEngine.getSnapshot().fill?.trades).toEqual([expect.objectContaining({ exitTs: 180 })])
    expect(restoreLayout).toHaveBeenCalledWith(expect.objectContaining({ activePaneId: workspace.activePaneId }))
    expect(resumedView.loadDrawings).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'recovery-line' })])
    expect(resumedView.setViewportSync).not.toHaveBeenCalled()
    expect(resumedView.resetView).toHaveBeenCalled()

    resumedEngine.stepForward()
    await resumedEngine.pauseReplaySession()
    expect(loadSessionWorkspaceSnapshot({ kind: 'replay', id: 'session-1' })).toMatchObject({
      reason: 'explicit-exit',
      cursorTs: 240,
    })
    unregisterBridge()
    resumedEngine.destroy()
  })

  it('prefers a newer backend workspace snapshot over a stale local one on resume', async () => {
    const workspace = createLayoutPreset('single')
    const unregisterBridge = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: vi.fn() })
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(60)
    await vi.waitFor(() => expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', sessionId: 'session-1' }))
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    engine.flatten()
    engine.stepForward()

    const localSnapshot = loadSessionWorkspaceSnapshot({ kind: 'replay', id: 'session-1' })
    if (!localSnapshot) throw new Error('Expected a local recovery snapshot')
    expect(localSnapshot.cursorTs).toBe(180)

    // Simulate a more recent explicit-exit snapshot already sitting on the
    // backend (e.g. saved from a different browser) — it must win over the
    // local trade-close snapshot even though local loads synchronously.
    const remoteSnapshot = { ...localSnapshot, cursorTs: 240, capturedAt: localSnapshot.capturedAt + 10_000, reason: 'explicit-exit' as const }
    engineMocks.fetchWorkspaceSnapshot.mockReset()
    engineMocks.fetchWorkspaceSnapshot.mockResolvedValue(null)
    engineMocks.fetchWorkspaceSnapshot.mockResolvedValueOnce(null)
    engineMocks.fetchWorkspaceSnapshot.mockResolvedValueOnce({
      revision: 9,
      capturedAt: remoteSnapshot.capturedAt,
      snapshot: remoteSnapshot,
    })

    engine.destroy()
    const resumedEngine = new ReplayEngine()
    const resumedView = adapter()
    await resumedEngine.registerChartView('pane-a', document.createElement('div'), resumedView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await resumedEngine.resumeSession({
      id: 'session-1', name: '', symbol: 'NQ', tf: '1m', startTs: 60, cursorTs: 240,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: null, createdAt: 60, updatedAt: 240,
    })

    expect(resumedEngine.getSnapshot().cursorTs).toBe(240)
    unregisterBridge()
    resumedEngine.destroy()
  })
  it('opens the newer remote Home cursor directly without painting the default window first', async () => {
    const workspace = createLayoutPreset('single')
    const unregister = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: vi.fn() })
    const first = new ReplayEngine()
    const reopened = new ReplayEngine()
    try {
      await first.registerChartView('pane-1', document.createElement('div'), adapter().value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      first.destroy()
      const local = loadSessionWorkspaceSnapshot({ kind: 'home', id: 'home' })
      if (!local) throw new Error('Expected an inactive Home snapshot')
      const remote = { ...local, cursorTs: 180, capturedAt: local.capturedAt + 1, preferences: { ...local.preferences, qty: 4 } }
      engineMocks.fetchWorkspaceSnapshot.mockResolvedValueOnce({ snapshot: remote, revision: 2, capturedAt: remote.capturedAt })
      engineMocks.fetchBarsAt.mockClear()
      const view = adapter()
      await reopened.registerChartView('pane-1', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

      expect(reopened.getSnapshot()).toMatchObject({ status: 'ready', cursorTs: 180, qty: 4, replayMode: 'inactive' })
      expect(engineMocks.fetchBarsAt.mock.calls.map(([symbol, , at]) => [symbol, at])).toEqual([['NQ', 180]])
      expect(view.setHistory.mock.calls[0][0].at(-1).time).toBe(180)
    } finally {
      reopened.destroy()
      unregister()
    }
  })
  it('restores replay and studies when the saved Home timeframe finishes after pane registration', async () => {
    const layout = createLayoutPreset('single')
    const unregister = registerChartWorkspaceSnapshotBridge({ capture: () => layout, restore: vi.fn() })
    const first = new ReplayEngine()
    const reopened = new ReplayEngine()
    try {
      const pane = adapter()
      await first.registerChartView('pane-1', document.createElement('div'), pane.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      first.beginReplaySelection()
      pane.fireReplayBarSelect(120)
      await vi.waitFor(() => expect(first.getSnapshot().replayMode).toBe('active'))
      first.addIndicator({ id: 'trend', name: 'Trend', version: 1, meta: { onMainPanel: true }, inputs: [] })
      first.destroy()
      await reopened.registerChartView('pane-1', document.createElement('div'), adapter().value, '1h', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await reopened.setChartViewTimeframe('pane-1', '1m')
      expect(reopened.getSnapshot()).toMatchObject({ replayMode: 'active', cursorTs: 120, indicators: [{ scriptId: 'trend' }] })
    } finally {
      reopened.destroy()
      unregister()
    }
  })

  it('keeps Home intact when the selected data window cannot restore its cursor', async () => {
    const workspace = createLayoutPreset('single')
    const unregister = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: vi.fn() })
    const first = new ReplayEngine()
    const reopened = new ReplayEngine()
    try {
      await first.registerChartView('pane-1', document.createElement('div'), adapter().value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      first.addIndicator({ id: 'trend', name: 'Trend', version: 1, meta: { onMainPanel: true }, inputs: [] })
      first.destroy()
      const home = loadSessionWorkspaceSnapshot({ kind: 'home', id: 'home' })
      expect(home?.cursorTs).toBe(0)
      engineMocks.fetchSymbols.mockResolvedValue([{ ...apiData.symbol, marketSource: 'unified', ranges: { '1m': { from: 120, to: 240 } } }])
      engineMocks.putWorkspaceSnapshot.mockClear()
      await reopened.registerChartView('pane-1', document.createElement('div'), adapter().value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      expect(reopened.getSnapshot().indicators[0]?.scriptId).toBe('trend')
      window.dispatchEvent(new Event('pagehide'))
      expect(loadSessionWorkspaceSnapshot({ kind: 'home', id: 'home' })).toEqual(home)
      expect(engineMocks.putWorkspaceSnapshot).not.toHaveBeenCalled()
      expect(reopened.getSnapshot().error).toContain('outside')
    } finally {
      reopened.destroy()
      unregister()
    }
  })

  it('restores the latest Home workspace without creating a named session', async () => {
    const workspace = createLayoutPreset('single')
    const restoreLayout = vi.fn()
    const unregisterBridge = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: restoreLayout })
    const drawing: SerializedDrawing = {
      id: 'home-line',
      type: 'trend-line',
      anchors: [{ time: 120 as UTCTimestamp, price: 100 }, { time: 180 as UTCTimestamp, price: 101 }],
      style: { lineColor: '#22c55e', lineWidth: 2 },
      options: { visible: true, locked: false },
    }
    const descriptor: IndicatorDescriptor = {
      id: 'line-study', name: 'Line Study', version: 1, meta: { onMainPanel: true },
      inputs: [{ kind: 'bool', key: 'show_lines', label: 'Show lines', default: true }],
    }
    let engine: ReplayEngine | null = null
    try {
      engine = new ReplayEngine()
      const view = adapter([drawing])
      view.visibleRange.mockReturnValue({ from: 60, to: 180 })
      await engine.registerChartView('pane-1', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await engine.restoreHomeWorkspace()
      engine.beginReplaySelection()
      view.fireReplayBarSelect(60)
      await expect.poll(() => engine?.getSnapshot().replayMode).toBe('active')
      await engine.seek(180)
      engine.addIndicator(descriptor)
      const indicator = engine.getSnapshot().indicators[0]
      if (!indicator) throw new Error('expected Home indicator to be added')
      engine.updateIndicatorInputs(indicator.id, { show_lines: false })
      view.fireDrawingChanged()
      view.fireViewportSync({ time: { from: 60, to: 180 } })
      engine.setQty(3)
      window.dispatchEvent(new Event('pagehide'))
      expect(engineMocks.createSession).not.toHaveBeenCalled()
      engine.destroy()
      engine = null

      engine = new ReplayEngine()
      const restoredView = adapter()
      engineMocks.fetchBarsAt.mockClear()
      await engine.registerChartView('pane-1', document.createElement('div'), restoredView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await engine.restoreHomeWorkspace()

      expect(engineMocks.fetchBarsAt.mock.calls.map(([, , at]) => at)).toEqual([180])
      expect(engineMocks.createSession).not.toHaveBeenCalled()
      expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', replayStartTs: 60, cursorTs: 180, qty: 3, sessionId: null })
      expect(engine.getSnapshot().indicators).toEqual([expect.objectContaining({ scriptId: 'line-study', inputs: { show_lines: false } })])
      expect(restoredView.loadDrawings).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'home-line' })])
      expect(restoredView.setViewportSync).toHaveBeenCalledWith({ time: { from: 60, to: 180 } })
      expect(restoreLayout).toHaveBeenCalledWith(expect.objectContaining({ activePaneId: 'pane-1' }))
    } finally {
      engine?.destroy()
      unregisterBridge()
      localStorage.clear()
    }
  })

  it('preserves Home across a named replay pagehide and restores it when the session exits', async () => {
    const workspace = createLayoutPreset('single')
    const unregisterBridge = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: vi.fn() })
    let engine: ReplayEngine | null = null
    try {
      engine = new ReplayEngine()
      const view = adapter()
      await engine.registerChartView('pane-1', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await engine.restoreHomeWorkspace()

      engine.beginReplaySelection()
      view.fireReplayBarSelect(60)
      await expect.poll(() => engine?.getSnapshot().replayMode).toBe('active')
      await engine.seek(180)
      engine.setQty(3)
      window.dispatchEvent(new Event('pagehide'))

      engine.beginReplaySelection({ createSession: true, sessionName: 'named replay' })
      const homeBeforeSession = loadSessionWorkspaceSnapshot({ kind: 'home', id: 'home' })
      expect(homeBeforeSession).toMatchObject({ replayMode: 'active', replayStartTs: 60, cursorTs: 180, preferences: { qty: 3 } })
      view.fireReplayBarSelect(240)
      await expect.poll(() => engine?.getSnapshot().sessionId).toBe('session-1')
      window.dispatchEvent(new Event('pagehide'))
      expect(loadSessionWorkspaceSnapshot({ kind: 'home', id: 'home' })).toEqual(homeBeforeSession)

      await engine.pauseReplaySession()
      expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', replayStartTs: 60, cursorTs: 180, qty: 3, sessionId: null })
      expect(loadSessionWorkspaceSnapshot({ kind: 'home', id: 'home' })).toEqual(homeBeforeSession)
    } finally {
      engine?.destroy()
      unregisterBridge()
      localStorage.clear()
    }
  })

  it('falls back to the local snapshot when the backend fetch rejects', async () => {
    const workspace = createLayoutPreset('single')
    const unregisterBridge = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: vi.fn() })
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(60)
    await vi.waitFor(() => expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', sessionId: 'session-1' }))
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    engine.flatten()
    engine.stepForward()
    expect(loadSessionWorkspaceSnapshot({ kind: 'replay', id: 'session-1' })?.cursorTs).toBe(180)

    engineMocks.fetchWorkspaceSnapshot.mockRejectedValueOnce(new Error('offline'))

    engine.destroy()
    const resumedEngine = new ReplayEngine()
    const resumedView = adapter()
    await resumedEngine.registerChartView('pane-a', document.createElement('div'), resumedView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await resumedEngine.resumeSession({
      id: 'session-1', name: '', symbol: 'NQ', tf: '1m', startTs: 60, cursorTs: 240,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: null, createdAt: 60, updatedAt: 240,
    })

    expect(resumedEngine.getSnapshot().cursorTs).toBe(180)
    unregisterBridge()
    resumedEngine.destroy()
  })

  it('restores an eval account workspace from its closed-trade snapshot', async () => {
    const workspace = createLayoutPreset('single')
    const restoreLayout = vi.fn()
    const unregisterBridge = registerChartWorkspaceSnapshotBridge({ capture: () => workspace, restore: restoreLayout })
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 60, 'America/New_York')
    const accountId = getEvalState().accountId
    if (!accountId) throw new Error('Evaluation fixture did not create an account')

    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.syncEvaluationSession()
    expect(engineMocks.createSession).toHaveBeenCalledOnce()
    expect(engineMocks.createSession).toHaveBeenCalledWith('NQ', '1m', 60, { kind: 'eval', initialBalanceCents: 10_000_000, name: `#${shortEvalAccountHash(accountId)}` })
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    engine.flatten()
    engine.stepForward()

    expect(loadSessionWorkspaceSnapshot({ kind: 'eval', id: accountId })).toMatchObject({
      reason: 'trade-close',
      cursorTs: 180,
      fills: { NQ: expect.objectContaining({ trades: [expect.objectContaining({ exitTs: 180 })] }) },
    })

    engine.destroy()
    const resumedEngine = new ReplayEngine()
    const resumedView = adapter()
    await resumedEngine.registerChartView('pane-a', document.createElement('div'), resumedView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await resumedEngine.syncEvaluationSession()

    // Resuming reuses the account's stored session instead of minting a
    // second one that would receive a duplicate copy of the same journal.
    expect(engineMocks.createSession).toHaveBeenCalledOnce()
    expect(resumedEngine.getSnapshot()).toMatchObject({ cursorTs: 180, replayMode: 'active', sessionId: 'session-1', sessionStatus: 'active' })
    expect(resumedEngine.getSnapshot().fill?.trades).toEqual([expect.objectContaining({ exitTs: 180 })])
    expect(restoreLayout).toHaveBeenCalledWith(expect.objectContaining({ activePaneId: workspace.activePaneId }))

    resumedEngine.stepForward()
    await resumedEngine.exitEvaluation()
    expect(loadSessionWorkspaceSnapshot({ kind: 'eval', id: accountId })).toMatchObject({
      reason: 'explicit-exit',
      cursorTs: 240,
    })
    expect(engineMocks.putTrades).toHaveBeenCalledWith('session-1', [expect.objectContaining({
      sessionId: 'session-1', symbol: 'NQ', side: 'long', exitTs: 180,
    })])
    unregisterBridge()
    resumedEngine.destroy()
  })

  it('saves evaluation data, cancels its orders, and returns the chart to latest on exit', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 120, 'America/New_York')
    const accountId = getEvalState().accountId
    useEvalStore.setState({
      trades: [{ id: 'eval-trade', symbol: 'NQ', side: 'long', qty: 1, entryTime: 120, exitTime: 180, entryPriceTicks: 400, exitPriceTicks: 404, realizedCents: 500 }],
      lastCursorTs: 180,
    })
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    expect(engine.getSnapshot().fill?.orders).toHaveLength(1)

    await engine.exitEvaluation()

    expect(getEvalState().phase).toBe('idle')
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, replayMode: 'inactive', playing: false })
    expect(engine.getSnapshot().fill?.orders).toEqual([])
    expect(engine.getSnapshot().fill?.trades).toEqual([])
    expect(loadEvalAccounts().find((account) => account.accountId === accountId)?.trades).toEqual([
      expect.objectContaining({ id: 'eval-trade', entryTime: 120, exitTime: 180 }),
    ])
    expect(view.setTradeMarkers).toHaveBeenLastCalledWith([])
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([])
    engine.destroy()
  })

  it('keeps ordinary replay temporary while still allowing paper trades', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    engine.beginReplaySelection()
    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    expect(engine.getSnapshot()).toMatchObject({ sessionId: null, sessionStatus: null })
    expect(engineMocks.createSession).not.toHaveBeenCalled()
    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    expect(engine.getSnapshot().fill?.orders).toHaveLength(1)
    engine.exitReplay()
    await vi.waitFor(() => expect(engine.getSnapshot()).toMatchObject({ replayMode: 'inactive', cursorTs: 240 }))
    expect(engine.getSnapshot().fill?.orders).toEqual([])
    expect(engineMocks.patchSession).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('opens a market order in the original compact inline ticket', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection()
    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    engine.placeMarket('buy')

    expect(engine.getSnapshot().fill?.orders).toEqual([])
    expect(view.setOrderLines).toHaveBeenLastCalledWith([
      expect.objectContaining({
        id: 'ticket-entry',
        role: 'entry',
        stage: 'draft',
        kind: 'market',
        label: 'Buy Market',
        showControls: true,
        protectionEnabled: { stopLoss: false, takeProfit: false },
      }),
    ])

    view.fireOrderAction({ type: 'quantity', qty: 2 })
    view.fireOrderAction({ type: 'toggle-take-profit' })
    view.fireOrderAction({ type: 'toggle-stop-loss' })
    view.fireOrderMove('ticket-take-profit', 110)
    view.fireOrderMove('ticket-stop-loss', 95)
    view.fireOrderAction({ type: 'confirm' })

    expect(engine.getSnapshot().fill?.orders.map((order) => ({ role: order.role, type: order.type, qty: order.qty, active: order.active }))).toEqual([
      { role: 'entry', type: 'market', qty: 2, active: true },
      { role: 'stopLoss', type: 'stop', qty: 2, active: false },
      { role: 'takeProfit', type: 'limit', qty: 2, active: false },
    ])
    const confirmedLines = (view.setOrderLines.mock.calls.at(-1)?.[0] ?? []) as OrderLine[]
    expect(confirmedLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'stopLoss', editable: true }),
      expect.objectContaining({ role: 'takeProfit', editable: true }),
    ]))
    expect(confirmedLines.some((line) => line.kind === 'market')).toBe(false)

    engine.stepForward()
    expect(engine.getSnapshot().fill?.position?.qty).toBe(2)
    expect(engine.getSnapshot().fill?.orders.every((order) => order.active)).toBe(true)
    engine.destroy()
  })

  it('restores a saved journal and focuses the most recent trade without moving its checkpoint', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const session: ReplaySession = {
      id: 'saved-session', name: '', symbol: 'NQ', tf: '1m', startTs: 0, cursorTs: 240,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 0, updatedAt: 240,
    }
    const trade: ClosedTrade = {
      id: 'trade-1', sessionId: session.id, symbol: 'NQ', side: 'long', qty: 1,
      entryTs: 60, entryPriceTicks: 400, exitTs: 120, exitPriceTicks: 404,
      realizedCents: 500, feesCents: 0, mfeTicks: 8, maeTicks: 2, rMultiple: 2, createdAt: 120,
      initialStopTicks: null, initialTakeProfitTicks: null, protectionAdjustments: [], exitReason: 'manual',
    }
    engineMocks.fetchTrades.mockResolvedValueOnce([trade])

    await engine.resumeSession(session)

    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, sessionId: session.id, sessionStatus: 'active' })
    expect(engine.getSnapshot().fill?.trades).toHaveLength(1)
    expect(view.focusTime).toHaveBeenCalledWith(120)
    expect(view.resetView).toHaveBeenCalled()
    engine.destroy()
  })

  it('renders filled executions as signed contracts at their grouped fill prices', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const session: ReplaySession = {
      id: 'signed-marker-session', name: '', symbol: 'NQ', tf: '1m', startTs: 0, cursorTs: 240,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 0, updatedAt: 240,
    }
    const trade: ClosedTrade = {
      id: 'trade-short', sessionId: session.id, symbol: 'NQ', side: 'short', qty: 5,
      entryTs: 60, entryPriceTicks: 115_104, exitTs: 120, exitPriceTicks: 114_349,
      realizedCents: 18_875_000, feesCents: 0, mfeTicks: 755, maeTicks: 0, rMultiple: 2, createdAt: 120,
      initialStopTicks: null, initialTakeProfitTicks: null, protectionAdjustments: [], exitReason: 'manual',
    }
    const longTrade: ClosedTrade = {
      id: 'trade-long', sessionId: session.id, symbol: 'NQ', side: 'long', qty: 2,
      entryTs: 120, entryPriceTicks: 112_000, exitTs: 180, exitPriceTicks: 112_400,
      realizedCents: 20_000, feesCents: 0, mfeTicks: 400, maeTicks: 0, rMultiple: 2, createdAt: 180,
      initialStopTicks: null, initialTakeProfitTicks: null, protectionAdjustments: [], exitReason: 'manual',
    }
    engineMocks.fetchTrades.mockResolvedValueOnce([trade, longTrade])

    await engine.resumeSession(session)

    expect(view.setTradeMarkers).toHaveBeenLastCalledWith([
      { time: 60, price: 28_776, text: '-5 @ 28,776.00', color: '#f23645', shape: 'arrowDown' },
      { time: 120, price: 28_587.25, text: '+5 @ 28,587.25', color: '#f23645', shape: 'circle' },
      { time: 120, price: 28_000, text: '+2 @ 28,000.00', color: '#089981', shape: 'arrowUp' },
      { time: 180, price: 28_100, text: '-2 @ 28,100.00', color: '#089981', shape: 'circle' },
    ])
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([
      {
        entryTime: 60, entryPrice: 28_776, exitTime: 120, exitPrice: 28_587.25, priceDecimals: 2, side: 'short',
        initialStop: null, initialTakeProfit: null, protectionAdjustments: [], exitReason: 'manual',
      },
      {
        entryTime: 120, entryPrice: 28_000, exitTime: 180, exitPrice: 28_100, priceDecimals: 2, side: 'long',
        initialStop: null, initialTakeProfit: null, protectionAdjustments: [], exitReason: 'manual',
      },
    ])
    engine.destroy()
  })

  it('restores saved session trades after replay passes their exit', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const session: ReplaySession = {
      id: 'history-replay-session', name: '', symbol: 'NQ', tf: '1m', startTs: 0, cursorTs: 240,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 0, updatedAt: 240,
    }
    const trade: ClosedTrade = {
      id: 'history-trade', sessionId: session.id, symbol: 'NQ', side: 'long', qty: 1,
      entryTs: 60, entryPriceTicks: 400, exitTs: 180, exitPriceTicks: 408,
      realizedCents: 4_000, feesCents: 0, mfeTicks: 8, maeTicks: 0, rMultiple: 2, createdAt: 180,
      initialStopTicks: null, initialTakeProfitTicks: null, protectionAdjustments: [], exitReason: 'manual',
    }
    engineMocks.fetchTrades.mockResolvedValueOnce([trade])

    await engine.resumeSession(session)
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([
      {
        entryTime: 60, entryPrice: 100, exitTime: 180, exitPrice: 102, priceDecimals: 2, side: 'long',
        initialStop: null, initialTakeProfit: null, protectionAdjustments: [], exitReason: 'manual',
      },
    ])

    view.setTradeMarkers.mockClear()
    view.setTradeConnections.mockClear()
    engine.beginReplaySelection()
    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', cursorTs: 120 }))
    expect(view.setTradeMarkers).toHaveBeenLastCalledWith([])
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([])

    engine.stepForward()
    expect(engine.getSnapshot().cursorTs).toBe(180)
    expect(view.setTradeMarkers).toHaveBeenLastCalledWith([
      { time: 60, price: 100, text: '+1 @ 100.00', color: '#089981', shape: 'arrowUp' },
      { time: 180, price: 102, text: '-1 @ 102.00', color: '#089981', shape: 'circle' },
    ])
    expect(view.setTradeConnections).toHaveBeenLastCalledWith([
      {
        entryTime: 60, entryPrice: 100, exitTime: 180, exitPrice: 102, priceDecimals: 2, side: 'long',
        initialStop: null, initialTakeProfit: null, protectionAdjustments: [], exitReason: 'manual',
      },
    ])
    engine.destroy()
  })

  it('does not resume a journal or evaluation at the window edge instead of its saved cursor', async () => {
    const engine = new ReplayEngine()
    try {
      await engine.registerChartView('pane-a', document.createElement('div'), adapter().value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await engine.resumeSession({
        id: 'outside', name: '', symbol: 'NQ', tf: '1m', startTs: 60, cursorTs: 360,
        equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 60, updatedAt: 360,
      })
      expect(engine.getSnapshot()).toMatchObject({ sessionId: null, cursorTs: 0, error: expect.stringContaining('Session cursor') })
      expect(engineMocks.patchSession).not.toHaveBeenCalled()
      getEvalState().createEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 360, 'America/New_York')
      getEvalState().activateEvaluation()
      await engine.syncEvaluationSession()
      expect(engine.getSnapshot()).toMatchObject({ sessionId: null, cursorTs: 0, error: expect.stringContaining('Evaluation cursor') })
      expect(engineMocks.createSession).not.toHaveBeenCalled()
    } finally {
      getEvalState().abandon()
      engine.destroy()
    }
  })

  it('opens a journal without trades on the nearest timestamp in the data calendar', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const session: ReplaySession = {
      id: 'empty-session', name: '', symbol: 'NQ', tf: '1m', startTs: 150, cursorTs: 300,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 150, updatedAt: 300,
    }
    engineMocks.fetchCalendar.mockResolvedValueOnce([
      { date: '1970-01-01', firstTs: 0, lastTs: 120, bars: 3 },
      { date: '1970-01-02', firstTs: 240, lastTs: 240, bars: 1 },
    ])

    await engine.resumeSession(session)

    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, sessionId: session.id, sessionStatus: 'active' })
    expect(view.focusTime).toHaveBeenCalledWith(240)
    expect(engineMocks.fetchCalendar).toHaveBeenCalledWith('NQ', '1m', 0, 300)
    engine.destroy()
  })

  it('resolves a saved cursor without loading the entire multi-year calendar', async () => {
    const engine = new ReplayEngine()
    engineMocks.fetchSymbols.mockResolvedValue([{ ...apiData.symbol, ranges: { '1m': { from: 0, to: 2_000_000_000 } } }])
    await engine.registerChartView('clock', document.createElement('div'), adapter().value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.resumeSession({ id: 'bounded', name: '', symbol: 'NQ', tf: '1m', startTs: 60, cursorTs: 180,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 60, updatedAt: 180 })
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 180, sessionId: 'bounded' })
    expect(engineMocks.fetchCalendar.mock.calls[0][3]).toBeLessThan(31 * 86400)
    engine.destroy()
  })

  it('opens an evaluation without trades on the next available data timestamp', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    getEvalState().createEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 150, 'America/New_York')
    getEvalState().activateEvaluation()
    engineMocks.fetchCalendar.mockResolvedValueOnce([
      { date: '1970-01-01', firstTs: 0, lastTs: 120, bars: 3 },
      { date: '1970-01-02', firstTs: 240, lastTs: 240, bars: 1 },
    ])

    await engine.syncEvaluationSession()

    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, replayMode: 'active', replayStartTs: 150 })
    expect(view.focusTime).toHaveBeenCalledWith(240)
    expect(engineMocks.createSession).toHaveBeenCalledOnce()
    const accountId = getEvalState().accountId
    if (!accountId) throw new Error('Evaluation fixture did not create an account')
    expect(engineMocks.createSession).toHaveBeenCalledWith('NQ', '1m', 150, { kind: 'eval', initialBalanceCents: 10_000_000, name: `#${shortEvalAccountHash(accountId)}` })
    expect(engine.getSnapshot()).toMatchObject({ sessionId: 'session-1', sessionStatus: 'active' })
    expect(getEvalState().sessionId).toBe('session-1')
    engine.destroy()
  })

  it('opens a new evaluation without assigning account ownership to a symbol', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], null, '1970-01-01', 60, 'America/New_York')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    await engine.syncEvaluationSession()

    expect(getEvalState().instrument).toBeNull()
    expect(engineMocks.createSession).toHaveBeenCalledWith('NQ', '1m', 60, expect.objectContaining({ kind: 'eval' }))
    engine.destroy()
  })

  it('resumes an evaluation at the locked start date from its last exit cursor', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    getEvalState().createEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 60, 'America/New_York')
    getEvalState().activateEvaluation()
    useEvalStore.setState({ lastCursorTs: 180 })

    await engine.syncEvaluationSession()

    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 180, replayMode: 'active', replayStartTs: 60 })
    expect(view.resetView).toHaveBeenCalled()
    engine.stepBack()
    expect(engine.getSnapshot().cursorTs).toBe(180)
    engine.stepForward()
    expect(engine.getSnapshot().cursorTs).toBe(240)
    engine.destroy()
  })

  it('rebuilds an explicitly selected clock-symbol pane at the resumed evaluation cursor', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'NQ')
    getEvalState().createEvaluation(EVAL_PRESETS[0], null, '1970-01-01', 60, 'America/New_York')
    getEvalState().activateEvaluation()
    useEvalStore.setState({ lastCursorTs: 180 })
    view.setHistory.mockClear()

    await engine.syncEvaluationSession()

    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 180, replayMode: 'active' })
    expect(view.setHistory).toHaveBeenCalled()
    expect(view.setHistory.mock.calls.at(-1)?.[0].at(-1)).toEqual(expect.objectContaining({ time: 180 }))
    engine.destroy()
  })

  it('exits an active evaluation before activating a replay Session', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], null, '1970-01-01', 60, 'America/New_York')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.syncEvaluationSession()
    const session: ReplaySession = {
      id: 'replacement-session', name: '', symbol: 'NQ', tf: '1m', startTs: 0, cursorTs: 180,
      equityCents: 1_000_000, status: 'paused', kind: 'replay', config: {}, createdAt: 0, updatedAt: 180,
    }

    await engine.resumeSession(session)

    expect(getEvalState().phase).toBe('idle')
    expect(engine.getSnapshot()).toMatchObject({ sessionId: session.id, sessionStatus: 'active', replayMode: 'active', cursorTs: 180 })
    engine.destroy()
  })

  it('can play replay immediately after resuming a paused evaluation', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 60, 'America/New_York')
    const accountId = getEvalState().accountId
    if (!accountId) throw new Error('Evaluation fixture did not create an account')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.syncEvaluationSession()
    await engine.exitEvaluation()

    getEvalState().restoreAccount(accountId)
    getEvalState().activateEvaluation()
    await engine.syncEvaluationSession()
    engine.togglePlay()

    expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', status: 'ready', playing: true })
    engine.destroy()
  })

  it('honors a play click made while a paused evaluation is still resuming', async () => {
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 60, 'America/New_York')
    const accountId = getEvalState().accountId
    if (!accountId) throw new Error('Evaluation fixture did not create an account')
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.syncEvaluationSession()
    await engine.exitEvaluation()
    getEvalState().restoreAccount(accountId)
    getEvalState().activateEvaluation()

    const recovery = { release: null as (() => void) | null }
    engineMocks.fetchWorkspaceSnapshot.mockImplementationOnce(() => new Promise((resolve) => { recovery.release = () => resolve(null) }))
    const resume = engine.syncEvaluationSession()
    await vi.waitFor(() => expect(recovery.release).not.toBeNull())
    engine.togglePlay()
    recovery.release?.()
    await resume

    expect(engine.getSnapshot()).toMatchObject({ replayMode: 'active', status: 'ready', playing: true })
    engine.destroy()
  })

  // Regression: step-back used to call rebuildSimulation(), which built a
  // fresh engine and replayed bars without the user's orders — orders are
  // not derivable from bars. One press of the back button therefore emptied
  // the journal, the position and the equity, while the stored journal kept
  // them, and the two never agreed again.
  it('keeps trades that closed before the bar it steps back to', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(0)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    expect(engine.getSnapshot().fill?.position).not.toBeNull()
    engine.flatten()
    engine.stepForward()
    expect(engine.getSnapshot().fill?.trades).toHaveLength(1)
    const equityAtExit = engine.getSnapshot().fill?.equityCents

    engine.stepForward()
    expect(engine.getSnapshot().fill?.trades).toHaveLength(1)

    // Back onto the exit bar: the trade is still in the past, so it stays.
    engine.stepBack()
    const afterBack = engine.getSnapshot()
    expect(afterBack.fill?.trades).toHaveLength(1)
    expect(afterBack.stats.trades).toBe(1)
    expect(afterBack.fill?.equityCents).toBe(equityAtExit)
    expect(afterBack.error).toBeNull()
    engine.destroy()
  })

  it('unwinds the journal and tells the backend when it steps back past the exit', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    // Persisting a journal needs a session, so this selection opts in.
    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(0)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    engine.placeMarket('buy')
    view.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    engine.flatten()
    engine.stepForward()
    expect(engine.getSnapshot().fill?.trades).toHaveLength(1)
    await vi.waitFor(() => expect(engineMocks.putTrades).toHaveBeenCalledWith('session-1', expect.arrayContaining([expect.objectContaining({ realizedCents: expect.any(Number) })])), { timeout: 3_000 })

    // Rewind to before the fill: the trade has not happened yet, so both the
    // panel and the stored journal must drop it.
    engine.stepBack()
    engine.stepBack()
    expect(engine.getSnapshot().fill?.trades).toHaveLength(0)
    expect(engine.getSnapshot().fill?.position).toBeNull()
    await vi.waitFor(() => expect(engineMocks.putTrades).toHaveBeenLastCalledWith('session-1', []), { timeout: 3_000 })
    engine.destroy()
  })

  it('keeps a chart order as a draft until confirm and creates a contingent bracket', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    view.fireChartOrder('buy', 'limit', 100)
    expect(engine.getSnapshot().fill?.orders).toEqual([])
    expect(view.setOrderLines).toHaveBeenLastCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 'ticket-entry', stage: 'draft', label: 'Buy Limit', showControls: true }),
    ]))

    view.fireOrderAction({ type: 'quantity', qty: 2 })
    view.fireOrderAction({ type: 'toggle-take-profit' })
    view.fireOrderAction({ type: 'toggle-stop-loss' })
    view.fireOrderMove('ticket-take-profit', 110)
    view.fireOrderAction({ type: 'confirm' })

    expect(engine.getSnapshot().fill?.orders.map((order) => ({ role: order.role, qty: order.qty, active: order.active }))).toEqual([
      { role: 'entry', qty: 2, active: true },
      { role: 'stopLoss', qty: 2, active: false },
      { role: 'takeProfit', qty: 2, active: false },
    ])
    expect(view.setOrderLines).toHaveBeenLastCalledWith(expect.arrayContaining([
      expect.objectContaining({ stage: 'working', label: 'Buy Limit' }),
      expect.objectContaining({ stage: 'working', label: 'Take Profit' }),
      expect.objectContaining({ stage: 'working', label: 'Stop Loss' }),
    ]))

    engine.stepForward()
    expect(engine.getSnapshot().fill?.position?.qty).toBe(2)
    expect(engine.getSnapshot().fill?.orders.every((order) => order.active)).toBe(true)
    expect(view.setOrderLines).toHaveBeenLastCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 'position', stage: 'position', qty: 2, label: expect.stringContaining('USD') }),
      expect.objectContaining({ stage: 'working', label: 'Take Profit' }),
      expect.objectContaining({ stage: 'working', label: 'Stop Loss' }),
    ]))
    engine.destroy()
  })

  it('clears an invalid order notification after 20 seconds', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))

    view.fireChartOrder('buy', 'limit', 100)
    view.fireOrderAction({ type: 'toggle-stop-loss' })
    view.fireOrderMove('ticket-stop-loss', 101)
    vi.useFakeTimers()
    try {
      view.fireOrderAction({ type: 'confirm' })
      expect(engine.getSnapshot().error).toBe('Stop loss must be below the entry price')

      vi.advanceTimersByTime(19_999)
      expect(engine.getSnapshot().error).toBe('Stop loss must be below the entry price')
      vi.advanceTimersByTime(1)
      expect(engine.getSnapshot().error).toBeNull()
    } finally {
      engine.destroy()
      vi.useRealTimers()
    }
  })

  it('resets each pane to the selected cursor on forward and backward jumps without retaining stale studies', async () => {
    const engine = new ReplayEngine()
    const main = adapter(), peer = adapter()
    try {
      engineMocks.fetchSymbols.mockResolvedValue([apiData.symbol, { ...apiData.symbol, symbol: 'ES' }])
      await engine.registerChartView('main', document.createElement('div'), main.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await engine.registerChartView('peer', document.createElement('div'), peer.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'ES')
      await engine.seek(60)
      engine.addIndicator({ id: 'cursor-study', name: 'Cursor', version: 1, meta: { onMainPanel: true }, inputs: [] }, 'main')
      await vi.waitFor(() => expect(main.setIndicators.mock.lastCall?.[0]).toMatchObject([{ indicatorId: 'cursor-study' }]))
      main.setIndicators.mockClear()
      for (const at of [240, 120]) {
        await engine.seek(at)
        for (const pane of [main, peer]) {
          const [bars, options] = pane.setHistory.mock.lastCall!
          expect(bars.at(-1).time).toBe(at)
          expect(options).toMatchObject({ preserveViewport: false, resetView: true })
        }
        expect(main.setIndicators).toHaveBeenCalledWith([])
      }
    } finally { engine.destroy() }
  })

  it('drops a pan page still in flight on manual reset without moving the replay clock', async () => {
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const pane = adapter()
    try {
      await engine.registerChartView('main', document.createElement('div'), pane.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      await engine.seek(180)
      let finish!: () => void
      load.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ bars: displayBars, hasMore: true }) }))
      pane.setHistory.mockClear()
      pane.fireViewportDemand({ direction: 'before', anchorTs: 60 })
      engine.resetChartView('main')
      finish()
      await Promise.resolve()
      expect(pane.setHistory).not.toHaveBeenCalled()
      expect(pane.resetView).toHaveBeenCalled()
      expect(engine.getSnapshot()).toMatchObject({ cursorTs: 180, eagerState: 'ready' })
    } finally { engine.destroy() }
  })

  it('preserves the manual chart viewport when replay is stepped backward', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.stepForward()
    view.setHistory.mockClear()

    engine.stepBack()

    expect(view.setHistory).toHaveBeenLastCalledWith(expect.any(Array), { preserveViewport: true, resetView: false, timeframe: '1m' })
    engine.destroy()
  })

  it('starts replay on the first real raw bar inside a selected display candle', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1d', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const fetchedFrame: BarFrame = {
      count: 3,
      tickNum: 1,
      tickDen: 4,
      ts: new Uint32Array([900, 1_020, 1_080]),
      open: new Int32Array([400, 401, 402]),
      high: new Int32Array([404, 405, 406]),
      low: new Int32Array([396, 397, 398]),
      close: new Int32Array([402, 403, 404]),
      volume: new Uint32Array([10, 10, 10]),
    }
    engineMocks.fetchBarsAt.mockResolvedValueOnce(fetchedFrame)

    engine.beginReplaySelection({ createSession: true })
    view.fireReplayBarSelect(1_000)

    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 1_020, replayStartTs: 1_020 })
    expect(engineMocks.createSession).toHaveBeenLastCalledWith('NQ', '1d', 1_020, { kind: 'replay', initialBalanceCents: 1_000_000 })
    engine.destroy()
  })

  it('withholds a minute-only peer from chart, active quote and fills until the 5s clock closes its minute', async () => {
    const master = { ...apiData.symbol, ranges: { '5s': { from: 60, to: 120 }, '1m': { from: 60, to: 120 } } }
    const peer = { ...apiData.symbol, symbol: 'ES', ranges: { '1m': { from: 0, to: 240 } } }
    engineMocks.fetchSymbols.mockResolvedValue([master, peer])
    engineMocks.fetchBarsAt.mockImplementation(async symbol => symbol === 'ES' ? apiData.frame :
      { ...apiData.frame, ts: new Uint32Array([60, 65, 110, 115, 120]) })
    const load = vi.fn<ViewportDataClient['load']>().mockImplementation(async ({ maxTs }) => ({
      bars: displayBars.filter(b => b.time <= maxTs), hasMore: false,
    }))
    const engine = new ReplayEngine({ load })
    const pane = adapter()
    await engine.registerChartView('master', document.createElement('div'), adapter().value, '5s', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('peer', document.createElement('div'), pane.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'ES')
    engine.activateChartView('peer')
    await engine.seek(110)
    expect(pane.setHistory.mock.lastCall?.[0].map((bar: { time: number }) => bar.time)).toEqual([0])
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 110, lastBar: { ts: 0 }, fill: { lastTs: 0 } })
    engine.setStepTimeframe('5s')
    engine.stepForward()
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 115, lastBar: { ts: 60 }, fill: { lastTs: 60 } })
    expect(pane.pushBars.mock.lastCall?.[0]).toEqual([displayBars[1]])
    engine.stepForward()
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 120, lastBar: { ts: 60 }, fill: { lastTs: 60 } })
    engine.stepBack()
    engine.stepBack()
    expect(pane.setHistory.mock.lastCall?.[0].map((bar: { time: number }) => bar.time)).toEqual([0])
    expect(engine.getSnapshot().lastBar?.ts).toBe(0)
    engine.destroy()
  })

  it('hydrates a sparse large-timeframe startup with one bounded display page', async () => {
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1d', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    expect(load).toHaveBeenCalledWith(expect.objectContaining({
      visibleTimeframe: '1d', pageBars: 240, direction: 'before', maxTs: 0,
    }), expect.any(AbortSignal))
    const history = view.setHistory.mock.calls.at(-1)?.[0] as Array<{ time: number }>
    expect(history).toEqual([expect.objectContaining({ time: 0 })])
    engine.destroy()
  })

  it('changes one pane symbol without rebuilding sibling panes or the replay stream', async () => {
    const es: SymbolMeta = { ...apiData.symbol, symbol: 'ES', name: 'E-mini S&P' }
    engineMocks.fetchSymbols.mockResolvedValueOnce([apiData.symbol, es])
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const first = adapter()
    const sibling = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), sibling.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    first.setHistory.mockClear()
    sibling.setHistory.mockClear()

    await engine.setChartViewSymbol('pane-a', 'ES')

    expect(first.setSymbol).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'ES' }))
    expect(first.setHistory).toHaveBeenCalledOnce()
    expect(sibling.setSymbol).not.toHaveBeenCalled()
    expect(sibling.setHistory).not.toHaveBeenCalled()
    expect(engine.getSnapshot().symbol?.symbol).toBe('NQ')
    engine.destroy()
  })

  it('rewinds and advances an alternate-symbol pane on the shared replay cursor', async () => {
    const es: SymbolMeta = { ...apiData.symbol, symbol: 'ES', name: 'E-mini S&P' }
    engineMocks.fetchSymbols.mockResolvedValueOnce([apiData.symbol, es])
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const esView = adapter()
    const nqView = adapter()
    await engine.registerChartView('pane-es', document.createElement('div'), esView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-nq', document.createElement('div'), nqView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.seek(240)
    await engine.setChartViewSymbol('pane-es', 'ES')
    esView.setHistory.mockClear()
    esView.pushBars.mockClear()

    await engine.seek(120)

    const rewoundHistory = esView.setHistory.mock.calls.at(-1)?.[0] as Array<{ time: number }> | undefined
    expect(rewoundHistory?.every((bar) => bar.time <= 120)).toBe(true)
    engine.stepForward()
    expect(esView.pushBars.mock.calls.at(-1)?.[0]).toEqual([expect.objectContaining({ time: 180 })])
    engine.destroy()
  })

  it('routes evaluation trading to the active alternate-symbol pane', async () => {
    const es: SymbolMeta = { ...apiData.symbol, symbol: 'ES', name: 'E-mini S&P' }
    engineMocks.fetchSymbols.mockResolvedValueOnce([apiData.symbol, es])
    getEvalState().startEvaluation(EVAL_PRESETS[0], 'NQ', '1970-01-01', 0, 'America/New_York')
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const nqView = adapter()
    const esView = adapter()
    await engine.registerChartView('pane-nq', document.createElement('div'), nqView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-es', document.createElement('div'), esView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    expect(engine.getSnapshot().symbols.map((symbol) => symbol.symbol)).toContain('ES')
    await engine.setChartViewSymbol('pane-es', 'ES')
    expect(esView.setSymbol).toHaveBeenLastCalledWith(expect.objectContaining({ symbol: 'ES' }))
    engine.activateChartView('pane-es')
    expect(engine.getSnapshot().activeSymbol?.symbol).toBe('ES')
    expect(engine.getSnapshot().fill?.config.symbol).toBe('ES')

    engine.placeMarket('buy')
    esView.fireOrderAction({ type: 'confirm' })
    engine.stepForward()

    expect(engine.getSnapshot().fill?.config.symbol).toBe('ES')
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)

    engine.activateChartView('pane-nq')
    expect(engine.getSnapshot().fill?.config.symbol).toBe('NQ')
    expect(engine.getSnapshot().fill?.position).toBeNull()
    engine.placeMarket('buy')
    nqView.fireOrderAction({ type: 'confirm' })
    engine.stepForward()
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)

    engine.activateChartView('pane-es')
    expect(engine.getSnapshot().fill?.config.symbol).toBe('ES')
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)
    expect(engine.getSnapshot().evalFill).not.toBeNull()
    engine.destroy()
  })

  it('routes ordinary replay trading to the active alternate-symbol pane', async () => {
    const ym: SymbolMeta = { ...apiData.symbol, symbol: 'YM', name: 'Mini Dow' }
    engineMocks.fetchSymbols.mockResolvedValueOnce([apiData.symbol, ym])
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const nqView = adapter()
    const ymView = adapter()
    await engine.registerChartView('pane-nq', document.createElement('div'), nqView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'NQ')
    await engine.registerChartView('pane-ym', document.createElement('div'), ymView.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore(), 'YM')
    engine.activateChartView('pane-ym')
    engine.beginReplaySelection()
    ymView.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
    nqView.setOrderLines.mockClear()
    ymView.setOrderLines.mockClear()

    engine.placeMarket('buy')

    expect(engine.getSnapshot().activeSymbol?.symbol).toBe('YM')
    expect(engine.getSnapshot().fill?.config.symbol).toBe('YM')
    expect(nqView.setOrderLines).toHaveBeenLastCalledWith([])
    expect(ymView.setOrderLines).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'ticket-entry', kind: 'market', stage: 'draft', label: 'Buy Market' }),
    ])
    expect(engine.getSnapshot().fill?.orders).toEqual([])

    ymView.fireOrderAction({ type: 'confirm' })
    expect(engine.getSnapshot().fill?.orders).toEqual([
      expect.objectContaining({ role: 'entry', type: 'market', active: true, priceTicks: null }),
    ])

    engine.stepForward()
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)
    engine.stepBack()
    expect(engine.getSnapshot().fill?.position).toBeNull()
    expect(engine.getSnapshot().fill?.orders).toHaveLength(1)
    engine.stepForward()
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)
    engine.activateChartView('pane-nq')
    expect(engine.getSnapshot().fill?.config.symbol).toBe('NQ')
    expect(engine.getSnapshot().fill?.position).toBeNull()
    engine.activateChartView('pane-ym')
    expect(engine.getSnapshot().fill?.config.symbol).toBe('YM')
    expect(engine.getSnapshot().fill?.position?.qty).toBe(1)
    engine.destroy()
  })

  it('coalesces rapid timeframe requests to the latest value without rebuilding the chart shell', async () => {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    view.init.mockClear()
    view.setHistory.mockClear()
    engineMocks.fetchDrawings.mockClear()

    engine.requestChartViewTimeframe('pane-a', '5m')
    engine.requestChartViewTimeframe('pane-a', '15m')
    engine.requestChartViewTimeframe('pane-a', '1h')

    await vi.waitFor(() => expect(view.setHistory).toHaveBeenCalledTimes(1))
    expect(view.init).not.toHaveBeenCalled()
    expect(engine.getSnapshot().timeframe).toBe('1h')
    expect(engineMocks.fetchDrawings).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('aborts an in-flight timeframe page so an older response cannot overwrite the latest TF', async () => {
    const pending: Array<{
      timeframe: string
      signal: AbortSignal
      resolve: (page: { bars: typeof displayBars; hasMore: boolean }) => void
    }> = []
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    view.setHistory.mockClear()
    load.mockClear()
    load.mockImplementation((request, signal) => new Promise((resolve) => {
      pending.push({ timeframe: request.visibleTimeframe, signal, resolve })
    }))

    const first = engine.setChartViewTimeframe('pane-a', '5m')
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    const second = engine.setChartViewTimeframe('pane-a', '15m')
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    expect(pending[0]?.signal.aborted).toBe(true)
    pending[1]?.resolve({ bars: displayBars, hasMore: false })
    await second
    pending[0]?.resolve({ bars: displayBars, hasMore: false })
    await first

    expect(engine.getSnapshot().timeframe).toBe('15m')
    expect(view.setHistory).toHaveBeenCalledTimes(1)
    engine.destroy()
  })

  it('keeps the requested H1 candle and study interval when a seek cancels its first page', async () => {
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: [], hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    try {
      await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      engine.addIndicator({ id: 'cursor-study', name: 'Cursor', version: 1, meta: { onMainPanel: true }, inputs: [] })
      load.mockImplementationOnce((_, signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }))
      const change = engine.setChartViewTimeframe('pane-a', '1h')
      await engine.seek(180)
      await change
      expect(view.setHistory.mock.lastCall?.[1].timeframe).toBe('1h')
      expect(view.setHistory.mock.lastCall?.[0]).toHaveLength(1)
      await vi.waitFor(() => expect(engineMocks.runIndicator.mock.lastCall?.slice(0, 4)).toEqual(['NQ', '1h', 'cursor-study', 180]))
    } finally {
      engine.destroy()
    }
  })

  it('steps the fill engine once per raw bar while broadcasting to four panes', async () => {
    const engine = new ReplayEngine()
    const adapters = [adapter(), adapter(), adapter(), adapter()]
    for (let index = 0; index < adapters.length; index += 1) {
      await engine.registerChartView(`pane-${index + 1}`, document.createElement('div'), adapters[index].value, `${index + 1}m`, DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    }
    const before = engineMocks.stepCalls.mock.calls.length
    adapters.forEach(({ setTradeMarkers, setOrderLines }) => { setTradeMarkers.mockClear(); setOrderLines.mockClear() })
    engine.stepForward()
    expect(engineMocks.stepCalls.mock.calls.length - before).toBe(1)
    expect(adapters.every(({ pushBars }) => pushBars.mock.calls.length === 1)).toBe(true)
    expect(adapters.every(({ setTradeMarkers, setOrderLines }) => setTradeMarkers.mock.calls.length === 0 && setOrderLines.mock.calls.length === 0)).toBe(true)
    expect(engine.getSnapshot().cursorTs).toBe(60)
    engine.destroy()
  })

  it('wires crosshair and epoch viewport synchronization between registered panes', async () => {
    const engine = new ReplayEngine()
    const source = adapter()
    const target = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), source.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), target.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const viewport = { time: { from: 0, to: 240 } }

    source.fireCrosshairSync({ time: 120, price: 101.25 })
    source.fireViewportSync(viewport)

    expect(target.value.setCrosshairSync).toHaveBeenCalledWith({ time: 0, price: 101.25 })
    expect(target.value.setViewportSync).toHaveBeenCalledWith(viewport)
    expect(source.value.setCrosshairSync).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('gates crosshair and date-range broadcasts independently at the view handlers', async () => {
    const engine = new ReplayEngine()
    const source = adapter()
    const target = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), source.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), target.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const crosshair = { time: 120, price: 101.25 }
    const viewport = { time: { from: 0, to: 240 } }

    engine.setSyncFlags({ crosshair: false, dateRange: false, lockZoom: false })
    source.fireCrosshairSync(crosshair)
    source.fireViewportSync(viewport)
    expect(target.value.setCrosshairSync).not.toHaveBeenCalled()
    expect(target.value.setViewportSync).not.toHaveBeenCalled()

    engine.setSyncFlags({ crosshair: true, dateRange: false, lockZoom: false })
    source.fireCrosshairSync(crosshair)
    source.fireViewportSync(viewport)
    expect(target.value.setCrosshairSync).toHaveBeenCalledOnce()
    expect(target.value.setViewportSync).not.toHaveBeenCalled()

    engine.setSyncFlags({ crosshair: false, dateRange: true, lockZoom: false })
    source.fireCrosshairSync(crosshair)
    source.fireViewportSync(viewport)
    expect(target.value.setCrosshairSync).toHaveBeenCalledOnce()
    expect(target.value.setViewportSync).toHaveBeenCalledOnce()
    expect(target.value.setViewportSync).toHaveBeenLastCalledWith(viewport)

    const lockedViewport = { ...viewport, logicalSpan: 24 }
    engine.setSyncFlags({ crosshair: false, dateRange: true, lockZoom: true })
    source.fireViewportSync(lockedViewport)
    expect(target.value.setViewportSync).toHaveBeenLastCalledWith(lockedViewport)
    engine.destroy()
  })

  it('aligns sibling charts immediately when date-range sync is enabled', async () => {
    const engine = new ReplayEngine()
    const source = adapter()
    const target = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), source.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), target.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    source.visibleRange.mockReturnValue({ from: 120, to: 7_320 })

    engine.setSyncFlags({ crosshair: false, dateRange: false, lockZoom: false })
    engine.setSyncFlags({ crosshair: false, dateRange: true, lockZoom: false })

    expect(target.value.setViewportSync).toHaveBeenCalledOnce()
    expect(target.value.setViewportSync).toHaveBeenCalledWith({ time: { from: 120, to: 7_320 } })
    expect(source.value.setViewportSync).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('projects one symbol-level drawing document to every pane across timeframes', async () => {
    const drawing = { id: 'shared-1', type: 'trend-line', anchors: [{ time: 60, price: 100 }], style: {}, options: {} }
    const engine = new ReplayEngine()
    const first = adapter([drawing])
    const second = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), second.value, '15m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    second.loadDrawings.mockClear()
    first.fireDrawingChanged('shared-1')
    expect(second.loadDrawings).toHaveBeenCalledWith([drawing])
    engine.destroy()
  })

  it('restores the in-memory drawing document when a layout remounts a chart', async () => {
    const drawing = { id: 'layout-drawing', type: 'trend-line', anchors: [{ time: 60, price: 100 }], style: {}, options: {} }
    const engine = new ReplayEngine()
    const original = adapter([drawing])
    await engine.registerChartView('pane-a', document.createElement('div'), original.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    original.fireDrawingChanged('layout-drawing')
    const fetchCountBeforeRemount = engineMocks.fetchDrawings.mock.calls.length

    engine.unregisterChartView('pane-a', original.value)
    const restored = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), restored.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    expect(restored.loadDrawings).toHaveBeenLastCalledWith([drawing])
    expect(engineMocks.fetchDrawings).toHaveBeenCalledTimes(fetchCountBeforeRemount)
    engine.destroy()
  })

  it('never projects bars beyond the replay cursor across seek, rewind, and restored views', async () => {
    const engine = new ReplayEngine()
    const first = adapter()
    const second = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), first.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    await engine.registerChartView('pane-b', document.createElement('div'), second.value, '5m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    const expectHistoriesWithinCursor = (): void => {
      const cursor = engine.getSnapshot().cursorTs
      for (const view of [first, second]) {
        const history = view.setHistory.mock.calls.at(-1)?.[0] as Array<{ time: number }> | undefined
        expect(history?.every((bar) => bar.time <= cursor)).toBe(true)
      }
    }

    expectHistoriesWithinCursor()
    engine.stepForward()
    expect(first.pushBars.mock.calls.at(-1)?.[0].every((bar: { time: number }) => bar.time <= engine.getSnapshot().cursorTs)).toBe(true)
    await engine.seek(180)
    expectHistoriesWithinCursor()
    engine.stepBack()
    expectHistoriesWithinCursor()

    const restored = adapter()
    await engine.registerChartView('pane-restored', document.createElement('div'), restored.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    const restoredHistory = restored.setHistory.mock.calls.at(-1)?.[0] as Array<{ time: number }>
    expect(restoredHistory.every((bar) => bar.time <= engine.getSnapshot().cursorTs)).toBe(true)
    engine.destroy()
  })

  it('filters drawings created after the cursor while in replay mode', async () => {
    const known = { id: 'known', bucket: 'global:NQ', symbol: 'NQ', anchorTs: 0, createdAtCursor: 0, createdTf: '1m', payload: JSON.stringify({ id: 'known', type: 'trend-line', anchors: [], style: {}, options: {} }), deleted: false, updatedAt: 0 }
    const future = { ...known, id: 'future', createdAtCursor: 120, payload: JSON.stringify({ id: 'future', type: 'trend-line', anchors: [], style: {}, options: {} }) }
    engineMocks.fetchDrawings.mockImplementation(async (bucket: string) => bucket.startsWith('global:') ? [known, future] : [])
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())

    expect(view.loadDrawings.mock.calls.at(-1)?.[0].map((drawing: { id: string }) => drawing.id)).toEqual(['known'])
    engine.destroy()
  })

  it('loads a requested viewport page through the BE-ready client without revealing future bars', async () => {
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    load.mockClear()
    await engine.seek(180)
    view.setHistory.mockClear()

    view.fireViewportDemand({ direction: 'after', anchorTs: 60 })
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(view.setHistory).toHaveBeenCalled())

    const history = view.setHistory.mock.calls.at(-1)?.[0] as Array<{ time: number }>
    expect(history.every((bar) => bar.time <= 180)).toBe(true)
    expect(view.setHistory.mock.calls.at(-1)?.[1]).toEqual({ preserveViewport: true, timeframe: '1m' })
    engine.destroy()
  })

  it('does not request after the current forming weekly bucket while idle', async () => {
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1w', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    load.mockClear()
    const lastBar = engine.getSnapshot().lastBar
    if (!lastBar) throw new Error('expected replay cursor bar')
    const currentBucket = aggregateRange([lastBar], '1w', apiData.symbol, apiData.symbol.tickSize)[0]?.time ?? 0

    view.fireViewportDemand({ direction: 'after', anchorTs: currentBucket })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(load).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('aborts a stale viewport request when pan direction changes', async () => {
    const pending: Array<{ direction: ViewportDemand['direction']; signal: AbortSignal; resolve: (page: { bars: typeof displayBars; hasMore: boolean }) => void }> = []
    const load = vi.fn<ViewportDataClient['load']>().mockResolvedValue({ bars: displayBars, hasMore: false })
    const engine = new ReplayEngine({ load })
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    load.mockClear()
    load.mockImplementation((request, signal) => new Promise((resolve) => {
      pending.push({ direction: request.direction, signal, resolve })
    }))
    await engine.seek(180)
    view.setHistory.mockClear()

    view.fireViewportDemand({ direction: 'before', anchorTs: 60 })
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    view.fireViewportDemand({ direction: 'after', anchorTs: 60 })
    await vi.waitFor(() => expect(pending).toHaveLength(2))

    expect(pending[0]?.signal.aborted).toBe(true)
    pending[1]?.resolve({ bars: displayBars, hasMore: false })
    await vi.waitFor(() => expect(view.setHistory).toHaveBeenCalledTimes(1))
    pending[0]?.resolve({ bars: displayBars, hasMore: false })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(view.setHistory).toHaveBeenCalledTimes(1)
    engine.destroy()
  })
})

describe('ReplayEngine indicator playback cadence', () => {
  /**
   * Brings up a pane with an active replay session and one visible indicator,
   * on real timers, and leaves the caller free to switch to fake ones.
   */
  async function playableEngineWithIndicator() {
    const engine = new ReplayEngine()
    const view = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    engine.beginReplaySelection()
    // Not bar 0: refreshIndicatorGroup treats cursorTs <= 0 as "nothing to
    // compute yet" and would never issue a run.
    view.fireReplayBarSelect(120)
    await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
    await vi.waitFor(() => expect(engine.getSnapshot().cursorTs).toBeGreaterThan(0))
    engine.addIndicator({ id: 'cursor-study', name: 'Cursor Study', version: 1, meta: { onMainPanel: true }, inputs: [] })
    await vi.waitFor(() => expect(engineMocks.runIndicator).toHaveBeenCalled())
    // addIndicator's own run is a foreground one; let it settle so the tests
    // start from a quiet spinner and an empty controller map.
    await vi.waitFor(() => expect(engine.getSnapshot().indicatorLoading).toBe(false))
    return { engine, view }
  }

  it('plays one minute candle per 1x tick on a sparse 5s feed', async () => {
    const times = [0, 15, 30, 45, 60, 90, 120, 150, 180, 195, 210, 225, 600, 610, 660]
    const prices = Int32Array.from(times, (_, i) => 400 + i)
    engineMocks.fetchSymbols.mockResolvedValue([{ ...apiData.symbol, ranges: { '5s': { from: 0, to: 660 }, '1m': { from: 0, to: 660 } } }])
    engineMocks.fetchBarsAt.mockResolvedValue({ ...apiData.frame, count: times.length, ts: new Uint32Array(times),
      open: prices, high: prices, low: prices, close: prices, volume: new Uint32Array(times.length).fill(1) })
    const engine = new ReplayEngine()
    const view = adapter()
    try {
      await engine.registerChartView('pane-a', document.createElement('div'), view.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
      engine.beginReplaySelection()
      view.fireReplayBarSelect(0)
      await vi.waitFor(() => expect(engine.getSnapshot().replayMode).toBe('active'))
      expect(engine.getSnapshot().cursorTs).toBe(45)
      expect(view.setHistory.mock.calls.at(-1)?.[0].at(-1)).toMatchObject({ time: 0, close: 100.75, volume: 4 })
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
      const frames = startPlaybackFrames(engine)
      let previous = 0
      for (const time of [60, 120, 180, 600, 660]) {
        view.pushBars.mockClear()
        await frames(4)
        const samples = times.filter(t => t >= time && t < time + 60)
        const closeTs = samples.at(-1)!
        expect(engine.getSnapshot().cursorTs).toBe(closeTs)
        const newCandles = view.pushBars.mock.calls.flatMap(([bars]) => bars).filter(bar => bar.time > previous)
        expect(newCandles.map(bar => bar.time)).toEqual([time])
        expect(view.pushBars.mock.calls.flatMap(([bars]) => bars)).toHaveLength(1)
        expect(newCandles[0]).toMatchObject({ open: prices[times.indexOf(samples[0])] / 4, close: prices[times.indexOf(closeTs)] / 4, volume: samples.length })
        previous = time
      }
      engine.stepBack()
      expect(engine.getSnapshot().cursorTs).toBe(610)
    } finally {
      engine.destroy()
    }
  })

  it('does not catch up missed 1x ticks after a slow indicator', async () => {
    const times = Array.from({ length: 15 }, (_, i) => i * 60)
    const prices = new Int32Array(times.length).fill(400)
    engineMocks.fetchBarsAt.mockResolvedValue({ ...apiData.frame, count: times.length, ts: new Uint32Array(times),
      open: prices, high: prices, low: prices, close: prices, volume: new Uint32Array(times.length) })
    const { engine } = await playableEngineWithIndicator()
    try {
      let release!: (result: IndicatorRunResult) => void
      engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { release = resolve }))
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
      const frames = startPlaybackFrames(engine)
      await frames(16)
      expect(engine.getSnapshot().cursorTs).toBe(120)
      release({ draws: [], plots: [] })
      await vi.advanceTimersByTimeAsync(0)
      expect(engine.getSnapshot().cursorTs).toBe(180)
      await frames(3)
      expect(engine.getSnapshot().cursorTs).toBe(180)
      await frames(1)
      expect(engine.getSnapshot().cursorTs).toBe(240)
    } finally {
      engine.destroy()
    }
  })

  it('coalesces a slow frame into at most four due ticks without dropping intervening fills', async () => {
    const times = Array.from({ length: 30 }, (_, i) => i * 60)
    const prices = new Int32Array(times.length).fill(400)
    engineMocks.fetchBarsAt.mockResolvedValue({ ...apiData.frame, count: times.length, ts: new Uint32Array(times),
      open: prices, high: prices, low: prices, close: prices, volume: new Uint32Array(times.length) })
    const { engine, view } = await playableEngineWithIndicator()
    let release!: (result: IndicatorRunResult) => void
    engineMocks.runIndicator.mockClear().mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { release = resolve }))
    engineMocks.stepCalls.mockClear()
    view.pushBars.mockClear()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(12)
    expect(engineMocks.runIndicator.mock.calls.map(call => call[3])).toEqual([360])
    expect(engine.getSnapshot().cursorTs).toBe(120)
    release({ draws: [], plots: [] })
    await vi.advanceTimersByTimeAsync(0)
    await frames(1)
    expect(engineMocks.runIndicator.mock.calls.map(call => call[3])).toEqual([360, 600])
    expect(view.pushBars.mock.calls.flatMap(([bars]) => bars).map(bar => bar.time)).toEqual([180, 240, 300, 360, 420, 480, 540, 600])
    expect(engineMocks.stepCalls).toHaveBeenCalledTimes(8)
    engine.destroy()
  })

  it('reports the worker’s own deadline instead of fabricating an empty study or advancing', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    engineMocks.runIndicator.mockRejectedValueOnce(new Error('Local indicator worker timed out'))
    view.pushBars.mockClear()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(1)
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 120, playing: false, indicatorError: 'Playback paused: NQ 1m / Cursor Study: Local indicator worker timed out' })
    expect(view.pushBars).not.toHaveBeenCalled()
    engine.destroy()
  })

  function startPlaybackFrames(engine: ReplayEngine): (count: number) => Promise<void> {
    const callbacks: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.push(callback)
      return callbacks.length
    })
    engine.play()
    let now = performance.now()
    return async (count) => {
      for (let index = 0; index < count; index += 1) {
        const callback = callbacks.shift()
        if (!callback) throw new Error('Expected next replay frame')
        now += 250
        callback(now)
        await vi.advanceTimersByTimeAsync(250)
      }
    }
  }

  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })


  it('skips duplicate playback refreshes at the same cursor but refreshes after stepping forward', async () => {
    const { engine } = await playableEngineWithIndicator()

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engineMocks.runIndicator.mockClear()
    engine.play()
    await vi.advanceTimersByTimeAsync(600)

    expect(engineMocks.runIndicator).not.toHaveBeenCalled()

    engine.stepForward()
    await vi.advanceTimersByTimeAsync(0)

    expect(engineMocks.runIndicator).toHaveBeenCalledOnce()
    engine.destroy()
  })

  it('keeps the shared candle, fill and studies at the last completed target at 16x', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    engine.addIndicator({ id: 'slow-study', name: 'Slow Study', version: 1, meta: { onMainPanel: true }, inputs: [] })
    await vi.waitFor(() => expect(engine.getSnapshot().indicatorLoading).toBe(false))
    let release!: () => void
    engineMocks.runIndicator.mockImplementation(async (_symbol, _tf, id, at) => {
      if (id === 'slow-study') await new Promise<void>((resolve) => { release = resolve })
      return { draws: [], plots: [], legend: `${id}@${at}` }
    })
    view.pushBars.mockClear()
    view.setIndicators.mockClear()
    engineMocks.stepCalls.mockClear()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(3)
    expect(engine.getSnapshot().cursorTs).toBe(120)
    expect(view.pushBars).not.toHaveBeenCalled()
    expect(view.setIndicators).not.toHaveBeenCalled()
    expect(engineMocks.stepCalls).not.toHaveBeenCalled()
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getSnapshot().cursorTs).toBe(240)
    expect(view.pushBars.mock.calls.flatMap(([bars]) => bars).map(bar => bar.time)).toEqual([180, 240])
    expect(engineMocks.stepCalls).toHaveBeenCalledTimes(2)
    expect(view.setIndicators.mock.lastCall?.[0].map((study: { legend: string }) => study.legend)).toEqual(['cursor-study@240', 'slow-study@240'])
    engine.destroy()
  })

  it('releases the frame barrier when studies are hidden and discards a late success', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    let release!: (value: IndicatorRunResult) => void
    engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { release = resolve }))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(1)
    expect(engine.getSnapshot().cursorTs).toBe(120)
    engine.setIndicatorsHidden(true)
    await frames(1)
    expect(engine.getSnapshot().cursorTs).toBe(240)
    release({ draws: [], plots: [], legend: 'stale' })
    await vi.advanceTimersByTimeAsync(0)
    expect(view.setIndicators.mock.lastCall?.[0]).toEqual([])
    engine.destroy()
  })

  it('pauses at the synchronized cursor on a hung visible study and ignores its late result', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    let release!: (result: IndicatorRunResult) => void
    engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { release = resolve }))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(engine.getSnapshot()).toMatchObject({ playing: false, cursorTs: 120, indicatorError: expect.stringContaining('NQ 1m / Cursor Study') })
    view.pushBars.mockClear()
    view.setIndicators.mockClear()
    release({ draws: [], plots: [], legend: 'late' })
    await vi.advanceTimersByTimeAsync(0)
    expect(view.pushBars).not.toHaveBeenCalled()
    expect(view.setIndicators).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('discards a speculative batch across rewind and preserves a genuine no-feed result after resume', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    let release!: (result: IndicatorRunResult) => void
    const noFeed = { draws: [], plots: [], legend: 'No feed at this cursor · footprint' }
    engineMocks.runIndicator.mockResolvedValue(noFeed).mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { release = resolve }))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(1)
    await engine.seek(60)
    await vi.advanceTimersByTimeAsync(0)
    const resumed = startPlaybackFrames(engine)
    await resumed(1)
    expect(engine.getSnapshot()).toMatchObject({ playing: true, cursorTs: 240, indicatorError: null })
    expect(view.setIndicators.mock.lastCall?.[0]).toEqual([{ ...noFeed, indicatorId: 'cursor-study' }])
    view.setIndicators.mockClear()
    release({ draws: [], plots: [], legend: 'stale' })
    await vi.advanceTimersByTimeAsync(0)
    expect(view.setIndicators).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('does not publish a removed pane’s in-flight target into its replacement', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    let release!: (result: IndicatorRunResult) => void
    engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { release = resolve }))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(16)
    const frames = startPlaybackFrames(engine)
    await frames(1)
    engine.unregisterChartView('pane-a', view.value)
    const replacement = adapter()
    await engine.registerChartView('pane-a', document.createElement('div'), replacement.value, '1m', DEFAULT_CHART_PANE_SETTINGS, new HoverBarStore())
    replacement.setIndicators.mockClear()
    release({ draws: [], plots: [], legend: 'removed pane' })
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getSnapshot().cursorTs).toBe(120)
    expect(replacement.setIndicators.mock.calls.some(([results]) => results.some((r: IndicatorRunResult) => r.legend === 'removed pane'))).toBe(false)
    engine.destroy()
  })

  it('does not replace the source or clock with a late page from an older seek', async () => {
    const { engine } = await playableEngineWithIndicator()
    let release!: (page: BarFrame) => void
    engineMocks.fetchBarsAt.mockImplementationOnce(() => new Promise<BarFrame>(resolve => { release = resolve }))
    const older = engine.seek(600)
    await engine.seek(60)
    release({ ...apiData.frame, ts: new Uint32Array([480, 540, 600, 660, 720]) })
    await older
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 60, status: 'ready' })
    engine.stepForward()
    expect(engine.getSnapshot().cursorTs).toBe(120)
    engine.destroy()
  })

  it('keeps a staged cursor when prefetch appends to the same stream during a slow study', async () => {
    const { engine } = await playableEngineWithIndicator()
    let releasePage!: (frame: BarFrame) => void
    let releaseStudy!: (result: IndicatorRunResult) => void
    engineMocks.fetchBarsAt.mockImplementationOnce(() => new Promise<BarFrame>(resolve => { releasePage = resolve }))
    engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>(resolve => { releaseStudy = resolve }))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(4)
    const frames = startPlaybackFrames(engine)
    await frames(1)
    releasePage({ ...apiData.frame, ts: new Uint32Array([300, 360, 420, 480, 540]) })
    await vi.advanceTimersByTimeAsync(0)
    releaseStudy({ plots: [], draws: [], legend: 'cursor 180' })
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getSnapshot()).toMatchObject({ status: 'ready', playing: true, cursorTs: 180 })
    engine.destroy()
  })

  it('does not request an empty page on every tick or stay in buffering after a failed edge read', async () => {
    const { engine } = await playableEngineWithIndicator()
    engineMocks.fetchBarsAt.mockClear()
    engineMocks.fetchBarsAt.mockResolvedValueOnce({ ...apiData.frame, count: 0 }).mockRejectedValueOnce(new Error('offline'))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(4)
    const frames = startPlaybackFrames(engine)
    await frames(2)
    expect(engineMocks.fetchBarsAt).toHaveBeenCalledOnce()
    await frames(1)
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, status: 'ready', playing: false, error: 'offline' })
    engine.destroy()
  })

  it('keeps committed fills across a delayed source append and does not auto-resume after pause at the edge', async () => {
    const { engine, view } = await playableEngineWithIndicator()
    let release!: (page: BarFrame) => void
    engineMocks.fetchBarsAt.mockImplementationOnce(() => new Promise<BarFrame>(resolve => { release = resolve }))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.setSpeed(4)
    const frames = startPlaybackFrames(engine)
    await frames(3)
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, playing: false, status: 'buffering' })
    engine.pause()
    release({ ...apiData.frame, ts: new Uint32Array([240, 300, 360, 420, 480]) })
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.getSnapshot()).toMatchObject({ cursorTs: 240, playing: false, status: 'ready' })
    view.pushBars.mockClear()
    engine.stepForward()
    expect(engine.getSnapshot().cursorTs).toBe(300)
    expect(view.pushBars.mock.calls.flatMap(([bars]) => bars).map(bar => bar.time)).toEqual([300])
    engine.destroy()
  })

  it('skips playback ticks rather than aborting a run that has not finished', async () => {
    const { engine } = await playableEngineWithIndicator()
    // Drive one committed bar to start a real background refresh, then let a
    // later timer tick arrive while that refresh is unresolved.
    const signals: AbortSignal[] = []
    engineMocks.runIndicator.mockImplementation((...args: unknown[]) => {
      signals.push(args[5] as AbortSignal)
      return new Promise<IndicatorRunResult>(() => undefined)
    })

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engineMocks.runIndicator.mockClear()
    signals.length = 0
    const advanceFrames = startPlaybackFrames(engine)
    await advanceFrames(6)
    const afterFirstTick = engineMocks.runIndicator.mock.calls.length
    expect(afterFirstTick).toBe(1)
    await advanceFrames(2)

    expect(engineMocks.runIndicator.mock.calls.length).toBe(afterFirstTick)
    expect(signals.every((signal) => !signal.aborted)).toBe(true)
    engine.destroy()
  })

  it('does not blink the legend spinner for a background refresh', async () => {
    const { engine } = await playableEngineWithIndicator()
    expect(engine.getSnapshot().indicatorLoading).toBe(false)

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const advanceFrames = startPlaybackFrames(engine)
    await advanceFrames(6)
    expect(engineMocks.runIndicator).toHaveBeenCalled()
    expect(engine.getSnapshot().indicatorLoading).toBe(false)
    engine.destroy()
  })

  it('still shows the spinner for a user-initiated recalculate', async () => {
    const { engine } = await playableEngineWithIndicator()
    let resolveRun: (result: IndicatorRunResult) => void = () => undefined
    engineMocks.runIndicator.mockImplementationOnce(() => new Promise<IndicatorRunResult>((resolve) => { resolveRun = resolve }))

    engine.refreshIndicator('cursor-study')

    await vi.waitFor(() => expect(engine.getSnapshot().indicatorLoading).toBe(true))
    resolveRun({ draws: [], plots: [] })
    await vi.waitFor(() => expect(engine.getSnapshot().indicatorLoading).toBe(false))
    engine.destroy()
  })

  it('stops the playback refresh once paused', async () => {
    const { engine } = await playableEngineWithIndicator()

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    engine.play()
    await vi.advanceTimersByTimeAsync(600)
    engine.pause()
    // Let pause()'s own immediate refresh drain before counting.
    await vi.advanceTimersByTimeAsync(100)
    engineMocks.runIndicator.mockClear()

    await vi.advanceTimersByTimeAsync(3_000)

    expect(engineMocks.runIndicator).not.toHaveBeenCalled()
    engine.destroy()
  })

  it('aborts an in-flight background run when the user pauses', async () => {
    const { engine } = await playableEngineWithIndicator()
    const signals: AbortSignal[] = []
    engineMocks.runIndicator.mockImplementation((...args: unknown[]) => {
      signals.push(args[5] as AbortSignal)
      return new Promise<IndicatorRunResult>(() => undefined)
    })

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    signals.length = 0
    const advanceFrames = startPlaybackFrames(engine)
    await advanceFrames(6)
    expect(signals.length).toBe(1)
    const background = signals[0]

    engine.pause()
    await vi.advanceTimersByTimeAsync(100)

    expect(background.aborted).toBe(true)
    engine.destroy()
  })

})
