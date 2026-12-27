import { station, subscribeStation } from '../store/workstation'
import { loadExecutionModel } from '../fill-engine/execution-settings'
import { publishAlertBars } from './price-alerts'
import { executionMarker } from './marker-identity'
import { recordPlaybackFrame, recordStudyLatency } from './performance-monitor'
import { commitPause, pauseTarget } from './pause-rules'
import { useUiStore } from '../store/ui-store'
import { useSealedSessions } from '../components/sessions/session-library'
import { openResult } from './display-result'
import { challengeRoute, challengeAllows, checkChallengeOrder, saveChallenge, stepChallenge } from '../research/challenge-guard'
import type { DrawingToolDefinition, SerializedDrawing } from 'lightweight-charts-drawing'
import {
  createSession,
  fetchBarsAt,
  fetchCalendar,
  fetchDrawings,
  runIndicator,
  fetchSessions,
  fetchSymbols,
  fetchTrades,
  patchSession,
  putTrades,
  upsertDrawings,
} from '../api/client'
import type { ActiveIndicator, ClosedTrade, IndicatorDescriptor, IndicatorInputValue, PersistedDrawing, ReplaySession, SymbolMeta, Timeframe } from '../api/types'
import { calculationInputs, loadIndicatorInputs, mergeIndicatorInputs, onlyTextSizeChanged, saveIndicatorInputs, textSizePercent } from './indicator-input-settings'
import { DEFAULT_STUDY_TEMPLATE, studyTemplates } from './indicator-templates'
import { isRetiredIndicatorScript } from './retired-indicators'
import { DEFAULT_CHART_SYNC_FLAGS, type ChartSyncFlags, type ChartWorkspaceState } from '../chart-workspace/types'
import {
  amendOrder,
  cancelAllOrders,
  cancelOrder,
  createFillEngine,
  flattenPosition,
  placeBracket,
  placeEntryBracket,
  reversePosition,
  stepFillEngine,
} from '../fill-engine/engine'
import type { TradeStats } from '../fill-engine/stats'
import { identifyExecutions, journalStats, SessionJournal } from './session-journal'
import { recoverJournal, recoveryFills } from './recovery-journal'
import { migrateTemporaryReviews } from '../store/review-store'
import type { Bar1m, EngineTrade, FillEngineState, OrderSide, OrderType } from '../fill-engine/types'
import { getEvalState, isEvalActive, type EvalFillState } from '../store/eval-store'
import { executionCostFor } from '../store/workspace-settings-store'
import { BarSource } from './bar-source'
import { PendingReads } from './pending-reads'
import { warmIndicatorFlow } from './local-indicator-engine'
import { closedMinute, supportsLocalFlow } from './truevision/feed-flow'
import { aggregateRange } from './aggregate'
import { isEvent, takeFrames } from '../research/timeline'
import { REPLAY_STEP_TIMEFRAMES, parseTimeframe, timeframeSeconds, type ReplayStepTimeframe } from './timeframe'
import { restoreReplayIndicators, restoreReplayIndicatorsByView, restoreReplayRuntime, runtimeSymbols, serializeReplayRuntime, shortReplaySessionHash } from './session-state'
import {
  captureChartWorkspaceState,
  compareSnapshotRank,
  fetchRemoteWorkspaceSnapshot,
  loadSessionWorkspaceSnapshot,
  restoreChartWorkspaceState,
  saveSessionWorkspaceSnapshot,
  syncWorkspaceSnapshot,
  type SessionSnapshotOwner,
  type SessionWorkspaceSnapshot,
} from './session-workspace-snapshot'
import { pruneSymbolCache } from './symbol-cache'
import { publishIndicatorReadouts } from './indicator-readouts'
import type { ChartAdapter, ChartCursorMode, EconomicEventMarker, IndicatorRenderResult, OrderLine, OrderLineAction, ReplaySelectionState, TradeConnection, TradeMarker, ViewportDemand } from './chart-adapter'
import type { ChartPaneSettings } from './chart-settings-store'
import { shortEvalAccountHash } from '../eval/rules'
import { ChartViewController, type CursorChartHistory } from './chart-view-controller'
import { ChartViewRegistry } from './chart-view-registry'
import type { DrawingAppearance, DrawingAppearancePatch } from './drawing-appearance'
import { drawingStyleFor } from '../chart-workspace/drawing-styles'
import { mergePaneDrawings, notifyDrawingObjects, paneDrawings, recoverObjectFrames, snapshotDrawings } from './drawing-objects'
import type { HoverBarStore } from './hover-bar-store'
import { DEFAULT_MARKET_SESSION, type MarketSession } from './market-session'
import { nearestDataTimestamp, type NearestDataDirection } from './nearest-data'
import {
  createOrderTicketDraft,
  editOrderTicketDraft,
  setOrderTicketPrice,
  setOrderTicketQuantity,
  toggleOrderTicketProtection,
  validateOrderTicket,
  type OrderTicketDraft,
  type OrderTicketRole,
} from './order-ticket'
import {
  BoundedBarCache,
  HttpViewportDataClient,
  MAX_VIEWPORT_RAW_BARS,
  VIEWPORT_PAGE_BARS,
  type ViewportDataClient,
} from './viewport-data'

export const SPEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const
export const STEP_TIMEFRAMES = REPLAY_STEP_TIMEFRAMES
export type { ReplayStepTimeframe } from './timeframe'

function replayBaseTimeframe(symbol: SymbolMeta): Timeframe {
  return symbol.ranges['5s'] ? '5s' : '1m'
}

// Chừa hơn ngưỡng prefetch 2.000 mẫu, nhưng không chặn seek để tải trước 10.000 mẫu.
function initialAhead(symbol: SymbolMeta): number {
  return symbol.marketSource === 'unified' ? 2500 : SOURCE_PREFETCH_PAGE_BARS
}

function outsideHistory(symbol: SymbolMeta, timestamp: number): boolean {
  const range = symbol.ranges[replayBaseTimeframe(symbol)]
  return !range || timestamp < range.from || timestamp > range.to
}

// The minute dataset contains a whole minute, including trades a 5s replay
// has not reached. Complete that one minute from elapsed raw bars instead.
function chartHistoryCutoff(timeframe: Timeframe, symbol: SymbolMeta, cursorTs: number): number {
  return !timeframe.endsWith('s') && symbol.ranges['5s'] ? Math.floor(cursorTs / 60) * 60 - 1 : cursorTs
}

const TIMEFRAME_SWITCH_SETTLE_MS = 48
// Each completed study renews this budget; let the worker's own 10s deadline report first.
const PLAYBACK_STUDY_IDLE_MS = 15_000
const MAX_DUE_PLAYBACK_TICKS = 4
const REPLAY_STARTING_EQUITY_CENTS = 1_000_000
const MAX_REPLAY_CONTRACTS = 1_000
const TRANSIENT_ERROR_TIMEOUT_MS = 20_000
const HOME_REMOTE_SYNC_INTERVAL_MS = 5_000
const FRAME_SAMPLE_WINDOW = 120
const MAX_FILL_SNAPSHOTS = MAX_VIEWPORT_RAW_BARS
const EMPTY_STATS: TradeStats = { trades: 0, winRate: 0, netCents: 0, expectancyCents: 0, averageR: null, profitFactor: null }

export interface FrameMetrics { p50: number; p95: number; max: number; samples: number }
export type ReplayStatus = 'idle' | 'loading' | 'seeking' | 'ready' | 'buffering' | 'error'
export type ReplayMode = 'inactive' | 'selecting' | 'active'
export type DrawingMode = 'analysis' | 'replay'

export interface ReplaySelectionOptions {
  createSession?: boolean
  sessionName?: string
}

export interface ReplaySnapshot {
  status: ReplayStatus
  error: string | null
  symbols: SymbolMeta[]
  symbol: SymbolMeta | null
  activeSymbol?: SymbolMeta | null
  timeframe: Timeframe
  cursorTs: number
  replayMode: ReplayMode
  replayStartTs: number | null
  playing: boolean
  speed: number
  stepTimeframe: ReplayStepTimeframe
  qty: number
  eagerState: 'idle' | 'loading' | 'ready' | 'disabled' | 'error'
  viewportCachedBars: number
  sessionId: string | null
  /** Display name of the current replay session; evaluations read their name from the eval store. */
  sessionName: string | null
  sessionStatus: ReplaySession['status'] | null
  fill: FillEngineState | null
  /** Account-wide fill totals across every symbol during an evaluation. */
  evalFill: EvalFillState | null
  stats: TradeStats
  journal?: EngineTrade[]
  /** Changes when a saved workspace replaces the journal, even for the same owner. */
  journalRestoreCount?: number
  sessionEquityCents?: number
  frameMetrics: FrameMetrics
  lastBar: Bar1m | null
  drawingMode: DrawingMode
  cursorMode: ChartCursorMode
  activeDrawingTool: string | null
  selectedDrawing: DrawingAppearance | null
  drawingInspectorOpen: boolean
  keepDrawing: boolean
  drawingsLocked: boolean
  drawingsHidden: boolean
  indicatorsHidden: boolean
  areaZoomSelecting: boolean
  areaZoomed: boolean
  persistencePending: boolean
  activeViewId: string | null
  indicators: ActiveIndicator[]
  indicatorsByView: Record<string, ActiveIndicator[]>
  indicatorLoading: boolean
  indicatorError: string | null
}

const initialSnapshot: ReplaySnapshot = {
  status: 'idle', error: null, symbols: [], symbol: null, activeSymbol: null, timeframe: '1m', cursorTs: 0,
  replayMode: 'inactive', replayStartTs: null, playing: false, speed: 1, stepTimeframe: '1m', qty: 1, eagerState: 'idle', viewportCachedBars: 0, sessionId: null, sessionName: null, sessionStatus: null, fill: null, evalFill: null,
  stats: EMPTY_STATS, frameMetrics: { p50: 0, p95: 0, max: 0, samples: 0 }, lastBar: null,
  drawingMode: 'replay', cursorMode: 'cross', activeDrawingTool: null, selectedDrawing: null, drawingInspectorOpen: false,
  keepDrawing: false, drawingsLocked: false, drawingsHidden: false, indicatorsHidden: false, areaZoomSelecting: false, areaZoomed: false,
  persistencePending: false,
  activeViewId: null,
  indicators: [], indicatorsByView: {}, indicatorLoading: false, indicatorError: null,
}

const SOURCE_PREFETCH_REMAINING_BARS = 2_000
const SOURCE_PREFETCH_PAGE_BARS = 10_000

interface DrawingDocument {
  buckets: Map<string, string>
  previousIds: Set<string>
  createdTimeframes: Map<string, Timeframe>
  drawings: SerializedDrawing[]
}

interface DataTimestampResolution {
  timestamp: number
  calendarAvailable: boolean
}

export class ReplayEngine {
  private views = new ChartViewRegistry()
  /** Internal feed that advances the shared cursor; it has no chart/data ownership priority. */
  private source: BarSource | null = null
  /** Every other visible symbol is a first-class peer with its own independently extended feed. */
  private peerSources = new Map<string, BarSource>()
  private peerPrefetchControllers = new Map<string, AbortController>()
  private peerPrefetchPromises = new Map<string, Promise<void>>()
  private peerPrefetchFailures = new Set<string>()
  private sourcePrefetchController: AbortController | null = null
  private sourcePrefetchPromise: Promise<void> | null = null
  private failedPrefetchSource: BarSource | null = null
  private resumeAfterSourcePrefetch = false
  private seekController: AbortController | null = null
  private waitingForPeerData = false
  private resumeAfterPeerPrefetch = false
  private playRequestedWhileEvaluationResumes = false
  /** Independent execution state per market, with the active pane selecting which one is projected. */
  private symbolFills = new Map<string, FillEngineState>()
  private snapshot: ReplaySnapshot = initialSnapshot
  private listeners = new Set<() => void>()
  private cursorIndex = 0
  private startIndex = 0
  private bootstrapPromise: Promise<void> | null = null
  // undefined: chưa đọc Home; null: đã đọc, không có snapshot.
  private bootstrapHome?: SessionWorkspaceSnapshot | null
  private animationFrame = 0
  private lastFrameAt = 0
  private firstPlaybackFrame = true
  private accumulator = 0
  private lastEmitAt = 0
  private frameSamples = new Float64Array(FRAME_SAMPLE_WINDOW)
  private frameSortScratch = new Float64Array(FRAME_SAMPLE_WINDOW)
  private frameSampleCount = 0
  private frameSampleCursor = 0
  private frameMetricsStale = false
  private viewportCache = new BoundedBarCache()
  private viewportRequests = new Map<string, { demand: ViewportDemand; controller: AbortController }>()
  private readonly viewportClient: ViewportDataClient
  private readonly cursorPages = new PendingReads<CursorChartHistory>()
  private readonly peerPages = new PendingReads<BarSource>()
  private readonly minuteOnlySymbols = new Set<string>()
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private drawingTimer: ReturnType<typeof setTimeout> | null = null
  private transientErrorTimer: ReturnType<typeof setTimeout> | null = null
  private pendingDrawingViewId: string | null = null
  private drawingDocuments = new Map<string, DrawingDocument>()
  private pendingWorkspaceRestore: SessionWorkspaceSnapshot | null = null
  private homeSaveTimer: ReturnType<typeof setTimeout> | null = null
  private homeRemoteSyncTimer: ReturnType<typeof setTimeout> | null = null
  private lastHomeRemoteSyncAt = 0
  private homeRestorePromise: Promise<void> | null = null
  private homeRestoreChecked = false
  private homeReady = false
  private homePreview = false
  private homeRestoring = false
  private homeDestroyed = false
  private homeRecovery: SessionWorkspaceSnapshot | null = null
  private syncingDrawings = false
  /**
   * Fill-engine state as of each replay bar index, so stepping the cursor
   * back can restore the simulation exactly.
   *
   * Previously step-back called rebuildSimulation(), which built a *fresh*
   * engine and replayed bars — but not the user's orders, which are not
   * derivable from bars. One press of the back button therefore wiped the
   * journal, position and equity while the stored journal kept them.
   *
   * Snapshots are nearly free: the fill engine is fully immutable, so every
   * entry shares its orders/trades arrays with its neighbours until one of
   * them actually changes.
   *
   * Invariant pruneFillSnapshots relies on: every `.set()` call site either
   * (a) writes at the *current* cursorIndex — updating an already-present
   * key's value in place, which never moves it in iteration order — or
   * (b) follows a `.clear()` that resets the map to that one entry, or
   * (c) is advance()'s forward walk, which only ever increases cursorIndex
   * one bar at a time. So the map's iteration order (insertion order, per
   * the Map spec) is always ascending by key — the oldest surviving entry is
   * always first.
   */
  private fillSnapshots = new Map<number, Map<string, FillEngineState>>()
  /** Last journal handed to the backend, by reference — the engine's immutability makes identity a valid "unchanged" test. */
  private persistedTrades: FillEngineState['trades'] | null = null
  /** Saved session journal retained for spoiler-safe chart projection after replay seek resets the fill engine. */
  private retainedSessionTrades: readonly EngineTrade[] = []
  private projectedOrders: FillEngineState['orders'] | null = null
  private projectedTrades: FillEngineState['trades'] | null = null
  private readonly journal = new SessionJournal()
  private writes: Promise<void> = Promise.resolve()
  private persistedOwner: string | null = null
  private checkpointId?: string
  private branchStart: number | null = null
  private projectedRisk: number | null = null
  // Highest cursor left by a backward move, even if no timer saw the advance.
  private rewindFromTs: number | undefined
  private projectedHistory: readonly EngineTrade[] | null = null
  private projectedThrough = -1
  private nextRetainedExit = Infinity
  private projectedTradeSymbol: string | null = null
  private projectedPositionQty: number | null = null
  private projectedPositionPrice: number | null = null
  private projectedUnrealizedCents: number | null = null
  private projectedOrderDraft: OrderTicketDraft | null = null
  /**
   * Cached markers/connections from the last trade-set rebuild, reused
   * as-is whenever only unrealized P&L moved (see syncChartTradingState) —
   * rebuilding these is O(closed trades), while a position's unrealized P&L
   * changes on nearly every replay bar.
   */
  private projectedMarkers: TradeMarker[] = []
  private projectedConnections: TradeConnection[] = []
  /** Reused across calls: a NumberFormat for the same decimal count is the same formatter. */
  private priceFormatterCache: { decimals: number; formatter: Intl.NumberFormat } | null = null
  private orderDraft: OrderTicketDraft | null = null
  private drawingClipboard: SerializedDrawing | null = null
  private pendingTimeframeSwitches = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly requestedTimeframes = new Map<string, Timeframe>()
  private timeframeControllers = new Map<string, AbortController>()
  private createSessionOnSelection = false
  private sessionNameOnSelection: string | null = null
  private marketSession: MarketSession = DEFAULT_MARKET_SESSION
  private syncFlags: ChartSyncFlags = { ...DEFAULT_CHART_SYNC_FLAGS }
  private economicEventMarkers: EconomicEventMarker[] = []
  private indicatorResults = new Map<string, Map<string, IndicatorRenderResult>>()
  /** The (symbol, timeframe, cursor) each view's current indicatorResults entry was computed for — see indicatorResultsAreStale. */
  private indicatorResultCursors = new Map<string, { cursorTs: number; symbol: string; timeframe: Timeframe }>()
  private indicatorControllers = new Map<string, AbortController>()
  private indicatorRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private playbackBatch: AbortController | null = null
  private indicatorForegroundRuns = 0
  private viewIndicators = new Map<string, ActiveIndicator[]>()
  private viewIndicatorVisibilityBeforeHide = new Map<string, Map<string, boolean>>()
  // Only a pane without a native 5s replay feed needs periodic server refresh.
  private secondsPaneRefreshTimer: ReturnType<typeof setInterval> | null = null

  private stopPresentation?: () => void

  hasTradingRisk(): boolean {
    return !!this.orderDraft || !!this.snapshot.fill?.position || !!this.snapshot.fill?.orders.length ||
      this.hasPendingOrders()
  }

  private hasPendingOrders(): boolean {
    for (const fill of this.symbolFills.values()) if (fill.position || fill.orders.length) return true
    return false
  }

  constructor(viewportClient: ViewportDataClient = new HttpViewportDataClient()) {
    this.viewportClient = viewportClient
    window.addEventListener('pagehide', this.handlePageHide)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getSnapshot = (): ReplaySnapshot => this.snapshot
  // Chart line edits can change the draft without replacing the replay snapshot.
  getOrderDraft = (): Readonly<OrderTicketDraft> | null => this.orderDraft

  /** Called after bridge registration and layout commits, not during render. */
  workspaceChanged(): void {
    void this.restoreHomeWorkspace()
    this.scheduleHomeSave()
  }

  async restoreHomeWorkspace(): Promise<void> {
    if (challengeRoute) return
    if (this.homeDestroyed || this.homeReady || this.currentSnapshotOwner() || isEvalActive()) return
    if (this.homeRestorePromise) return this.homeRestorePromise
    if (!captureChartWorkspaceState() || this.snapshot.status !== 'ready') return
    const restore = this.restoreHomeWhenReady()
    this.homeRestorePromise = restore
    try {
      await restore
    } catch (error) {
      this.homeRestoring = false
      const detail = error instanceof Error ? error.message : 'unknown error'
      this.setSnapshot({ error: `Home workspace could not be restored: ${detail}` }, true)
    } finally {
      this.homeRestorePromise = null
    }
  }

  private async restoreHomeWhenReady(): Promise<void> {
    if (!this.homeRestoreChecked) {
      this.homeRestoring = true
      this.homeRecovery = this.bootstrapHome !== undefined
        ? this.bootstrapHome
        : await this.resolveWorkspaceRecoveryPoint({ kind: 'home', id: 'home' })
      this.homeRestoreChecked = true
      if (this.homeDestroyed || this.currentSnapshotOwner() || isEvalActive()) {
        this.homeRestoring = false
        return
      }
      if (this.homeRecovery) this.prepareWorkspaceRestore(this.homeRecovery)
    }
    const saved = this.homeRecovery
    const layout = captureChartWorkspaceState()
    if (!layout) return
    if (saved && !this.homeLayoutReady(layout, saved)) return
    if (!saved && !this.homeLayoutReady(layout)) return
    if (!saved) {
      this.homeReady = true
      this.homeRestoring = false
      this.scheduleHomeSave()
      return
    }
    const symbol = this.snapshot.symbols.find((item) => item.symbol === saved.symbol)
    if (!symbol) throw new Error(`Saved Home symbol ${saved.symbol} is unavailable`)
    const initialTimestamp = saved.replayMode === 'active'
      ? saved.replayStartTs ?? saved.cursorTs
      : saved.cursorTs
    this.homePreview = outsideHistory(symbol, initialTimestamp) || outsideHistory(symbol, saved.cursorTs)
    // Chỉ bỏ lần tải thứ hai khi các pane đã sẵn sàng tại đúng nến Home ban đầu.
    const loadedAtBoot = this.bootstrapHome === saved && this.snapshot.status === 'ready'
      && this.snapshot.symbol === symbol && this.snapshot.cursorTs === saved.cursorTs
    this.bootstrapHome = undefined
    if (!loadedAtBoot) await this.loadSymbol(symbol, saved.cursorTs)
    if (this.homeDestroyed || this.currentSnapshotOwner() || isEvalActive()) {
      this.homeRestoring = false
      return
    }
    // Không phát lại thao tác chọn nến: nó làm tròn đến cuối phút và tải lại ngày bắt đầu.
    this.homePreview ||= this.snapshot.cursorTs !== saved.cursorTs
    if (!this.homePreview && saved.replayMode === 'active') {
      this.setSnapshot({ replayMode: 'active', replayStartTs: initialTimestamp }, true)
      this.views.setReplaySelection({ mode: 'active', timestamp: initialTimestamp })
    }
    this.activateChartView(saved.layout.activePaneId)
    this.setSnapshot({ playing: false }, true)
    if (this.snapshot.status !== 'ready') return
    this.restoreWorkspaceRuntime(saved)
    await this.refreshIndicators()
    if (this.homePreview) {
      this.setSnapshot({ error: 'Saved Home time is outside the available bars. Preview only: Home autosave is off. Reopen with data covering the saved time.' }, true)
    }
    this.homeReady = true
    this.homeRestoring = false
    this.emitSnapshot(true)
  }

  private homeLayoutReady(layout: ChartWorkspaceState, saved?: SessionWorkspaceSnapshot): boolean {
    const expectedPanes = saved?.layout.panes ?? layout.panes
    if (Object.keys(expectedPanes).length !== Object.keys(layout.panes).length) return false
    return Object.entries(expectedPanes).every(([id, pane]) => {
      const currentPane = layout.panes[id]
      const view = this.views.get(id)
      const expectedSymbol = pane.symbol ?? saved?.symbol ?? this.snapshot.symbol?.symbol
      return currentPane?.symbol === pane.symbol
        && currentPane.timeframe === pane.timeframe
        && view?.isInitialized() === true
        && view.timeframe === pane.timeframe
        && view.symbol()?.symbol === expectedSymbol
    })
  }

  private async returnToHomeWorkspace(): Promise<void> {
    this.bootstrapHome = undefined
    this.homeReady = false
    this.homeRestoring = false
    const pendingRestore = this.homeRestorePromise
    if (pendingRestore) await pendingRestore
    await this.restoreHomeWorkspace()
  }

  private scheduleHomeSave(): void {
    if (!this.homeReady || this.homePreview || this.homeRestoring || this.homeDestroyed || this.homeSaveTimer !== null
      || this.currentSnapshotOwner() || isEvalActive() || this.snapshot.status !== 'ready'
      || this.snapshot.replayMode === 'selecting') return
    this.homeSaveTimer = setTimeout(() => {
      this.homeSaveTimer = null
      this.flushHomeSave()
    }, 1_000)
  }

  private flushHomeSave(forceRemote = false): void {
    if (challengeRoute) return
    if (this.homeSaveTimer !== null) {
      clearTimeout(this.homeSaveTimer)
      this.homeSaveTimer = null
    }
    if (!this.homeReady || this.homePreview || this.homeRestoring || this.currentSnapshotOwner() || isEvalActive()
      || this.snapshot.status !== 'ready' || this.snapshot.replayMode === 'selecting') return
    this.saveWorkspaceRecoveryPoint({ kind: 'home', id: 'home' }, 'home-autosave', undefined, forceRemote)
  }

  private syncHomeWorkspaceSnapshot(snapshot: SessionWorkspaceSnapshot, force: boolean): void {
    const now = Date.now()
    if (force || now - this.lastHomeRemoteSyncAt >= HOME_REMOTE_SYNC_INTERVAL_MS) {
      if (this.homeRemoteSyncTimer !== null) {
        clearTimeout(this.homeRemoteSyncTimer)
        this.homeRemoteSyncTimer = null
      }
      this.lastHomeRemoteSyncAt = now
      syncWorkspaceSnapshot(snapshot)
      return
    }
    if (this.homeRemoteSyncTimer !== null) return
    this.homeRemoteSyncTimer = setTimeout(() => {
      this.homeRemoteSyncTimer = null
      const latest = this.homeRecovery
      if (!latest) return
      this.lastHomeRemoteSyncAt = Date.now()
      syncWorkspaceSnapshot(latest)
    }, HOME_REMOTE_SYNC_INTERVAL_MS - (now - this.lastHomeRemoteSyncAt))
  }


  async registerChartView(id: string, element: HTMLElement, adapter: ChartAdapter, timeframe: Timeframe, settings: ChartPaneSettings, hoverStore: HoverBarStore, symbolCode?: string): Promise<void> {
    if (!this.stopPresentation) {
      const repaint = () => this.syncChartTradingState(true)
      let previous = station()
      const display = subscribeStation(() => {
        const next = station()
        if (previous.privacy !== next.privacy || previous.hideResults !== next.hideResults) repaint()
        previous = next
      })
      const blind = useUiStore.subscribe((ui, prev) => { if (ui.blindReplay !== prev.blindReplay) repaint() })
      const seal = useSealedSessions.subscribe(repaint)
      this.stopPresentation = () => { display(); blind(); seal() }
    }
    if (this.snapshot.playing) this.pause()
    const view = new ChartViewController({ id, element, adapter, timeframe, settings, marketSession: this.marketSession, hoverStore, followsReplaySymbol: !symbolCode })
    const isCurrentView = (): boolean => this.views.get(id) === view
    if (!this.viewIndicators.has(id) && this.viewIndicators.has('__default__')) {
      this.viewIndicators.set(id, this.viewIndicators.get('__default__') ?? [])
      this.viewIndicators.delete('__default__')
      const beforeHide = this.viewIndicatorVisibilityBeforeHide.get('__default__')
      if (beforeHide) {
        this.viewIndicatorVisibilityBeforeHide.set(id, beforeHide)
        this.viewIndicatorVisibilityBeforeHide.delete('__default__')
      }
    }
    this.views.register(view)
    this.syncIndicatorSnapshot(true, false)
    adapter.setKeepDrawing(this.snapshot.keepDrawing)
    adapter.setAllDrawingsLocked(this.snapshot.drawingsLocked)
    adapter.setDrawingsHidden(this.snapshot.drawingsHidden)
    adapter.setCursorMode(this.snapshot.cursorMode)
    this.bindView(view)
    if (!this.bootstrapPromise && this.snapshot.symbols.length === 0) this.bootstrapPromise = this.bootstrap()
    if (this.bootstrapPromise) await this.bootstrapPromise
    if (!isCurrentView()) return
    const symbol = this.snapshot.symbol
    if (symbol && this.source && !view.isInitialized()) {
      await view.initialize(symbol)
      if (!isCurrentView()) return
      const loadedAt = this.snapshot.cursorTs
      const raw = this.rawHistory()
      const displayBars = !symbolCode || symbolCode === symbol.symbol
        ? await this.loadInitialDisplayHistory(view.id, view.timeframe, symbol, raw) : undefined
      if (!isCurrentView() || this.snapshot.symbol !== symbol || view.symbol() !== symbol) return
      const unchanged = this.snapshot.cursorTs === loadedAt
      view.rebuild(unchanged ? raw : this.rawHistory(), symbol, false, this.snapshot.cursorTs >= loadedAt ? displayBars : undefined)
      view.setReplaySelection(this.currentReplaySelectionState())
      view.syncEconomicEventMarkers(this.economicEventMarkers)
      this.syncChartTradingState(true)
      // Layout changes can remount a chart before the debounced drawing write
      // reaches the API. Prefer the canonical in-memory document in that case
      // so a stale server response cannot clear drawings from the new view.
      if (!this.reloadDrawingDocumentForView(symbol.symbol, id)) await this.reconcileDrawings(id)
    }
    if (!isCurrentView()) return
    if (symbolCode && view.symbol()?.symbol !== symbolCode) await this.setChartViewSymbol(id, symbolCode)
    else if (!this.indicatorResultCursors.has(view.id)) await this.refreshIndicatorView(view)
    if (!isCurrentView()) return
    this.applyWorkspaceRestoreToView(view)
    await this.restoreHomeWorkspace()
  }

  unregisterChartView(id: string, expectedAdapter?: ChartAdapter): void {
    if (expectedAdapter && this.views.get(id)?.adapter !== expectedAdapter) return
    this.cancelPlaybackBatch()
    this.cancelPendingTimeframeSwitch(id)
    this.viewportRequests.get(id)?.controller.abort()
    this.viewportRequests.delete(id)
    this.indicatorControllers.get(id)?.abort()
    this.indicatorControllers.delete(id)
    this.indicatorResults.delete(id)
    this.indicatorResultCursors.delete(id)
    publishIndicatorReadouts(id, [])
    this.views.unregister(id, expectedAdapter)
    this.syncIndicatorSnapshot(true, false)
    this.pruneInactiveSymbolCaches()
  }

  activateChartView(id: string): void {
    if (!this.views.activate(id)) return
    const view = this.views.active()
    if (!view) return
    const areaZoom = view.adapter.areaZoomState()
    this.orderDraft = null
    const symbol = view.symbol() ?? this.snapshot.symbol
    const fill = symbol ? this.ensureSymbolFill(symbol) : null
    const source = symbol ? this.sourceForSymbol(symbol.symbol) : null
    const lastBar = source && symbol ? this.barAtCursor(source, symbol.symbol) : null
    view.adapter.setCursorMode(this.snapshot.cursorMode)
    const indicators = this.indicatorsForView(view.id)
    this.setSnapshot({ activeViewId: view.id, indicators, activeSymbol: symbol, timeframe: view.timeframe, fill, evalFill: isEvalActive() ? this.aggregateEvaluationFill() : null, lastBar, stats: fill ? journalStats(fill.trades) : EMPTY_STATS, selectedDrawing: null, drawingInspectorOpen: false, activeDrawingTool: null, areaZoomSelecting: areaZoom.selecting, areaZoomed: areaZoom.zoomed }, true)
    this.syncChartTradingState(true)
  }

  updateChartViewSettings(id: string, settings: ChartPaneSettings): void {
    const view = this.views.get(id)
    if (!view) return
    view.applySettings(settings)
  }

  setMarketSession(marketSession: MarketSession): void {
    if (marketSession === this.marketSession) return
    this.cancelPlaybackBatch()
    this.abortViewportLoads()
    this.marketSession = marketSession
    this.views.all().forEach((view) => view.setMarketSession(marketSession))
    this.timeframeControllers.forEach(controller => controller.abort())
    this.timeframeControllers.clear()
    for (const view of this.views.all()) {
      const symbol = view.symbol()
      const source = symbol && this.sourceForSymbol(symbol.symbol)
      if (!symbol || !source) continue
      const cursor = this.snapshot.cursorTs
      const range = symbol.ranges[view.timeframe.endsWith('s') ? '5s' : '1m']
      if (range && (source.firstTs > range.from || source.findIndex(cursor) >= MAX_VIEWPORT_RAW_BARS)) {
        // Do not paint a handful of local buckets while the new session loads.
        void this.replaceSessionHistory(view, symbol, cursor)
      } else {
        view.rebuild(this.rawHistoryFromSource(source, cursor, symbol), symbol)
        view.syncEconomicEventMarkers(this.economicEventMarkers)
      }
    }
    this.syncChartTradingState(true)
    if (this.hasAnyVisibleIndicator()) {
      for (const view of this.views.all()) this.clearIndicatorResults(view)
      void this.refreshIndicators()
    }
  }

  setSyncFlags(syncFlags: ChartSyncFlags): void {
    const shouldAlignDateRange = !this.syncFlags.dateRange && syncFlags.dateRange
    const scopeChanged = (this.syncFlags.drawings !== false) !== (syncFlags.drawings !== false)
    this.syncFlags = { ...syncFlags }
    this.views.setSyncFlags(syncFlags)
    if (scopeChanged) {
      for (const view of this.views.all()) {
        const symbol = view.symbol()
        if (symbol) this.reloadDrawingDocumentForView(symbol.symbol, view.id)
      }
    }
    if (!shouldAlignDateRange) return
    const source = this.views.active()
    if (!source) return
    const time = source.adapter.visibleRange()
    if (!Number.isFinite(time.from) || !Number.isFinite(time.to) || time.to <= time.from) return
    this.views.syncViewport(source.id, { time })
  }
  resetChartView(id: string): void {
    const pending = this.viewportRequests.get(id)
    if (pending) {
      pending.controller.abort()
      this.viewportRequests.delete(id)
      if (!this.viewportRequests.size) this.setSnapshot({ eagerState: 'ready' }, true)
    }
    this.views.resetView(id)
  }

  setEconomicEventMarkers(markers: EconomicEventMarker[]): void {
    this.economicEventMarkers = markers
    this.views.syncEconomicEventMarkers(markers)
  }

  private resolveIndicatorViewId(viewId?: string): string {
    return viewId ?? this.views.active()?.id ?? '__default__'
  }

  private indicatorsForView(viewId: string): ActiveIndicator[] {
    return this.viewIndicators.get(viewId) ?? []
  }

  private visibleIndicatorsForView(viewId: string): ActiveIndicator[] {
    return this.indicatorsForView(viewId).filter((indicator) => indicator.visible)
  }

  private hasAnyVisibleIndicator(): boolean {
    for (const [id, list] of this.viewIndicators) {
      if (this.views.get(id) && list.some(study => study.visible)) return true
    }
    return false
  }

  private serializeIndicatorsByView(): Record<string, ActiveIndicator[]> {
    const out: Record<string, ActiveIndicator[]> = {}
    for (const [id, list] of this.viewIndicators) {
      if (id !== '__default__' && list.length > 0) out[id] = structuredClone(list)
    }
    return out
  }

  private syncIndicatorSnapshot(emit = true, clearError = true, extra: Partial<ReplaySnapshot> = {}): void {
    const activeViewId = this.views.active()?.id ?? null
    const indicators = this.indicatorsForView(this.resolveIndicatorViewId(activeViewId ?? undefined))
    const indicatorsByView: Record<string, ActiveIndicator[]> = {}
    for (const [id, list] of this.viewIndicators) {
      if (list.length > 0) indicatorsByView[id] = list
    }
    this.setSnapshot({
      activeViewId,
      indicators,
      indicatorsByView,
      ...(clearError ? { indicatorError: null } : {}),
      ...extra,
    }, emit)
  }

  private refreshTargetView(viewId: string): void {
    const view = this.views.get(viewId)
    if (view) void this.refreshIndicatorView(view)
    else void this.refreshIndicators()
  }

  addIndicator(descriptor: IndicatorDescriptor, viewId?: string): void {
    if (isRetiredIndicatorScript(descriptor.id)) return
    const targetViewId = this.resolveIndicatorViewId(viewId)
    const list = this.indicatorsForView(targetViewId)
    const current = list.find((indicator) => indicator.scriptId === descriptor.id)
    if (current) {
      if (!current.visible) this.setIndicatorVisibility(current.id, true, targetViewId)
      return
    }
    const saved = studyTemplates(descriptor.id).get(DEFAULT_STUDY_TEMPLATE) ?? loadIndicatorInputs(descriptor.id)
    const inputs = mergeIndicatorInputs(descriptor, saved)
    this.appendStudy(targetViewId, list, { id: descriptor.id, scriptId: descriptor.id, name: descriptor.name, visible: !this.snapshot.indicatorsHidden, inputs })
  }

  duplicateIndicator(id: string, viewId: string): void {
    const list = this.indicatorsForView(viewId)
    const source = list.find(item => item.id === id)
    if (!source) return
    this.appendStudy(viewId, list, { ...source, id: crypto.randomUUID(), inputs: { ...source.inputs }, visible: !this.snapshot.indicatorsHidden })
  }

  private appendStudy(targetViewId: string, list: ActiveIndicator[], indicator: ActiveIndicator): void {
    if (this.snapshot.indicatorsHidden) {
      const beforeHide = this.viewIndicatorVisibilityBeforeHide.get(targetViewId) ?? new Map<string, boolean>()
      beforeHide.set(indicator.id, true)
      this.viewIndicatorVisibilityBeforeHide.set(targetViewId, beforeHide)
    }
    this.viewIndicators.set(targetViewId, [...list, indicator])
    this.syncIndicatorSnapshot(true, true)
    this.scheduleSessionPersist()
    this.refreshTargetView(targetViewId)
  }

  setIndicatorVisibility(id: string, visible: boolean, viewId?: string): void {
    const targetViewId = this.resolveIndicatorViewId(viewId)
    if (this.snapshot.indicatorsHidden) {
      const beforeHide = this.viewIndicatorVisibilityBeforeHide.get(targetViewId) ?? new Map<string, boolean>()
      beforeHide.set(id, visible)
      this.viewIndicatorVisibilityBeforeHide.set(targetViewId, beforeHide)
    }
    const indicators = this.indicatorsForView(targetViewId).map((indicator) => indicator.id === id ? { ...indicator, visible: this.snapshot.indicatorsHidden ? false : visible } : indicator)
    this.viewIndicators.set(targetViewId, indicators)
    this.syncIndicatorSnapshot(true, true)
    this.publishIndicatorResults(targetViewId)
    this.scheduleSessionPersist()
    if (visible) this.refreshTargetView(targetViewId)
  }

  updateIndicatorInputs(id: string, inputs: Record<string, IndicatorInputValue>, viewId?: string): void {
    const targetViewId = this.resolveIndicatorViewId(viewId)
    const list = this.indicatorsForView(targetViewId)
    const indicator = list.find((candidate) => candidate.id === id)
    if (!indicator) return
    if (indicator.id === indicator.scriptId) saveIndicatorInputs(indicator.scriptId, inputs)
    const indicators = list.map((candidate) => candidate.id === id ? { ...candidate, inputs: { ...inputs } } : candidate)
    const paintOnly = onlyTextSizeChanged(indicator.inputs, inputs)
    this.viewIndicators.set(targetViewId, indicators)
    this.syncIndicatorSnapshot(true, !paintOnly)
    this.scheduleSessionPersist()
    if (paintOnly) this.publishIndicatorResults(targetViewId)
    else this.refreshTargetView(targetViewId)
  }

  removeIndicator(id: string, viewId?: string): void {
    const targetViewId = this.resolveIndicatorViewId(viewId)
    this.viewIndicatorVisibilityBeforeHide.get(targetViewId)?.delete(id)
    const indicators = this.indicatorsForView(targetViewId).filter((indicator) => indicator.id !== id)
    if (indicators.length > 0) this.viewIndicators.set(targetViewId, indicators)
    else this.viewIndicators.delete(targetViewId)
    this.indicatorResults.get(targetViewId)?.delete(id)
    this.syncIndicatorSnapshot(true, true)
    this.publishIndicatorResults(targetViewId)
    this.scheduleSessionPersist()
  }

  setIndicatorsHidden(hidden: boolean): void {
    if (this.snapshot.indicatorsHidden === hidden) return
    if (hidden) {
      this.viewIndicatorVisibilityBeforeHide.clear()
      for (const [viewId, list] of this.viewIndicators) {
        this.viewIndicatorVisibilityBeforeHide.set(viewId, new Map(list.map((indicator) => [indicator.id, indicator.visible])))
      }
    }
    for (const [viewId, list] of this.viewIndicators) {
      const beforeHide = this.viewIndicatorVisibilityBeforeHide.get(viewId)
      this.viewIndicators.set(viewId, list.map((indicator) => ({
        ...indicator,
        visible: hidden ? false : (beforeHide?.get(indicator.id) ?? true),
      })))
    }
    if (!hidden) this.viewIndicatorVisibilityBeforeHide.clear()
    this.syncIndicatorSnapshot(true, true, { indicatorsHidden: hidden })
    this.publishAllIndicatorResults()
    this.scheduleSessionPersist()
    if (!hidden && this.hasAnyVisibleIndicator()) void this.refreshIndicators()
  }

  removeAllIndicators(viewId?: string): void {
    this.applyChartIndicators(this.resolveIndicatorViewId(viewId), [])
  }

  chartIndicators(viewId: string): ActiveIndicator[] {
    const visibility = this.viewIndicatorVisibilityBeforeHide.get(viewId)
    return this.indicatorsForView(viewId).map(study => ({ ...study, visible: visibility?.get(study.id) ?? study.visible }))
  }

  applyChartIndicators(targetViewId: string, indicators: ActiveIndicator[]): void {
    this.cancelPlaybackBatch()
    this.indicatorControllers.get(targetViewId)?.abort()
    this.indicatorControllers.delete(targetViewId)
    this.indicatorResults.delete(targetViewId)
    this.indicatorResultCursors.delete(targetViewId)
    this.viewIndicatorVisibilityBeforeHide.delete(targetViewId)
    const studies = indicators.filter(study => !isRetiredIndicatorScript(study.scriptId))
    if (!studies.length) this.viewIndicators.delete(targetViewId)
    else if (this.snapshot.indicatorsHidden) {
      this.viewIndicatorVisibilityBeforeHide.set(targetViewId, new Map(studies.map(s => [s.id, s.visible])))
      this.viewIndicators.set(targetViewId, studies.map(s => ({ ...s, visible: false })))
    } else this.viewIndicators.set(targetViewId, studies)
    this.syncIndicatorSnapshot(true, true, { indicatorLoading: this.indicatorForegroundRuns > 0 })
    this.publishIndicatorResults(targetViewId)
    this.scheduleSessionPersist()
    if (this.visibleIndicatorsForView(targetViewId).length) this.refreshTargetView(targetViewId)
  }

  refreshIndicator(id: string, viewId?: string): void {
    const targetViewId = this.resolveIndicatorViewId(viewId)
    if (!this.visibleIndicatorsForView(targetViewId).some((indicator) => indicator.id === id)) return
    this.refreshTargetView(targetViewId)
  }

  /**
   * Whether a view's on-screen indicator output has to come off the chart
   * before the replacement is fetched.
   *
   * Indicator output belongs to one exact symbol/cursor snapshot, and the
   * reason it was previously cleared on *every* refresh is spoiler safety: a
   * rewind or backwards seek would otherwise leave drawings calculated from
   * bars the replay has not reached again visible while the new request is in
   * flight. That reasoning only applies to a cursor that moved backwards.
   *
   * Stepping forward — the overwhelmingly common case, and the one that fires
   * on every press of the step button — cannot turn old output into a spoiler,
   * because it was computed from strictly less data than the viewer is now
   * allowed to see. Blanking there bought nothing and cost a visible flash of
   * empty chart on every step.
   */
  private indicatorResultsAreStale(view: ChartViewController, symbolCode: string): boolean {
    const previous = this.indicatorResultCursors.get(view.id)
    if (!previous) return true
    if (previous.symbol !== symbolCode || previous.timeframe !== view.timeframe) return true
    return this.snapshot.cursorTs < previous.cursorTs
  }

  private clearIndicatorResults(view: ChartViewController, preserveLayout = false): void {
    this.indicatorResults.delete(view.id)
    this.indicatorResultCursors.delete(view.id)
    publishIndicatorReadouts(view.id, [])
    if (preserveLayout) view.invalidateIndicatorData()
    else view.syncIndicators([])
  }

  private publishIndicatorResults(viewId: string): void {
    const raw = this.indicatorResults.get(viewId)
    const results: IndicatorRenderResult[] = []
    for (const indicator of this.indicatorsForView(viewId)) {
      const result = raw?.get(indicator.id)
      if (!indicator.visible || !result) continue
      // Đọc cỡ chữ lúc xuất hình: hai bản có thể dùng chung kết quả đang chạy.
      const textScale = textSizePercent(indicator.inputs) / 100
      if (textScale === 1 || !result.draws.length) results.push(result)
      else results.push({ ...result, draws: result.draws.map(draw =>
        draw.kind === 'screenText' || draw.kind === 'marker' || draw.label || draw.style.text
          ? { ...draw, style: { ...draw.style, textScale } } : draw) })
    }
    this.views.syncIndicators(viewId, results)
    publishIndicatorReadouts(viewId, results)
  }

  private publishAllIndicatorResults(): void {
    this.views.all().forEach((view) => this.publishIndicatorResults(view.id))
  }

  private async refreshIndicatorView(view: ChartViewController): Promise<void> {
    await this.refreshIndicatorGroup([view])
  }

  private async refreshIndicatorGroup(views: readonly ChartViewController[]): Promise<void> {
    this.cancelPlaybackBatch()
    const firstView = views[0]
    const symbol = firstView?.symbol() ?? null
    const viewsWithIndicators: Array<{ view: ChartViewController; active: ActiveIndicator[] }> = []
    for (const view of views) {
      const active = this.visibleIndicatorsForView(view.id)
      if (!symbol || this.snapshot.cursorTs <= 0 || active.length === 0) {
        this.indicatorControllers.get(view.id)?.abort()
        this.indicatorControllers.delete(view.id)
        this.clearIndicatorResults(view)
      } else {
        viewsWithIndicators.push({ view, active })
      }
    }
    if (!firstView || !symbol || this.snapshot.cursorTs <= 0 || viewsWithIndicators.length === 0) return

    const controllers = new Map<ChartViewController, AbortController>()
    for (const { view } of viewsWithIndicators) {
      this.indicatorControllers.get(view.id)?.abort()
      if (this.indicatorResultsAreStale(view, symbol.symbol)) this.clearIndicatorResults(view, true)
      const controller = new AbortController()
      controllers.set(view, controller)
      this.indicatorControllers.set(view.id, controller)
    }
    const sharedController = new AbortController()
    let remainingWaiters = controllers.size
    const abortListeners = new Map<AbortController, () => void>()
    for (const controller of controllers.values()) {
      const handleAbort = (): void => {
        remainingWaiters -= 1
        if (remainingWaiters === 0) sharedController.abort()
      }
      abortListeners.set(controller, handleAbort)
      controller.signal.addEventListener('abort', handleAbort, { once: true })
    }
    // Tag results with their dispatch identity, never post-await pane state.
    const timeframe = firstView.timeframe
    const requestedCursorTs = this.snapshot.cursorTs
    this.indicatorForegroundRuns += 1
    this.setSnapshot({ indicatorLoading: true }, false)
    try {
      const failures: string[] = []
      const studyPromises = new Map<string, Promise<IndicatorRenderResult>>()
      const runUniqueStudy = (indicator: ActiveIndicator): Promise<IndicatorRenderResult> => {
        const inputs = calculationInputs(indicator.inputs)
        const key = `${indicator.scriptId}:${JSON.stringify(inputs)}`
        let promise = studyPromises.get(key)
        if (!promise) {
          promise = this.runStudyAt(symbol.symbol, timeframe, indicator, inputs, requestedCursorTs, sharedController.signal)
            .catch((error) => {
              if (sharedController.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
              const reason = error instanceof Error ? error.message : 'Indicator could not be calculated'
              failures.push(`${indicator.name}: ${reason}`)
              return { indicatorId: indicator.id, plots: [], draws: [], legend: reason }
            })
          studyPromises.set(key, promise)
        }
        return promise.then((result) => result.indicatorId === indicator.id ? result : { ...result, indicatorId: indicator.id })
      }
      const perViewResults = await Promise.all(viewsWithIndicators.map(async ({ view, active }) => ({
        view,
        results: await Promise.all(active.map(runUniqueStudy)),
      })))
      if (sharedController.signal.aborted || this.snapshot.cursorTs !== requestedCursorTs) return
      for (const { view, results } of perViewResults) {
        const controller = controllers.get(view)
        if (!controller || controller.signal.aborted || this.indicatorControllers.get(view.id) !== controller || this.views.get(view.id) !== view
          || view.symbol()?.symbol !== symbol.symbol || view.timeframe !== timeframe) continue
        this.indicatorResults.set(view.id, new Map(results.map((result) => [result.indicatorId, result])))
        this.indicatorResultCursors.set(view.id, { cursorTs: requestedCursorTs, symbol: symbol.symbol, timeframe })
        this.publishIndicatorResults(view.id)
      }
      const indicatorError = failures.length ? failures.join('; ') : null
      if (this.snapshot.indicatorError !== indicatorError) this.setSnapshot({ indicatorError }, true)
    } catch (error) {
      if (sharedController.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
      const message = error instanceof Error ? error.message : 'Indicator could not be calculated'
      // A script that keeps failing would otherwise re-emit the same message
      // twice a second, re-rendering every snapshot subscriber for no change
      // in what is on screen.
      if (this.snapshot.indicatorError !== message) this.setSnapshot({ indicatorError: message }, true)
    } finally {
      for (const [view, controller] of controllers) {
        const listener = abortListeners.get(controller)
        if (listener) controller.signal.removeEventListener('abort', listener)
        if (this.indicatorControllers.get(view.id) === controller) this.indicatorControllers.delete(view.id)
      }
      this.indicatorForegroundRuns -= 1
      this.setSnapshot({ indicatorLoading: this.indicatorForegroundRuns > 0 }, true)
    }
  }

  private async runStudyAt(symbol: string, timeframe: Timeframe, study: ActiveIndicator, inputs: ActiveIndicator['inputs'],
    at: number, signal: AbortSignal): Promise<IndicatorRenderResult> {
    const started = performance.now()
    const result = await runIndicator(symbol, timeframe, study.scriptId, at, inputs, signal,
      this.marketSession, Boolean(this.snapshot.symbol?.ranges['5s']))
    if (!signal.aborted) recordStudyLatency(performance.now() - started)
    return { ...result, indicatorId: study.id }
  }

  /** Panes that share a symbol and timeframe, so one run can serve them all. */
  private indicatorRefreshGroups(): ChartViewController[][] {
    const groups = new Map<string, ChartViewController[]>()
    for (const view of this.views.all()) {
      const symbol = view.symbol()
      const key = symbol ? JSON.stringify([symbol.symbol, view.timeframe]) : `uninitialized:${view.id}`
      const group = groups.get(key)
      if (group) group.push(view)
      else groups.set(key, [view])
    }
    return [...groups.values()]
  }

  private warmCursorFlow(cursorTs: number): void {
    const minute = closedMinute(this.snapshot.symbol?.ranges['5s'] ? cursorTs : cursorTs + 55)
    const seen = new Set<string>()
    for (const view of this.views.all()) {
      const meta = view.symbol()
      if (!meta?.localFootprint || meta.marketSource !== 'unified' || seen.has(meta.symbol)) continue
      const range = meta.ranges['1m']
      if (!range || minute < range.from || minute > range.to) continue
      if (!this.indicatorsForView(view.id).some(s => s.visible && s.inputs.useFootprint !== false &&
        supportsLocalFlow(s.scriptId, meta.symbol, view.timeframe))) continue
      seen.add(meta.symbol)
      warmIndicatorFlow(meta.symbol, meta.tickSize, minute)
    }
  }

  private async refreshIndicators(): Promise<void> {
    this.clearIndicatorRefresh()
    await Promise.all(this.indicatorRefreshGroups().map((views) => this.refreshIndicatorGroup(views)))
  }

  private cancelPlaybackBatch(): void {
    this.playbackBatch?.abort()
    this.playbackBatch = null
  }

  private canUsePauseRules(): boolean {
    const id = this.snapshot.sessionId
    return !challengeRoute && !isEvalActive() && !useUiStore.getState().blindReplay &&
      !(id && useSealedSessions.getState().has(id))
  }

  private applyCommittedPause(): void {
    if (this.snapshot.playing && this.canUsePauseRules() && commitPause(this.snapshot)) this.pause()
  }

  private advancePlayback(steps: number): void {
    const source = this.source
    if (!source || !this.snapshot.fill || !this.views.size()) return
    if (this.canUsePauseRules()) {
      steps = pauseTarget(source, this.cursorIndex, steps, this.snapshot)
      if (!steps) { this.pause(); return }
    }
    if (!this.hasAnyVisibleIndicator()) {
      this.advance(steps)
      this.applyCommittedPause()
      return
    }

    // Stage only a target the raw-feed barrier can actually reach.
    let end = Math.min(this.cursorIndex + steps, source.count - 1)
    for (const [code, peer] of this.peerSources) {
      if (code !== this.snapshot.symbol?.symbol && peer.lastTs < this.feedThrough(code, source.frame.ts[end])) {
        // M1 tiếp theo (lastTs + 60) chỉ đến hạn ở giây :55 của phút đó.
        const covered = this.snapshot.symbol?.ranges['5s'] && this.minuteOnlySymbols.has(code) ? peer.lastTs + 60 + 55 - 1 : peer.lastTs
        end = Math.min(end, source.findIndex(covered))
      }
    }
    if (end <= this.cursorIndex) { this.advance(1); this.applyCommittedPause(); return }
    for (const run of this.indicatorControllers.values()) run.abort()
    const controller = new AbortController()
    this.playbackBatch = controller
    void this.preparePlaybackFrame(controller, end - this.cursorIndex, source.frame.ts[end])
  }

  private async preparePlaybackFrame(controller: AbortController, steps: number, at: number): Promise<void> {
    const start = this.snapshot.cursorTs
    const members = this.views.all().map(view => ({ view, symbol: view.symbol(), timeframe: view.timeframe }))
    const { signal } = controller
    const pending = new Set<string>()
    const fail = (reason: string): void => {
      if (signal.aborted) return
      this.pause()
      this.clearIndicatorRefresh() // retain the failure, not a retry at the previous cursor
      this.setSnapshot({ indicatorError: `Playback paused: ${reason}` }, true)
    }
    const timeout = () => setTimeout(() => fail(`timed out waiting for ${[...pending].join(', ')}`), PLAYBACK_STUDY_IDLE_MS)
    let timer = timeout()
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    try {
      const batches = await Promise.all(this.indicatorRefreshGroups().map(async views => {
        const first = views[0]
        const symbol = first.symbol()?.symbol
        if (!symbol) return null
        const timeframe = first.timeframe
        const studyPromises = new Map<string, Promise<IndicatorRenderResult>>()
        const runUniqueStudy = (study: ActiveIndicator): Promise<IndicatorRenderResult> => {
          const inputs = calculationInputs(study.inputs)
          const key = `${study.scriptId}:${JSON.stringify(inputs)}`
          let promise = studyPromises.get(key)
          if (!promise) {
            const label = `${symbol} ${timeframe} / ${study.name}`
            pending.add(label)
            promise = this.runStudyAt(symbol, timeframe, study, inputs, at, signal)
              .then((result) => {
                if (!signal.aborted) { clearTimeout(timer); timer = timeout() }
                return result
              })
              .catch((error) => {
                throw new Error(`${label}: ${error instanceof Error ? error.message : 'Indicator could not be calculated'}`)
              })
              .finally(() => { pending.delete(label) })
            studyPromises.set(key, promise)
          }
          return promise.then((result) => result.indicatorId === study.id ? result : { ...result, indicatorId: study.id })
        }
        const perViewResults = await Promise.all(views.map(async (view) => ({
          view,
          results: await Promise.all(this.visibleIndicatorsForView(view.id).map(runUniqueStudy)),
        })))
        return { symbol, timeframe, perViewResults }
      }))
      if (signal.aborted || !this.snapshot.playing || this.snapshot.status !== 'ready') return
      // Prefetch có thể thay BarSource và bỏ phần đầu nhưng không đổi đích đã tính.
      if (this.snapshot.cursorTs !== start || this.source?.frame.ts[this.cursorIndex + steps] !== at || this.views.size() !== members.length ||
        members.some(({ view, symbol, timeframe }) => this.views.get(view.id) !== view ||
          view.symbol() !== symbol || view.timeframe !== timeframe)) return
      // One JavaScript turn: no paint between the raw/fill batch and its studies.
      this.advance(steps)
      if (this.snapshot.cursorTs !== at || signal.aborted) return
      for (const batch of batches) {
        if (!batch) continue
        const cursor = { cursorTs: at, symbol: batch.symbol, timeframe: batch.timeframe }
        for (const { view, results } of batch.perViewResults) {
          const byId = new Map(results.map(result => [result.indicatorId, result]))
          this.indicatorResults.set(view.id, byId)
          this.indicatorResultCursors.set(view.id, cursor)
          this.publishIndicatorResults(view.id)
        }
      }
      this.setSnapshot({ indicatorError: null }, true)
      this.applyCommittedPause()
    } catch (error) { fail(error instanceof Error ? error.message : 'Indicator could not be calculated') }
    finally {
      clearTimeout(timer)
      if (this.playbackBatch === controller) this.playbackBatch = null
    }
  }

  private clearIndicatorRefresh(): void {
    if (this.indicatorRefreshTimer === null) return
    clearTimeout(this.indicatorRefreshTimer)
    this.indicatorRefreshTimer = null
  }

  // Playback stages its own results before committing each target.
  private scheduleIndicatorRefresh(delay = 1_000): void {
    if (this.snapshot.playing || !this.hasAnyVisibleIndicator()) {
      this.clearIndicatorRefresh()
      return
    }
    this.clearIndicatorRefresh()
    this.indicatorRefreshTimer = setTimeout(() => {
      this.indicatorRefreshTimer = null
      void this.refreshIndicators()
    }, delay)
  }

  private secondsPaneViews(): ChartViewController[] {
    return this.views.all().filter((view) => parseTimeframe(view.timeframe)?.unit === 's' && !view.symbol()?.ranges['5s'])
  }

  private scheduleSecondsPaneRefresh(immediate = false): void {
    const needed = this.secondsPaneViews().length > 0
    if ((!this.snapshot.playing || !needed) && this.secondsPaneRefreshTimer) {
      clearInterval(this.secondsPaneRefreshTimer)
      this.secondsPaneRefreshTimer = null
    }
    if (!needed) return
    if (this.snapshot.playing && !this.secondsPaneRefreshTimer) {
      this.secondsPaneRefreshTimer = setInterval(() => void this.refreshSecondsPanes(), 1_000)
    }
    if (immediate) void this.refreshSecondsPanes()
  }

  private async refreshSecondsPanes(): Promise<void> {
    if (this.snapshot.status !== 'ready') return
    const cursorTs = this.snapshot.cursorTs
    await Promise.all(this.secondsPaneViews().map(async (view) => {
      const symbol = view.symbol()
      const { timeframe } = view
      const marketSession = this.marketSession
      if (!symbol || this.timeframeControllers.has(view.id)) return
      const controller = new AbortController()
      this.timeframeControllers.set(view.id, controller)
      try {
        const page = await this.fetchCursorHistory(timeframe, symbol, cursorTs, controller.signal, this.pageSize(view.id))
        if (controller.signal.aborted || this.views.get(view.id) !== view || view.symbol() !== symbol || view.timeframe !== timeframe || this.snapshot.cursorTs !== cursorTs || this.marketSession !== marketSession) return
        if (page.bars.length) view.rebuild([], symbol, true, page)
      } catch (error) {
        if (!controller.signal.aborted) this.setSnapshot({ error: error instanceof Error ? error.message : 'Could not refresh seconds chart' }, true)
      } finally {
        if (this.timeframeControllers.get(view.id) === controller) this.timeframeControllers.delete(view.id)
      }
    }))
  }

  private async bootstrap(): Promise<void> {
    this.setSnapshot({ status: 'loading', error: null }, true)
    try {
      const readHome = !challengeRoute && !isEvalActive() && !!captureChartWorkspaceState()
      const [symbols, sessions, home] = await Promise.all([
        fetchSymbols(),
        challengeRoute ? [] : fetchSessions().catch(() => []),
        readHome ? this.resolveWorkspaceRecoveryPoint({ kind: 'home', id: 'home' }) : undefined,
      ])
      await Promise.all(sessions.filter((session) => session.status === 'active').map((session) => patchSession(session.id, { status: 'paused' }).catch(() => undefined)))
      if (symbols.length === 0) throw new Error('No symbols are available in the local data registry')
      if (this.homeDestroyed) return
      this.minuteOnlySymbols.clear()
      for (const meta of symbols) if (!meta.ranges['5s']) this.minuteOnlySymbols.add(meta.symbol)
      const evaluation = getEvalState()
      if (evaluation.phase !== 'running' && !this.currentSnapshotOwner()) this.bootstrapHome = home
      const saved = this.bootstrapHome
      const restored = saved && symbols.find((item) => item.symbol === saved.symbol)
      const symbol = restored ?? symbols.find((item) => item.symbol === 'NQ') ?? symbols[0]
      const start = evaluation.phase === 'running'
        ? evaluation.lastCursorTs ?? evaluation.startTs ?? undefined
        : restored ? saved?.cursorTs : undefined
      this.setSnapshot({ symbols, symbol, activeSymbol: symbol, timeframe: this.views.active()?.timeframe ?? this.snapshot.timeframe }, true)
      await this.loadSymbol(symbol, start)
    } catch (error) {
      this.setSnapshot({ status: 'error', error: error instanceof Error ? error.message : 'Failed to initialize replay' }, true)
    }
  }

  destroy(): void {
    this.stopPresentation?.()
    this.stopPresentation = undefined
    this.flushHomeSave(true)
    if (this.homeRemoteSyncTimer !== null && this.homeRecovery) {
      this.syncHomeWorkspaceSnapshot(this.homeRecovery, true)
    }
    this.homeDestroyed = true
    cancelAnimationFrame(this.animationFrame)
    this.abortViewportLoads()
    this.abortSourcePrefetch()
    this.abortPeerPrefetches()
    if (this.persistTimer) clearTimeout(this.persistTimer)
    if (this.drawingTimer) clearTimeout(this.drawingTimer)
    if (this.transientErrorTimer) clearTimeout(this.transientErrorTimer)
    if (this.indicatorRefreshTimer) clearTimeout(this.indicatorRefreshTimer)
    if (this.secondsPaneRefreshTimer) clearInterval(this.secondsPaneRefreshTimer)
    this.cancelPlaybackBatch()
    this.seekController?.abort()
    this.indicatorForegroundRuns = 0
    this.indicatorControllers.forEach((controller) => controller.abort())
    this.indicatorControllers.clear()
    this.indicatorResults.clear()
    this.indicatorResultCursors.clear()
    for (const view of this.views.all()) publishIndicatorReadouts(view.id, [])
    this.pendingTimeframeSwitches.forEach((timer) => clearTimeout(timer))
    this.pendingTimeframeSwitches.clear()
    this.requestedTimeframes.clear()
    this.timeframeControllers.forEach((controller) => controller.abort())
    this.timeframeControllers.clear()
    this.peerSources.clear()
    this.views.destroy()
    window.removeEventListener('pagehide', this.handlePageHide)
    this.bootstrapPromise = null
  }

  async selectSymbol(symbolCode: string): Promise<void> {
    if (challengeRoute) return
    const evaluation = getEvalState()
    if (evaluation.phase === 'running') {
      const active = this.views.active()
      if (active) await this.setChartViewSymbol(active.id, symbolCode)
      return
    }
    const symbol = this.snapshot.symbols.find((item) => item.symbol === symbolCode)
    if (!symbol || symbol.symbol === this.snapshot.symbol?.symbol) return
    this.pause()
    await this.deactivateReplaySession('paused')
    if (this.snapshot.sessionId) return
    this.setSnapshot({ symbol, activeSymbol: symbol }, true)
    await this.loadSymbol(symbol)
  }

  async setTimeframe(timeframe: Timeframe): Promise<void> {
    const view = this.views.active()
    if (!view) return
    await this.setChartViewTimeframe(view.id, timeframe)
  }

  async setChartViewTimeframe(id: string, timeframe: Timeframe): Promise<void> {
    this.cancelPendingTimeframeSwitch(id)
    const view = this.views.get(id)
    if (!view || timeframe === view.timeframe) return
    this.pause()
    if (this.views.active()?.id === id) this.setSnapshot({ timeframe }, true)
    const symbol = view.symbol() ?? this.snapshot.symbol
    if (!symbol) return
    const controller = new AbortController()
    this.timeframeControllers.set(id, controller)
    this.requestedTimeframes.set(id, timeframe)
    const cursorTs = this.snapshot.cursorTs
    let page: CursorChartHistory | undefined
    try {
      page = await this.fetchCursorHistory(timeframe, symbol, cursorTs, controller.signal, this.pageSize(id))
      if (controller.signal.aborted || this.timeframeControllers.get(id) !== controller) return
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
      // Keep the chart usable with the already loaded replay window when the
      // dedicated display-history endpoint is temporarily unavailable.
      page = undefined
    } finally {
      if (this.timeframeControllers.get(id) === controller) this.timeframeControllers.delete(id)
    }
    this.requestedTimeframes.delete(id)
    const source = this.peerSources.get(symbol.symbol)
    const raw = this.snapshot.symbol?.symbol === symbol.symbol && this.source
      ? this.rawHistory(timeframe) : source ? this.rawHistoryFromSource(source, cursorTs, symbol) : []
    await view.changeTimeframe(timeframe, symbol, raw, page)
    view.syncEconomicEventMarkers(this.economicEventMarkers)
    this.syncChartTradingState(true)
    if (!this.reloadDrawingDocumentForView(symbol.symbol, view.id) && this.snapshot.symbol?.symbol === symbol.symbol) await this.reconcileDrawings(view.id)
    await this.refreshIndicatorView(view)
    // React đã commit layout trước khi trang dữ liệu cuối cùng sẵn sàng.
    if (this.homeRestoring) await this.restoreHomeWorkspace()
  }

  async setChartViewSymbol(id: string, symbolCode: string): Promise<void> {
    if (challengeRoute) return
    const view = this.views.get(id)
    const symbol = this.snapshot.symbols.find((item) => item.symbol === symbolCode)
    if (!view || !symbol || view.symbol()?.symbol === symbolCode) return
    if (this.snapshot.playing) this.pause()
    this.cancelPendingTimeframeSwitch(id)
    this.timeframeControllers.get(id)?.abort()
    const controller = new AbortController()
    this.timeframeControllers.set(id, controller)
    try {
      const isReplaySymbol = this.snapshot.symbol?.symbol === symbol.symbol
      const [page, peerSource] = await Promise.all([
        this.fetchCursorHistory(view.timeframe, symbol, this.snapshot.cursorTs, controller.signal, this.pageSize(id)),
        isReplaySymbol
          ? Promise.resolve<BarSource | null>(null)
          : this.peerSourceAt(symbol, this.snapshot.cursorTs, controller.signal),
      ])
      if (controller.signal.aborted || this.timeframeControllers.get(id) !== controller) return
      if (peerSource) this.peerSources.set(symbol.symbol, peerSource)
      const raw = isReplaySymbol && this.source
        ? this.rawHistory()
        : peerSource ? this.rawHistoryFromSource(peerSource, this.snapshot.cursorTs, symbol) : []
      view.changeSymbol(symbol, raw, page)
      view.setReplaySelection(this.currentReplaySelectionState())
      view.syncEconomicEventMarkers(this.economicEventMarkers)
      this.ensureSymbolFill(symbol)
      if (this.views.active()?.id === id) this.activateChartView(id)
      else this.syncChartTradingState(true)
      if (!this.reloadDrawingDocumentForView(symbol.symbol, id)) await this.reconcileDrawings(id)
      await this.refreshIndicatorView(view)
      this.pruneInactiveSymbolCaches()
      if (this.homeRestoring) await this.restoreHomeWorkspace()
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
      this.setSnapshot({ error: error instanceof Error ? error.message : `Could not load ${symbolCode} for this chart` }, true)
    } finally {
      if (this.timeframeControllers.get(id) === controller) this.timeframeControllers.delete(id)
    }
  }

  requestChartViewSymbol(id: string, symbolCode: string): void {
    void this.setChartViewSymbol(id, symbolCode)
  }

  requestChartViewTimeframe(id: string, timeframe: Timeframe): void {
    const view = this.views.get(id)
    if (!view) return
    this.cancelPendingTimeframeSwitch(id)
    if (timeframe === view.timeframe) return
    if (this.snapshot.playing) this.pause()
    const timer = setTimeout(() => {
      this.pendingTimeframeSwitches.delete(id)
      void this.setChartViewTimeframe(id, timeframe)
    }, TIMEFRAME_SWITCH_SETTLE_MS)
    this.requestedTimeframes.set(id, timeframe)
    this.pendingTimeframeSwitches.set(id, timer)
  }

  togglePlay(): void {
    if (this.snapshot.playing) this.pause()
    else if (this.playRequestedWhileEvaluationResumes) this.playRequestedWhileEvaluationResumes = false
    else this.play()
  }
  play(): void {
    if (this.snapshot.status !== 'ready' || !this.source || this.snapshot.replayMode !== 'active') {
      if (isEvalActive()) this.playRequestedWhileEvaluationResumes = true
      return
    }
    this.clearIndicatorRefresh()
    this.ensureCursorViewport()
    this.lastFrameAt = Math.round(performance.now() * 1000)
    this.firstPlaybackFrame = true
    this.setSnapshot({ playing: true }, true)
    void this.prefetchSource()
    this.prefetchPeerSources(this.snapshot.cursorTs)
    cancelAnimationFrame(this.animationFrame)
    this.animationFrame = requestAnimationFrame(this.frame)
  }
  pause(): void {
    this.playRequestedWhileEvaluationResumes = false
    const wasPlaying = this.snapshot.playing
    this.cancelPlaybackBatch()
    this.resumeAfterSourcePrefetch = false
    this.resumeAfterPeerPrefetch = false
    this.accumulator = 0
    cancelAnimationFrame(this.animationFrame)
    this.views.flushRawBars()
    this.setSnapshot({ playing: false }, true)
    this.scheduleSessionPersist()
    if (wasPlaying) {
      this.scheduleIndicatorRefresh(0)
      this.scheduleSecondsPaneRefresh(true)
    }
  }

  private stepBars(direction: 1 | -1 = 1, ticks = 1): number {
    const source = this.source
    if (!source?.count) return 1
    const seconds = timeframeSeconds(this.snapshot.stepTimeframe)
    let index = this.cursorIndex
    for (let tick = 0; tick < ticks; tick += 1) {
      const current = source.frame.ts[index]
      const target = current + direction * seconds
      const bucketStart = Math.floor(current / seconds) * seconds
      if (this.snapshot.stepTimeframe === '1m' && this.snapshot.symbol?.ranges['5s']) {
        // A minute step reveals the whole next traded minute, including when
        // its last 5s sample is earlier than :55 or a session gap intervenes.
        const neighbor = direction === 1
          ? source.findIndexAtOrAfter(bucketStart + seconds)
          : source.findIndex(bucketStart - 1)
        if (direction === -1 && source.frame.ts[neighbor] >= bucketStart) {
          index = 0
          break
        }
        index = source.findIndex(Math.floor(source.frame.ts[neighbor] / 60) * 60 + 59)
        continue
      }
      // Preserve the cursor's offset on dense feeds. With missing samples,
      // cross into the next available interval even across a session break.
      index = direction === 1
        ? Math.max(source.findIndex(target), source.findIndexAtOrAfter(bucketStart + seconds))
        : Math.min(source.findIndexAtOrAfter(target), source.findIndex(bucketStart - 1))
    }
    // advance(1) at the loaded edge triggers the existing prefetch/end path.
    return Math.max(1, Math.abs(index - this.cursorIndex))
  }

  focusTime(timestamp: number): void {
    if (timestamp > 0) this.views.focusTime(timestamp)
  }

  focusCursor(): void {
    if (this.snapshot.cursorTs > 0) this.views.focusTime(this.snapshot.cursorTs)
  }

  stepForward(): void { this.pause(); this.ensureCursorViewport(); this.advance(this.stepBars()); this.scheduleIndicatorRefresh(0); this.scheduleSecondsPaneRefresh(true); this.emitSnapshot(true) }
  stepBack(): void {
    if (challengeRoute) return
    if (isEvalActive()) return
    this.pause()
    if (!this.source || this.cursorIndex <= 0) return
    const steps = Math.min(this.stepBars(-1), this.cursorIndex)
    const targetIndex = this.cursorIndex - steps
    if (this.branchStart !== null && this.source.frame.ts[targetIndex] < this.branchStart) {
      this.setSnapshot({error:'A branch cannot rewind before the fork.'},true)
      return
    }
    const restored = this.fillSnapshots.get(targetIndex)
    const hasRecordedTrades = [...this.symbolFills.values()].some((fill) => fill.trades.length > 0)
    const closesUndone = restored && this.closedTradeCount(restored) < this.closedTradeCount()
    if (!restored && (hasRecordedTrades || [...this.symbolFills.values()].some(state => state.position || state.orders.length))) {
      // Refuse rather than reset: rewinding past the recorded window would
      // discard a journal that has already been persisted, which is exactly
      // the silent data loss this snapshot ring exists to prevent.
      this.setSnapshot({ error: 'Cannot step back past the start of this replay session' }, true)
      return
    }
    for (let index = targetIndex + 1; index <= this.cursorIndex; index += 1) this.fillSnapshots.delete(index)
    this.cursorIndex = targetIndex
    this.recenterViewportCache()
    if (restored) {
      this.symbolFills = new Map(restored)
      const activeSymbol = this.tradingSymbol()
      const activeFill = activeSymbol ? this.symbolFills.get(activeSymbol.symbol) ?? null : null
      this.snapshot = { ...this.snapshot, fill: activeFill, stats: activeFill ? journalStats(activeFill.trades) : EMPTY_STATS }
      this.orderDraft = null
    } else {
      // No session in progress (plain browsing) — nothing to preserve.
      this.rebuildSimulation()
    }
    const newExposure = this.rebuildChart()
    if (closesUndone) {
      this.retainedSessionTrades = []
      this.captureWorkspaceRecoveryPoint('trade-close')
    }
    if (closesUndone || newExposure) this.saveActiveCheckpoint()
    this.syncChartTradingState(true)
    this.scheduleSessionPersist()
    this.scheduleIndicatorRefresh(0)
    this.scheduleSecondsPaneRefresh(true)
    this.emitSnapshot(true)
  }

  setSpeed(speed: number): void {
    if (!SPEEDS.includes(speed as (typeof SPEEDS)[number])) return
    this.accumulator = 0
    this.setSnapshot({ speed }, true)
  }
  cycleSpeed(direction: 1 | -1): void {
    const index = SPEEDS.indexOf(this.snapshot.speed as (typeof SPEEDS)[number])
    this.setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, index + direction))])
  }
  setStepTimeframe(stepTimeframe: ReplayStepTimeframe): void {
    if (!STEP_TIMEFRAMES.includes(stepTimeframe)) return
    this.accumulator = 0
    this.setSnapshot({ stepTimeframe }, true)
  }
  setQty(qty: number): void {
    const evaluation = getEvalState()
    const evalLimit = evaluation.phase === 'running' ? (evaluation.config?.maxPositionSize ?? 0) : 0
    const maxContracts = evalLimit > 0 ? Math.min(MAX_REPLAY_CONTRACTS, evalLimit) : MAX_REPLAY_CONTRACTS
    const next = Math.max(1, Math.min(maxContracts, Math.round(qty)))
    if (this.orderDraft) this.orderDraft = setOrderTicketQuantity(this.orderDraft, next, MAX_REPLAY_CONTRACTS)
    this.setSnapshot({ qty: next }, true)
    this.syncChartTradingState(true)
  }

  beginReplaySelection(options: ReplaySelectionOptions = {}): void {
    if (challengeRoute) return
    if (isEvalActive()) return
    if (!this.source || !this.snapshot.symbol || (this.snapshot.status !== 'ready' && this.snapshot.status !== 'buffering')) return
    if (!this.currentSnapshotOwner()) this.flushHomeSave(true)
    this.pause()
    this.setDrawingTool(null)
    this.deselectDrawing()
    this.createSessionOnSelection = options.createSession === true
    this.sessionNameOnSelection = options.sessionName?.trim() || null
    this.setSnapshot({ replayMode: 'selecting' }, true)
    this.views.setReplaySelection({ mode: 'selecting' })
  }

  async selectReplayBar(timestamp: number): Promise<void> {
    if (isEvalActive()) return
    if (this.snapshot.replayMode !== 'selecting' || !Number.isFinite(timestamp)) return
    const selectedTimestamp = Math.max(this.normalizeReplaySelectionTimestamp(timestamp), 0)
    const shouldCreateSession = this.createSessionOnSelection
    const sessionName = this.sessionNameOnSelection
    this.createSessionOnSelection = false
    this.sessionNameOnSelection = null
    if (!isEvalActive()) await this.deactivateReplaySession('paused')
    if (this.snapshot.sessionId) return
    if (shouldCreateSession) this.retainedSessionTrades = []
    const closeMinute = this.views.active()?.timeframe === '1m' && this.snapshot.stepTimeframe === '1m' && this.snapshot.symbol?.ranges['5s']
    await this.seek(selectedTimestamp, closeMinute ? 'minute-close' : 'ceil')
    if (this.snapshot.status !== 'ready') return
    this.rewindFromTs = undefined
    const replayStartTs = this.snapshot.cursorTs
    let sessionId: string | null = null
    let sessionStatus: ReplaySession['status'] | null = null
    if (shouldCreateSession && !isEvalActive() && this.snapshot.symbol) {
      try {
        sessionId = await createSession(this.snapshot.symbol.symbol, this.views.active()?.timeframe ?? this.snapshot.timeframe, replayStartTs, {
          kind: 'replay',
          initialBalanceCents: REPLAY_STARTING_EQUITY_CENTS,
          name: sessionName ?? undefined,
        })
        sessionStatus = 'active'
        this.persistedTrades = null
        if (this.snapshot.fill) {
          await patchSession(sessionId, { equityCents: this.snapshot.fill.equityCents, status: 'active', config: serializeReplayRuntime(this.snapshot.fill, this.snapshot.indicators, this.serializeIndicatorsByView()) })
        }
      } catch {
        sessionId = null
        sessionStatus = null
        this.setSnapshot({ error: 'Session could not be created. This replay will remain temporary.' }, true)
      }
    }
    this.setSnapshot({ replayMode: 'active', replayStartTs, sessionId, sessionName: sessionId ? (sessionName ?? `#${shortReplaySessionHash(sessionId)}`) : null, sessionStatus }, true)
    this.views.setReplaySelection({ mode: 'active', timestamp: replayStartTs })
    this.resetAllChartViews()
  }

  cancelReplaySelection(): void {
    if (this.snapshot.replayMode !== 'selecting') return
    this.createSessionOnSelection = false
    this.sessionNameOnSelection = null
    const replayStartTs = this.snapshot.replayStartTs
    if (replayStartTs === null) {
      this.setSnapshot({ replayMode: 'inactive' }, true)
      this.views.setReplaySelection({ mode: 'inactive' })
      return
    }
    this.setSnapshot({ replayMode: 'active' }, true)
    this.views.setReplaySelection({ mode: 'active', timestamp: replayStartTs })
  }

  async startReplaySessionAt(timestamp: number, name: string): Promise<void> {
    if (!Number.isFinite(timestamp)) return
    this.beginReplaySelection({ createSession: true, sessionName: name })
    await this.selectReplayBar(timestamp)
  }

  async saveTemporaryReplayAsSession(name: string): Promise<void> {
    const { symbol, replayMode, replayStartTs, cursorTs, fill, sessionId, sessionStatus } = this.snapshot
    if (!symbol || replayMode !== 'active' || replayStartTs === null || sessionId || sessionStatus || isEvalActive()) return
    const savedName = name.trim()
    if (!savedName) return
    const id = await createSession(symbol.symbol, this.views.active()?.timeframe ?? this.snapshot.timeframe, replayStartTs, {
      kind: 'replay', initialBalanceCents: REPLAY_STARTING_EQUITY_CENTS, name: savedName,
    })
    if (fill) {
      const journal = this.journal.collect(this.symbolFills)
      await this.enqueueCheckpoint(id, cursorTs, fill, 'active')
      migrateTemporaryReviews(id, journal)
    }
    this.setSnapshot({ sessionId: id, sessionName: savedName, sessionStatus: 'active' }, true)
    this.captureWorkspaceRecoveryPoint('explicit-exit')
  }

  exitReplay(): void {
    if (challengeRoute) return
    if (isEvalActive()) return
    void this.deactivateReplaySession('paused', { returnToLatest: true, snapshotOnExit: true, restoreHomeAfterExit: true })
  }

  pauseReplaySession(): Promise<void> {
    if (challengeRoute) return Promise.resolve()
    return this.deactivateReplaySession('paused', { returnToLatest: true, snapshotOnExit: true, restoreHomeAfterExit: true })
  }

  stopReplaySession(): Promise<void> {
    if (challengeRoute) return Promise.resolve()
    return this.deactivateReplaySession('stopped', { returnToLatest: true, snapshotOnExit: true, restoreHomeAfterExit: true })
  }

  async exitEvaluation(): Promise<void> {
    if (!isEvalActive()) return
    if (!await this.flushDrawingPersistence()) {
      this.setSnapshot({ error: 'Evaluation drawings could not be saved. Exit was cancelled so you can retry.' }, true)
      return
    }
    this.captureWorkspaceRecoveryPoint('explicit-exit')
    this.cancelActiveOrders()
    getEvalState().exitEvaluation()
    await this.deactivateReplaySession('paused', {
      returnToLatest: true,
      drawingsFlushed: true,
      restoreHomeAfterExit: true,
      forceHomeRestore: true,
    })
  }

  async seek(timestamp: number, alignment: 'floor' | 'ceil' | 'minute-close' = 'floor'): Promise<void> {
    if (challengeRoute && this.snapshot.sessionId) return
    this.pause()
    const symbol = this.snapshot.symbol
    if (!symbol) return
    const preserve = this.snapshot.replayMode === 'active'
    if (preserve && (this.orderDraft || [...this.symbolFills.values()].some((state) => state.position || state.orders.length))) {
      this.setSnapshot({ error: 'Close positions and cancel working orders before jumping.' }, true)
      return
    }
    if (preserve && !isEvalActive() && timestamp < this.snapshot.cursorTs && this.closedTradeCount()) {
      this.setSnapshot({ error: 'Use Step back to rewind recorded trades, or inspect the trade in Review.' }, true)
      return
    }
    const controller = this.beginCursorLoad()
    const evaluation = getEvalState()
    if (evaluation.phase === 'running') evaluation.prepareFillRebase()
    const minimum = evaluation.phase === 'running' ? (evaluation.startTs ?? 0) : 0
    const targetTimestamp = Math.max(timestamp, this.branchStart ?? 0, minimum, evaluation.phase === 'running' ? this.snapshot.cursorTs : 0)
    // Seek keeps the on-screen picture until the rebuild lands: a 'loading' wall here would only flash the overlay.
    this.setSnapshot({ status: 'seeking' }, true)
    try {
      if (!this.source || targetTimestamp < this.source.firstTs || targetTimestamp > this.source.lastTs) {
        const frame = await fetchBarsAt(symbol.symbol, replayBaseTimeframe(symbol), targetTimestamp, 3000, initialAhead(symbol), controller.signal)
        if (controller.signal.aborted) return
        this.source = new BarSource(frame)
      }
      this.cursorIndex = alignment !== 'floor'
        ? this.source.findIndexAtOrAfter(targetTimestamp)
        : this.source.findIndex(targetTimestamp)
      if (alignment === 'minute-close') {
        const first = this.source.frame.ts[this.cursorIndex]
        this.cursorIndex = this.source.findIndex(Math.floor(first / 60) * 60 + 59)
      }
      this.startIndex = this.cursorIndex
      if (preserve) {
        this.fillSnapshots.clear()
        const ts = this.source.at(this.cursorIndex)?.ts ?? targetTimestamp
        for (const [code, state] of this.symbolFills) {
          this.symbolFills.set(code, { ...state, lastTs: this.feedThrough(code, ts), previousRangeTicks: undefined })
        }
      } else {
        this.resetFillEngine()
      }
      this.recenterViewportCache()
      if (this.rebuildChart()) this.saveActiveCheckpoint()
      const cursorTs = this.source.at(this.cursorIndex)?.ts ?? targetTimestamp
      const targets = this.views.all().filter(view => view.symbol()?.symbol === symbol.symbol)
      this.warmCursorFlow(cursorTs)
      await Promise.all([
        this.restoreDisplayHistory(targets, cursorTs, false),
        this.refreshPeerViewsAtCursor(cursorTs, controller.signal),
      ])
      if (controller.signal.aborted) return
      this.setSnapshot({ status: 'ready', cursorTs }, true)
      for (const view of this.views.all()) {
        const viewSymbol = view.symbol()
        if (viewSymbol) this.ensureSymbolFill(viewSymbol)
      }
      if (!isEvalActive()) this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
      if (preserve && this.snapshot.sessionId) {
        this.captureWorkspaceRecoveryPoint('explicit-exit')
        this.scheduleSessionPersist()
      }
      const activeView = this.views.active()
      if (activeView) this.activateChartView(activeView.id)
      // Không chặn study theo độ trễ của luồng drawings độc lập.
      this.scheduleIndicatorRefresh(0)
      this.scheduleSecondsPaneRefresh(true)
      await this.reconcileDrawings(undefined, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return
      this.setSnapshot({ status: 'error', error: error instanceof Error ? error.message : 'Seek failed' }, true)
    } finally {
      if (this.seekController === controller) this.seekController = null
    }
  }

  placeMarket(side: OrderSide): void {
    const symbol = this.tradingSymbol()
    if (!symbol || !this.canTrade()) return
    const source = this.sourceForSymbol(symbol.symbol)
    const lastBar = source ? this.barAtCursor(source, symbol.symbol) : this.snapshot.lastBar
    if (!lastBar) {
      this.setSnapshot({ error: 'No replay bar is available for the market ticket' }, true)
      return
    }
    this.orderDraft = createOrderTicketDraft(side, 'market', this.snapshot.qty, lastBar.closeTicks)
    if (challengeRoute) this.orderDraft = toggleOrderTicketProtection(this.orderDraft, 'stopLoss')
    this.syncChartTradingState(true)
    this.emitSnapshot(true)
  }
  placePending(side: OrderSide, type: Exclude<OrderType, 'market'>, price: number): void {
    const symbol = this.tradingSymbol()
    if (!symbol || !this.canTrade()) return
    this.orderDraft = createOrderTicketDraft(side, type, this.snapshot.qty, Math.round(price / symbol.tickSize))
    if (challengeRoute) this.orderDraft = toggleOrderTicketProtection(this.orderDraft, 'stopLoss')
    this.syncChartTradingState(true)
    this.emitSnapshot(true)
  }
  flatten(): void { this.mutateFill(flattenPosition) }
  reverse(): void { this.mutateFill(reversePosition) }
  cancelOrder(id: string): void { this.mutateFill((state) => cancelOrder(state, id)) }
  placeBracket(stopPrice: number, targetPrice: number): void {
    const symbol = this.tradingSymbol()
    if (!symbol) return
    this.mutateFill((state) => placeBracket(state, Math.round(stopPrice / symbol.tickSize), Math.round(targetPrice / symbol.tickSize)))
  }

  private canTrade(): boolean {
    const allowed = Boolean(this.snapshot.fill && this.snapshot.replayMode === 'active')
    if (!allowed) this.setSnapshot({ error: 'Start bar replay before placing orders' }, true)
    return allowed
  }

  private beginOrderEdit(id: string): void {
    const fill = this.snapshot.fill
    if (!fill || id.startsWith('ticket-')) return
    const draft = editOrderTicketDraft(fill.orders, id)
    if (!draft) return
    this.orderDraft = draft
    this.snapshot = { ...this.snapshot, qty: draft.qty }
    this.syncChartTradingState(true)
    this.emitSnapshot(true)
  }

  moveOrderLine(id: string, price: number): void {
    const symbol = this.tradingSymbol()
    if (!symbol) return
    const ticks = Math.round(price / symbol.tickSize)
    if (this.orderDraft) {
      const role = id.includes('stop-loss') ? 'stopLoss' : id.includes('take-profit') ? 'takeProfit' : 'entry'
      this.orderDraft = setOrderTicketPrice(this.orderDraft, role satisfies OrderTicketRole, ticks)
      this.syncChartTradingState(true)
      this.emitSnapshot(true)
      return
    }
    this.amendOrderPrice(id, price)
  }

  handleOrderLineAction(action: OrderLineAction): void {
    if (action.type === 'confirm') { this.confirmOrderTicket(); return }
    if (action.type === 'discard') { this.discardOrderTicket(); return }
    if (action.type === 'toggle-stop-loss' || action.type === 'toggle-take-profit') {
      if (!this.orderDraft) return
      this.orderDraft = toggleOrderTicketProtection(this.orderDraft, action.type === 'toggle-stop-loss' ? 'stopLoss' : 'takeProfit')
      this.syncChartTradingState(true)
      this.emitSnapshot(true)
      return
    }
    if (action.type === 'quantity') {
      if (!this.orderDraft) return
      this.setQty(action.qty)
      return
    }
    if (action.type === 'edit') { this.beginOrderEdit(action.orderId); return }
    if (!('orderId' in action)) return
    const orderId = action.orderId
    if (orderId === 'ticket-take-profit') {
      const draft = this.orderDraft
      if (draft && draft.takeProfitTicks !== null) this.orderDraft = toggleOrderTicketProtection(draft, 'takeProfit')
      this.syncChartTradingState(true)
      this.emitSnapshot(true)
      return
    }
    if (orderId === 'ticket-stop-loss') {
      const draft = this.orderDraft
      if (draft && draft.stopLossTicks !== null) this.orderDraft = toggleOrderTicketProtection(draft, 'stopLoss')
      this.syncChartTradingState(true)
      this.emitSnapshot(true)
      return
    }
    if (orderId === 'position') { this.flatten(); return }
    if (orderId.startsWith('ticket-')) { this.discardOrderTicket(); return }
    this.cancelOrder(orderId)
  }

  private confirmOrderTicket(): void {
    const draft = this.orderDraft
    if (!draft) return
    const error = validateOrderTicket(draft)
    if (error) { this.setSnapshot({ error }, true); return }
    if (this.snapshot.error) this.setSnapshot({ error: null }, true)
    this.orderDraft = null
    this.mutateFill((state) => {
      let next = state
      if (draft.mode === 'edit' && draft.sourceOrderId) next = cancelOrder(next, draft.sourceOrderId)
      return placeEntryBracket(next, {
        side: draft.side, type: draft.type, qty: draft.qty, priceTicks: draft.entryPriceTicks,
        stopLossTicks: draft.stopLossTicks ?? undefined,
        takeProfitTicks: draft.takeProfitTicks ?? undefined,
      })
    })
    this.syncChartTradingState(true)
  }

  private discardOrderTicket(): void {
    if (!this.orderDraft) return
    this.orderDraft = null
    this.syncChartTradingState(true)
    this.emitSnapshot(true)
  }

  setDrawingMode(mode: DrawingMode): void {
    this.setSnapshot({ drawingMode: mode }, true)
    void this.reconcileDrawings()
  }

  drawingTools(): DrawingToolDefinition[] { return this.views.active()?.adapter.drawingTools() ?? [] }
  setCursorMode(mode: ChartCursorMode): void {
    this.setDrawingTool(null)
    this.views.all().forEach((view) => {
      view.adapter.deselectDrawing()
      view.adapter.setCursorMode(mode)
    })
    this.setSnapshot({ cursorMode: mode, activeDrawingTool: null, selectedDrawing: null, drawingInspectorOpen: false }, true)
  }
  setDrawingTool(tool: string | null): void {
    if (tool) this.pause()
    if (tool && this.snapshot.drawingsHidden) this.setDrawingsHidden(false)
    if (tool && this.snapshot.cursorMode !== 'cross') this.views.all().forEach((view) => view.adapter.setCursorMode('cross'))
    this.views.active()?.adapter.setDrawingTool(tool)
    this.setSnapshot({ cursorMode: tool ? 'cross' : this.snapshot.cursorMode, activeDrawingTool: tool, areaZoomSelecting: false }, true)
  }
  deselectDrawing(): void { this.views.active()?.adapter.deselectDrawing() }
  deleteSelectedDrawing(): void { this.views.active()?.adapter.deleteSelectedDrawing() }
  lockSelectedDrawing(): void { this.views.active()?.adapter.lockSelectedDrawing() }
  deleteAllDrawings(): void { this.views.active()?.adapter.deleteAllDrawings() }
  updateSelectedDrawing(patch: DrawingAppearancePatch): void { this.views.active()?.adapter.updateSelectedDrawing(patch) }
  setNextDrawingAppearance(patch: DrawingAppearancePatch | null): void { this.views.active()?.adapter.setNextDrawingAppearance(patch) }
  copySelectedDrawing(): void {
    const drawing = this.views.active()?.adapter.copySelectedDrawing()
    if (drawing) this.drawingClipboard = structuredClone(drawing)
  }
  pasteDrawing(): void {
    if (this.drawingClipboard) this.views.active()?.adapter.pasteDrawing(structuredClone(this.drawingClipboard))
  }
  undoDrawing(): void { this.views.active()?.adapter.undoDrawing() }
  redoDrawing(): void { this.views.active()?.adapter.redoDrawing() }
  toggleDrawingsVisibility(): void { this.setDrawingsHidden(!this.snapshot.drawingsHidden) }
  setDrawingsHidden(hidden: boolean): void {
    this.views.all().forEach((view) => view.adapter.setDrawingsHidden(hidden))
    this.setSnapshot({ drawingsHidden: hidden, selectedDrawing: hidden ? null : this.snapshot.selectedDrawing, drawingInspectorOpen: hidden ? false : this.snapshot.drawingInspectorOpen }, true)
  }
  setAllDrawingsLocked(locked: boolean): void {
    this.views.all().forEach((view) => view.adapter.setAllDrawingsLocked(locked))
    this.setSnapshot({ drawingsLocked: locked, selectedDrawing: locked ? null : this.snapshot.selectedDrawing, drawingInspectorOpen: locked ? false : this.snapshot.drawingInspectorOpen }, true)
  }
  setKeepDrawing(enabled: boolean): void {
    this.views.all().forEach((view) => view.adapter.setKeepDrawing(enabled))
    this.setSnapshot({ keepDrawing: enabled }, true)
  }
  drawingCount(): number { return this.views.active()?.adapter.drawingCount() ?? 0 }
  moveChart(direction: 'left' | 'right', bars = 1): void {
    const adapter = this.views.active()?.adapter
    if (!adapter) return
    if (bars === 1 && adapter.nudgeSelectedDrawing(direction)) return
    adapter.panView(direction === 'left' ? -bars : bars)
  }
  nudgeDrawing(direction: 'up' | 'down'): boolean { return this.views.active()?.adapter.nudgeSelectedDrawing(direction) ?? false }
  zoomChart(factor: number): void { this.views.active()?.adapter.zoomView(factor) }
  beginAreaZoom(): void {
    this.pause()
    this.setDrawingTool(null)
    this.deselectDrawing()
    this.views.active()?.adapter.beginAreaZoom()
    this.setSnapshot({ areaZoomSelecting: true }, true)
  }
  resetAreaZoom(): void { this.views.active()?.adapter.resetAreaZoom() }
  toggleInvertScale(): void { this.views.active()?.adapter.toggleInvertScale() }
  togglePriceScaleMode(mode: 'logarithmic' | 'percentage'): void { this.views.active()?.adapter.togglePriceScaleMode(mode) }
  takeChartSnapshot(): void { this.views.active()?.adapter.takeSnapshot() }
  placePendingAtLast(side: OrderSide, type: Exclude<OrderType, 'market'>): void {
    const symbol = this.tradingSymbol()
    const source = symbol ? this.sourceForSymbol(symbol.symbol) : null
    const lastBar = source && symbol ? this.barAtCursor(source, symbol.symbol) : this.snapshot.lastBar
    if (!symbol || !lastBar) return
    this.placePending(side, type, lastBar.closeTicks * symbol.tickSize)
  }
  closeDrawingInspector(): void { this.setSnapshot({ drawingInspectorOpen: false }, true) }
  openDrawingInspector(): void {
    if (this.snapshot.selectedDrawing) this.setSnapshot({ drawingInspectorOpen: true }, true)
  }

  async resumeSession(session: ReplaySession, branch = false): Promise<void> {
    // Session cards may be interactive before the instrument registry and Home are ready.
    if (this.bootstrapPromise) await this.bootstrapPromise
    if (!this.snapshot.symbols.length && this.snapshot.status === 'error') return
    if (challengeRoute && (this.snapshot.sessionId || !challengeAllows(session.id,session.cursorTs) || isEvalActive())) return
    if (session.status === 'stopped' && session.studyPhase && session.studyPhase !== 'Discovery') {
      this.setSnapshot({ error: 'This research sample is locked. Start a new replay.' }, true)
      return
    }
    if (isEvalActive()) {
      await this.exitEvaluation()
      // Persistence/drawing failures intentionally leave the evaluation
      // active. Never overlap sources when the old owner could not exit.
      if (isEvalActive()) return
    }
    this.flushHomeSave(true)
    await this.deactivateReplaySession('paused', { preserveRisk: true })
    if (this.snapshot.sessionId) return
    this.branchStart = branch ? session.startTs : null
    this.checkpointId = typeof session.config?.checkpointId === 'string' ? session.config.checkpointId : undefined
    let recoveryPoint = challengeRoute ? null : await this.resolveWorkspaceRecoveryPoint({ kind: 'replay', id: session.id })
    // A newer server fill takes priority over an older recovery of an order
    // edited at the same cursor. Keep the layout; never reintroduce that order.
    if (recoveryPoint?.reason === 'crash-recovery' && session.config?.bySymbol &&
        recoveryPoint.checkpointId !== this.checkpointId && recoveryPoint.cursorTs <= session.cursorTs) {
      recoveryPoint = { ...recoveryPoint, fills: {}, cursorTs: session.cursorTs }
    }
    if (recoveryPoint && session.config?.bySymbol && recoveryPoint.cursorTs !== session.cursorTs && (recoveryPoint.cursorTs < session.cursorTs || recoveryPoint.reason !== 'trade-close')) recoveryPoint = null
    const recoveredPane = recoveryPoint?.layout.panes[recoveryPoint.layout.activePaneId]
      ?? (recoveryPoint ? Object.values(recoveryPoint.layout.panes)[0] : undefined)
    // session.symbol/recoveryPoint.symbol are legacy clock anchors, not data
    // owners. Prefer a symbol that actually belongs to the restored workspace.
    const symbolCode = recoveredPane?.symbol ?? recoveryPoint?.symbol ?? session.symbol
    const symbol = this.snapshot.symbols.find((item) => item.symbol === symbolCode)
    if (!symbol) {
      this.setSnapshot({ error: `Session symbol ${symbolCode} is unavailable` }, true)
      return
    }
    let trades: ClosedTrade[]
    try {
      trades = await fetchTrades(session.id)
    } catch {
      this.setSnapshot({ error: 'This session could not be activated because its trade history is unavailable.' }, true)
      return
    }
    if (recoveryPoint) recoveryPoint = recoverJournal(recoveryPoint, trades)
    // Never replace a more complete server journal with an older local layout.
    if (recoveryPoint && trades.length && Object.keys(recoveryPoint.fills).length) {
      const ids = new Set(Object.values(recoveryPoint.fills).flatMap(state => state.trades.map(t => t.id)))
      if (trades.some(t => !ids.has(t.id))) recoveryPoint = null
    }
    const checkpoint = recoveryPoint?.cursorTs ?? (session.cursorTs || session.startTs)
    if (outsideHistory(symbol, checkpoint)) {
      this.setSnapshot({ error: 'Session cursor is outside the available history. Reopen with data covering this session.' }, true)
      return
    }
    this.retainedSessionTrades = []
    if (recoveryPoint) this.prepareWorkspaceRestore(recoveryPoint)
    const useSavedRuntime = recoveryPoint && Object.keys(recoveryPoint.fills).length > 0
    const hasRecoveryTrades = recoveryPoint ? Object.values(recoveryPoint.fills).some((fill) => fill.trades.length > 0) : false
    const resolution = !challengeRoute && trades.length === 0 && !hasRecoveryTrades
      ? await this.resolveDataTimestamp(symbol, checkpoint, 'nearest')
      : { timestamp: checkpoint, calendarAvailable: true }
    const desiredTimeframe = recoveryPoint?.layout.panes[recoveryPoint.layout.activePaneId]?.timeframe ?? session.tf
    if (this.snapshot.symbol?.symbol !== symbol.symbol) {
      const active = this.views.active()
      if (active) active.timeframe = desiredTimeframe
      this.setSnapshot({ symbol, timeframe: desiredTimeframe }, true)
      await this.loadSymbol(symbol, resolution.timestamp)
    } else if (this.snapshot.timeframe !== desiredTimeframe) {
      await this.setTimeframe(desiredTimeframe)
    }
    await this.seek(resolution.timestamp)
    const active = this.snapshot.fill
    if (this.snapshot.status !== 'ready' || !active) return
    this.rewindFromTs = undefined
    // Resolve drawing buckets against the new owner, but notify subscribers
    // only once its journal is present. Restored trades are not new closes.
    this.snapshot = { ...this.snapshot, sessionId: session.id, sessionName: session.name, sessionStatus: 'active', replayMode: 'active', replayStartTs: session.startTs }
    if (recoveryPoint && useSavedRuntime) {
      this.prepareWorkspaceRestore(recoveryPoint)
      this.restoreWorkspaceRuntime(recoveryPoint)
    } else {
      const codes = new Set([active.config.symbol, ...runtimeSymbols(session), ...trades.map((trade) => trade.symbol)])
      const restored = new Map<string, FillEngineState>()
      for (const code of codes) {
        const meta = this.snapshot.symbols.find((item) => item.symbol === code)
        if (!meta) {
          this.setSnapshot({ error: 'A journal symbol is unavailable: ' + code, sessionId: null, sessionStatus: null, replayMode: 'inactive' }, true)
          return
        }
        const base = code === active.config.symbol ? active : this.createSymbolFill(meta, null)
        restored.set(code, restoreReplayRuntime(base, session, trades.filter((trade) => trade.symbol === code)))
      }
      const fill = restored.get(active.config.symbol)!
      const indicators = restoreReplayIndicators(session)
      const byView = restoreReplayIndicatorsByView(session)
      this.viewIndicators.clear()
      if (byView) {
        for (const [viewId, list] of Object.entries(byView)) {
          if (list.length > 0) this.viewIndicators.set(viewId, structuredClone(list))
        }
      } else if (indicators.length > 0) {
        this.viewIndicators.set(this.resolveIndicatorViewId(), structuredClone(indicators))
      }
      this.snapshot = { ...this.snapshot, fill, indicators: this.indicatorsForView(this.resolveIndicatorViewId()), indicatorsByView: this.serializeIndicatorsByView(), stats: journalStats(fill.trades) }
      this.symbolFills = restored
      if (recoveryPoint) {
        this.restoreDrawingDocuments(recoveryPoint)
        for (const view of this.views.all()) {
          const symbol = view.symbol()?.symbol
          if (symbol) this.reloadDrawingDocumentForView(symbol, view.id)
        }
      }
      this.fillSnapshots.clear()
      this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
    }
    const fill = this.snapshot.fill
    if (!fill) return
    this.emitSnapshot(true)
    const resumed = this.journal.collect(this.symbolFills)
    const unchanged = resumed.length === trades.length && trades.every((t, i) => t.id === resumed[i].id)
    this.persistedOwner = session.id
    this.persistedTrades = unchanged ? resumed : null
    try {
      await this.enqueueCheckpoint(session.id, this.snapshot.cursorTs, fill, 'active')
    } catch {
      this.setSnapshot({ sessionId: null, sessionStatus: null, replayMode: 'inactive', error: 'Resume failed. Refresh sessions and check the research lock and execution costs.' }, true)
      return
    }
    this.syncChartTradingState(true)
    this.views.setReplaySelection({ mode: 'active', timestamp: session.startTs })
    const latestTrade = this.journal.collect(this.symbolFills).reduce<EngineTrade | null>((latest, trade) => !latest || trade.exitTs > latest.exitTs ? trade : latest, null)
    this.views.focusTime(latestTrade?.exitTs ?? resolution.timestamp)
    await this.refreshIndicators()
    this.resetAllChartViews()
    if (!resolution.calendarAvailable) this.setSnapshot({ error: 'The trading calendar is unavailable; the chart opened on the closest bar returned by history.' }, true)
  }

  async syncEvaluationSession(): Promise<void> {
    if (challengeRoute) return
    const evaluation = getEvalState()
    if (evaluation.phase !== 'running' || evaluation.startTs === null) return
    const recoveryPoint = evaluation.accountId ? await this.resolveWorkspaceRecoveryPoint({ kind: 'eval', id: evaluation.accountId }) : null
    const recoveredPane = recoveryPoint?.layout.panes[recoveryPoint.layout.activePaneId]
      ?? (recoveryPoint ? Object.values(recoveryPoint.layout.panes)[0] : undefined)
    const recoveredSymbol = recoveredPane ? this.snapshot.symbols.find((item) => item.symbol === recoveredPane.symbol) : null
    const symbol = recoveredSymbol ?? this.views.active()?.symbol() ?? this.snapshot.symbol ?? this.snapshot.symbols.find((item) => item.symbol === 'NQ') ?? this.snapshot.symbols[0]
    if (!symbol) return
    const checkpoint = recoveryPoint?.cursorTs ?? evaluation.lastCursorTs ?? evaluation.startTs
    if (outsideHistory(symbol, checkpoint)) {
      this.setSnapshot({ error: 'Evaluation cursor is outside the available history. Reopen with data covering this evaluation.' }, true)
      return
    }
    if (recoveryPoint) this.prepareWorkspaceRestore(recoveryPoint)
    const recoveredTrades = recoveryPoint ? Object.values(recoveryPoint.fills).flatMap((fill) => fill.trades) : []
    const latestTradeTs = recoveredTrades.reduce<number | null>((latest, trade) => latest === null || trade.exitTs > latest ? trade.exitTs : latest, null)
      ?? evaluation.trades.reduce<number | null>((latest, trade) => latest === null || trade.exitTime > latest ? trade.exitTime : latest, null)
    const resolution = latestTradeTs !== null
      ? { timestamp: checkpoint, calendarAvailable: true }
      : await this.resolveDataTimestamp(symbol, checkpoint, 'at-or-after')
    this.setSnapshot({ symbol, activeSymbol: symbol }, true)
    await this.loadSymbol(symbol, resolution.timestamp)
    if (this.snapshot.status !== 'ready') return
    this.rewindFromTs = undefined
    this.snapshot = { ...this.snapshot, replayMode: 'active', replayStartTs: evaluation.startTs }
    if (recoveryPoint) {
      this.prepareWorkspaceRestore(recoveryPoint)
      this.restoreWorkspaceRuntime(recoveryPoint)
      await this.refreshIndicators()
    }
    this.emitSnapshot(true)
    this.views.setReplaySelection({ mode: 'active', timestamp: evaluation.startTs })
    this.views.focusTime(latestTradeTs ?? resolution.timestamp)
    this.resetAllChartViews()
    if (!resolution.calendarAvailable) this.setSnapshot({ error: 'The trading calendar is unavailable; the evaluation opened on the closest bar returned by history.' }, true)
    await this.ensureEvaluationSession()
    if (this.playRequestedWhileEvaluationResumes) this.play()
  }

  /**
   * Points the snapshot at the backend session backing this evaluation
   * account. The debounced persistence machinery keys purely off
   * `snapshot.sessionId`, so this is what makes eval trades reach the
   * server at all. The id is durable in the eval store, so resuming an
   * account reuses its session rather than minting a second one that would
   * receive a duplicate copy of the same journal.
   */
  private async ensureEvaluationSession(): Promise<void> {
    const evaluation = getEvalState()
    const symbol = this.snapshot.symbol
    if (evaluation.phase !== 'running' || !evaluation.config || evaluation.startTs === null || !symbol) return
    try {
      let sessionId = evaluation.sessionId
      if (!sessionId) {
        sessionId = await createSession(symbol.symbol, this.views.active()?.timeframe ?? this.snapshot.timeframe, evaluation.startTs, {
          kind: 'eval',
          initialBalanceCents: Math.round(evaluation.config.accountSize * 100),
          name: evaluation.name?.trim() || (evaluation.accountId ? `#${shortEvalAccountHash(evaluation.accountId)}` : undefined),
        })
        evaluation.attachSession(sessionId)
      }
      this.persistedTrades = null
      this.setSnapshot({ sessionId, sessionName: evaluation.name, sessionStatus: 'active' }, true)
      const fill = this.snapshot.fill
      if (fill) {
        await patchSession(sessionId, {
          cursorTs: this.snapshot.cursorTs,
          equityCents: fill.equityCents,
          status: 'active',
          config: serializeReplayRuntime(fill, this.snapshot.indicators, this.serializeIndicatorsByView()),
        })
      }
    } catch {
      this.setSnapshot({ error: 'Evaluation could not be saved to the server. It will continue locally.' }, true)
    }
  }

  private async resolveDataTimestamp(symbol: SymbolMeta, timestamp: number, direction: NearestDataDirection): Promise<DataTimestampResolution> {
    const baseTimeframe = replayBaseTimeframe(symbol)
    const range = symbol.ranges[baseTimeframe]
    if (!range) return { timestamp, calendarAvailable: false }
    const bounded = Math.max(range.from, Math.min(timestamp, range.to))
    try {
      // Chỉ mở rộng qua khoảng nghỉ dài khi trang gần cursor chưa đủ để chọn phiên.
      for (let radius = 7 * 86400; ; radius *= 2) {
        const from = Math.max(range.from, bounded - radius)
        const to = Math.min(range.to, bounded + radius)
        const calendar = await fetchCalendar(symbol.symbol, baseTimeframe, from, to)
        const nearest = nearestDataTimestamp(calendar, bounded, direction)
        if (nearest !== null && (direction === 'nearest' ? Math.abs(nearest - bounded) <= radius : nearest >= bounded)) {
          return { timestamp: nearest, calendarAvailable: true }
        }
        if (from === range.from && to === range.to) return { timestamp: nearest ?? bounded, calendarAvailable: true }
      }
    } catch {
      return { timestamp: bounded, calendarAvailable: false }
    }
  }

  private beginCursorLoad(): AbortController {
    // Hủy trang ở cursor cũ, không hủy lựa chọn khung thời gian của người dùng.
    for (const [id, timeframe] of this.requestedTimeframes) {
      this.cancelPendingTimeframeSwitch(id)
      const view = this.views.get(id)
      if (!view) continue
      view.prepareTimeframe(timeframe)
      this.clearIndicatorResults(view, true)
    }
    this.seekController?.abort()
    this.abortSourcePrefetch()
    this.abortPeerPrefetches()
    this.abortViewportLoads()
    this.clearIndicatorRefresh()
    for (const run of this.indicatorControllers.values()) run.abort()
    for (const run of this.timeframeControllers.values()) run.abort()
    this.timeframeControllers.clear()
    this.seekController = new AbortController()
    return this.seekController
  }

  private async loadSymbol(symbol: SymbolMeta, requestedStart?: number): Promise<void> {
    if (this.views.size() === 0) return
    const controller = this.beginCursorLoad()
    this.views.setReplaySelection({ mode: 'inactive' })
    this.setSnapshot({ status: 'loading', error: null, eagerState: 'idle', sessionId: null, sessionName: null, sessionStatus: null, replayMode: 'inactive', replayStartTs: null }, true)
    try {
      const baseTimeframe = replayBaseTimeframe(symbol)
      const range = symbol.ranges[baseTimeframe]
      if (!range) throw new Error(`${symbol.symbol} has no ${baseTimeframe} data range`)
      const fallbackStart = Math.max(range.from, range.to - 5 * 86400)
      const start = Math.min(range.to, Math.max(range.from, requestedStart ?? fallbackStart))
      const frame = await fetchBarsAt(symbol.symbol, baseTimeframe, start, 3000, initialAhead(symbol), controller.signal)
      if (controller.signal.aborted) return
      this.source = new BarSource(frame)
      this.cursorIndex = this.source.findIndex(start)
      this.startIndex = this.cursorIndex
      this.resetFillEngine()
      this.recenterViewportCache()
      const targetViews = this.views.all().filter((view) => (
        !view.isInitialized()
        || view.followsReplaySymbol()
        // An explicitly selected pane can show the same symbol as the
        // internal clock feed. It is neither a follower nor a peer, so it
        // must be included here or it keeps the pre-resume history window.
        || view.symbol()?.symbol === symbol.symbol
      ))
      await Promise.all(targetViews.map(async (view) => {
        if (!view.isInitialized()) await view.initialize(symbol)
        else if (view.symbol()?.symbol !== symbol.symbol) view.changeSymbol(symbol, [], undefined, true)
      }))
      if (controller.signal.aborted) return
      const cursorTs = this.source.at(this.cursorIndex)?.ts ?? start
      this.warmCursorFlow(cursorTs)
      const raw = this.rawHistory()
      await Promise.all([this.refreshPeerViewsAtCursor(cursorTs, controller.signal), ...targetViews.map(async (view) => {
        const { timeframe } = view
        const displayBars = await this.loadInitialDisplayHistory(view.id, timeframe, symbol, raw, cursorTs)
        if (controller.signal.aborted || this.views.get(view.id) !== view || view.timeframe !== timeframe || view.symbol() !== symbol) return
        view.rebuild(raw, symbol, false, displayBars)
      })])
      if (controller.signal.aborted) return
      this.snapshot = { ...this.snapshot, cursorTs }
      const evaluation = getEvalState()
      for (const view of this.views.all()) {
        const viewSymbol = view.symbol()
        if (viewSymbol) this.ensureSymbolFill(viewSymbol)
      }
      const activeSymbol = this.tradingSymbol()
      const activeFill = activeSymbol ? this.ensureSymbolFill(activeSymbol) : null
      this.snapshot = { ...this.snapshot, fill: activeFill, evalFill: evaluation.phase === 'running' ? this.aggregateEvaluationFill() : null }
      const last = this.source.at(this.cursorIndex)
      const activeSource = activeSymbol ? this.sourceForSymbol(activeSymbol.symbol) : null
      const activeLast = activeSource && activeSymbol ? this.barAtCursor(activeSource, activeSymbol.symbol, cursorTs) : last
      this.snapshot = { ...this.snapshot, cursorTs, lastBar: activeLast }
      this.syncChartTradingState(true)
      const evaluationActive = evaluation.phase === 'running'
      const replayMode: ReplayMode = evaluationActive ? 'active' : 'inactive'
      const replayStartTs = evaluationActive ? evaluation.startTs : null
      this.setSnapshot({ status: 'ready', cursorTs, sessionId: null, sessionName: null, sessionStatus: null, timeframe: this.views.active()?.timeframe ?? this.snapshot.timeframe, replayMode, replayStartTs }, true)
      this.views.setReplaySelection(replayMode === 'active' && replayStartTs !== null ? { mode: 'active', timestamp: replayStartTs } : { mode: 'inactive' })
      await Promise.all([this.reconcileDrawings(undefined, controller.signal), this.refreshIndicators()])
      if (!controller.signal.aborted) this.setSnapshot({ eagerState: 'ready' }, true)
    } catch (error) {
      if (controller.signal.aborted) return
      this.setSnapshot({ status: 'error', error: error instanceof Error ? error.message : `Could not load ${symbol.symbol}` }, true)
    } finally {
      if (this.seekController === controller) this.seekController = null
    }
  }

  private bindView(view: ChartViewController): void {
    const ownsTradingSurface = (): boolean => this.views.active()?.id === view.id
    view.adapter.onOrderLineMove((id, price) => { if (ownsTradingSurface()) this.moveOrderLine(id, price) })
    view.adapter.onOrderLineDragStart((id) => { if (ownsTradingSurface()) this.beginOrderEdit(id) })
    view.adapter.onOrderLineAction((action) => { if (ownsTradingSurface()) this.handleOrderLineAction(action) })
    view.adapter.onChartOrder((side, type, price) => { if (ownsTradingSurface()) this.placePending(side, type, price) })
    view.adapter.onDrawingsChanged((drawingId) => this.handleViewDrawingsChanged(view.id, drawingId))
    view.adapter.onDrawingSelection((drawing) => { if (this.views.active()?.id === view.id) this.handleDrawingSelection(drawing) })
    view.adapter.onDrawingEditRequest((drawing) => { if (this.views.active()?.id === view.id) this.setSnapshot({ selectedDrawing: drawing, drawingInspectorOpen: true }, true) })
    view.adapter.onDrawingToolChanged((tool) => {
      if (this.views.active()?.id !== view.id) return
      view.adapter.setNextDrawingAppearance(tool ? drawingStyleFor(view.id, tool) ?? null : null)
      this.setSnapshot({ activeDrawingTool: tool }, true)
    })
    view.adapter.onAreaZoomChanged((state) => { if (this.views.active()?.id === view.id) this.setSnapshot({ areaZoomSelecting: state.selecting, areaZoomed: state.zoomed }, true) })
    view.adapter.onViewportDemand((demand) => { void this.handleViewportDemand(view.id, demand) })
    view.adapter.onCrosshairSync((state) => { if (this.syncFlags.crosshair) this.views.syncCrosshair(view.id, state) })
    view.adapter.onViewportSync((state) => {
      this.scheduleHomeSave()
      if (this.syncFlags.dateRange) this.views.syncViewport(view.id, this.syncFlags.lockZoom ? state : { time: state.time })
    })
    view.adapter.onReplayBarSelect((timestamp) => { void this.selectReplayBar(timestamp) })
    view.setReplaySelection(this.currentReplaySelectionState())
  }

  private currentReplaySelectionState(): ReplaySelectionState {
    if (this.snapshot.replayMode === 'selecting') return { mode: 'selecting' }
    if (this.snapshot.replayMode === 'active' && this.snapshot.replayStartTs !== null) {
      return { mode: 'active', timestamp: this.snapshot.replayStartTs }
    }
    return { mode: 'inactive' }
  }

  private tradingSymbol(): SymbolMeta | null {
    return this.views.active()?.symbol() ?? this.snapshot.symbol
  }

  private sourceForSymbol(symbolCode: string): BarSource | null {
    if (this.snapshot.symbol?.symbol === symbolCode) return this.source
    return this.peerSources.get(symbolCode) ?? null
  }

  private pruneInactiveSymbolCaches(): void {
    const retainedSymbols = new Set<string>()
    const replaySymbol = this.snapshot.symbol?.symbol
    if (replaySymbol) retainedSymbols.add(replaySymbol)
    for (const view of this.views.all()) {
      const symbol = view.symbol()?.symbol
      if (symbol) retainedSymbols.add(symbol)
    }
    const retainedPeerSymbols = new Set(
      [...retainedSymbols].filter((symbol) => symbol !== replaySymbol),
    )
    pruneSymbolCache(this.peerSources, retainedPeerSymbols)
    pruneSymbolCache(this.drawingDocuments, retainedSymbols)
  }

  // Nến M1 của mã phụ chỉ được phép xuất hiện sau mẫu :55 của clock 5s.
  // Cùng một mốc cho chart, báo giá, khớp lệnh và hàng rào đồng bộ.
  private feedThrough(code: string, cursorTs: number): number {
    if (!this.snapshot.symbol?.ranges['5s'] || !this.minuteOnlySymbols.has(code)) return cursorTs
    return Math.floor((cursorTs + 5) / 60) * 60 - 60
  }

  private barAtCursor(source: BarSource, code: string, cursorTs = this.snapshot.cursorTs): Bar1m | null {
    const through = this.feedThrough(code, cursorTs)
    if (source.count === 0 || through < source.firstTs) return null
    return source.at(source.findIndex(through)) ?? null
  }

  private createSymbolFill(symbol: SymbolMeta, current: Bar1m | null, inherited?: FillEngineState): FillEngineState {
    const evaluation = getEvalState()
    const evalLimit = evaluation.phase === 'running' ? (evaluation.config?.maxPositionSize ?? 0) : 0
    const maxContracts = evalLimit > 0 ? Math.min(MAX_REPLAY_CONTRACTS, evalLimit) : MAX_REPLAY_CONTRACTS
    const executionCost = challengeRoute ? undefined : executionCostFor(symbol.symbol)
    const fill = createFillEngine({
      symbol: symbol.symbol,
      tickValueCents: Math.round(symbol.tickSize * symbol.pointValue * 100),
      commissionPerSideCents: Math.round((executionCost?.commissionPerSide ?? symbol.commissionPerSide) * 100),
      executionModel: challengeRoute ? undefined : inherited ? inherited.config.executionModel : loadExecutionModel(),
      slippageTicks: executionCost?.spreadTicks ?? symbol.defaultSlippageTicks,
      maxContracts,
      startingEquityCents: REPLAY_STARTING_EQUITY_CENTS,
    })
    return current ? stepFillEngine(fill, current) : fill
  }

  private ensureSymbolFill(symbol: SymbolMeta): FillEngineState | null {
    const existing = this.symbolFills.get(symbol.symbol)
    if (existing) return existing
    const source = this.sourceForSymbol(symbol.symbol)
    if (!source) return null
    const fill = this.createSymbolFill(symbol, this.barAtCursor(source, symbol.symbol), this.symbolFills.values().next().value)
    this.symbolFills.set(symbol.symbol, fill)
    return fill
  }

  private aggregateEvaluationFill(): EvalFillState | null {
    if (this.symbolFills.size === 0) return null
    let realizedCents = 0
    let unrealizedCents = 0
    for (const fill of this.symbolFills.values()) {
      realizedCents += fill.realizedCents
      unrealizedCents += fill.unrealizedCents
    }
    return {
      realizedCents,
      equityCents: REPLAY_STARTING_EQUITY_CENTS + realizedCents + unrealizedCents,
      trades: this.journal.collect(this.symbolFills),
    }
  }

  private closedTradeCount(fills: Map<string, FillEngineState> = this.symbolFills): number {
    let count = 0
    for (const fill of fills.values()) count += fill.trades.length
    return count
  }

  private currentSnapshotOwner(): SessionSnapshotOwner | null {
    const evaluation = getEvalState()
    if (evaluation.phase === 'running' && evaluation.accountId) return { kind: 'eval', id: evaluation.accountId }
    return this.snapshot.sessionId ? { kind: 'replay', id: this.snapshot.sessionId } : null
  }

  /**
   * Picks the better of the local (localStorage) and backend recovery
   * points for owner. The local read stays the offline-safe default:
   * fetchRemoteWorkspaceSnapshot never throws and returns null on any
   * failure or timeout, so an unreachable backend just falls back to
   * whatever this browser already had.
   */
  private async resolveWorkspaceRecoveryPoint(owner: SessionSnapshotOwner): Promise<SessionWorkspaceSnapshot | null> {
    const local = loadSessionWorkspaceSnapshot(owner)
    const remote = await fetchRemoteWorkspaceSnapshot(owner)
    if (!remote) return local
    if (!local) return remote.snapshot
    return compareSnapshotRank(remote.snapshot, local) > 0 ? remote.snapshot : local
  }

  private captureWorkspaceRecoveryPoint(
    reason: SessionWorkspaceSnapshot['reason'],
    checkpoint?: { cursorTs: number; fills: Map<string, FillEngineState> },
  ): void {
    const owner = this.currentSnapshotOwner()
    if (owner) this.saveWorkspaceRecoveryPoint(owner, reason, checkpoint)
  }

  // Only the owning session can publish an acknowledged branch point. A new
  // checkpoint token prevents a stale tab forking an older same-cursor fill.
  async branchPoint(): Promise<SessionWorkspaceSnapshot> {
    const {sessionId, sessionStatus} = this.snapshot
    if (challengeRoute || isEvalActive() || !sessionId || sessionStatus !== 'active' || this.branchStart !== null ||
        this.orderDraft || useUiStore.getState().blindReplay || useSealedSessions.getState().has(sessionId)) {
      throw Error('Use a named, unsealed replay without an unconfirmed ticket.')
    }
    this.pause()
    if (!await this.flushDrawingPersistence() || !await this.flushReplayCheckpoint()) throw Error('Save failed. Retry before branching.')
    if (sessionId !== this.snapshot.sessionId || this.snapshot.playing || this.persistTimer) throw Error('Session changed. Retry.')
    const point = this.saveWorkspaceRecoveryPoint({kind:'replay',id:sessionId},'crash-recovery')
    if (!point) throw Error('No active chart layout.')
    return point
  }

  private saveCrashPoint(): void {
    if (!this.snapshot.sessionId || this.snapshot.sessionStatus !== 'active' || challengeRoute || isEvalActive()) return
    this.captureWorkspaceRecoveryPoint('crash-recovery')
  }

  private saveWorkspaceRecoveryPoint(
    owner: SessionSnapshotOwner,
    reason: SessionWorkspaceSnapshot['reason'],
    checkpoint?: { cursorTs: number; fills: Map<string, FillEngineState> },
    forceRemote = false,
  ): SessionWorkspaceSnapshot | undefined {
    if (challengeRoute) return
    const layout = captureChartWorkspaceState()
    const symbol = this.snapshot.symbol
    if (!layout || !symbol) return

    const drawings: Record<string, SerializedDrawing[]> = {}
    for (const [drawingSymbol, document] of this.drawingDocuments) drawings[drawingSymbol] = structuredClone(snapshotDrawings(document))
    for (const view of this.views.all()) {
      const viewSymbol = view.symbol()
      if (viewSymbol && !drawings[viewSymbol.symbol]?.length) drawings[viewSymbol.symbol] = structuredClone(view.adapter.getDrawings())
    }
    const viewports = Object.fromEntries(this.views.all().map((view) => [view.id, { time: view.adapter.visibleRange() }]))
    const committed = owner.kind === 'replay' && owner.id === this.persistedOwner ? this.persistedTrades : null
    const recovery = recoveryFills(checkpoint?.fills ?? this.symbolFills, committed)
    const capturedAt = owner.kind === 'home'
      ? Math.max(Date.now(), (this.homeRecovery?.capturedAt ?? 0) + 1)
      : Date.now()
    const recoveryPoint: SessionWorkspaceSnapshot = {
      version: 1,
      owner,
      reason,
      ...(reason === 'crash-recovery' ? { checkpointId: this.checkpointId } : {}),
      capturedAt,
      cursorTs: checkpoint?.cursorTs ?? this.snapshot.cursorTs,
      replayMode: this.snapshot.replayMode === 'active' ? 'active' : 'inactive',
      replayStartTs: this.snapshot.replayStartTs,
      rewindFromTs: this.snapshot.replayMode === 'active' ? this.rewindFromTs : undefined,
      symbol: symbol.symbol,
      layout,
      viewports,
      drawings,
      ...recovery,
      indicators: structuredClone(this.snapshot.indicators),
      indicatorsByView: this.serializeIndicatorsByView(),
      preferences: {
        speed: this.snapshot.speed,
        stepTimeframe: this.snapshot.stepTimeframe,
        qty: this.snapshot.qty,
        drawingMode: this.snapshot.drawingMode,
        keepDrawing: this.snapshot.keepDrawing,
        drawingsLocked: this.snapshot.drawingsLocked,
        drawingsHidden: this.snapshot.drawingsHidden,
        indicatorsHidden: this.snapshot.indicatorsHidden,
      },
    }
    if (owner.kind === 'home') {
      this.homeRecovery = recoveryPoint
      this.homeRestoreChecked = true
    }
    if (!saveSessionWorkspaceSnapshot(recoveryPoint)) {
      this.setSnapshot({ error: 'The local recovery snapshot could not be saved. Check browser site-storage permissions.' }, true)
    }
    if (owner.kind === 'home') this.syncHomeWorkspaceSnapshot(recoveryPoint, forceRemote)
    else syncWorkspaceSnapshot(recoveryPoint)
    return recoveryPoint
  }

  private prepareWorkspaceRestore(recoveryPoint: SessionWorkspaceSnapshot): void {
    this.pendingWorkspaceRestore = recoveryPoint
    restoreChartWorkspaceState(recoveryPoint.layout)
    this.setMarketSession(recoveryPoint.layout.marketSession)
    this.setSyncFlags(recoveryPoint.layout.syncFlags)
  }

  private restoreDrawingDocuments(recoveryPoint: SessionWorkspaceSnapshot): void {
    for (const [symbol, drawings] of Object.entries(recoveryPoint.drawings)) {
      const existing = this.drawingDocuments.get(this.drawingDocumentKey(symbol)) ?? this.emptyDrawingDocument()
      existing.drawings = structuredClone(drawings)
      const fallback = recoveryPoint.layout.panes[recoveryPoint.layout.activePaneId]?.timeframe ?? this.snapshot.timeframe
      existing.createdTimeframes = recoverObjectFrames(drawings, existing.createdTimeframes, fallback)
      existing.previousIds = new Set(drawings.map((drawing) => drawing.id))
      const bucket = recoveryPoint.owner.kind === 'replay'
        ? `session:${recoveryPoint.owner.id}`
        : recoveryPoint.owner.kind === 'eval' ? `eval:${recoveryPoint.owner.id}` : 'home'
      existing.buckets = new Map(drawings.map((drawing) => [drawing.id, bucket]))
      this.drawingDocuments.set(this.drawingDocumentKey(symbol), existing)
    }
  }

  private restoreWorkspaceRuntime(recoveryPoint: SessionWorkspaceSnapshot): void {
    // Restoring the layout loads symbols and seeks, which reconciles server
    // drawings. Install the captured canonical document after that final seek.
    this.restoreDrawingDocuments(recoveryPoint)
    if (recoveryPoint.owner.kind !== 'home' || !this.homePreview) {
      if (recoveryPoint.owner.kind !== 'eval' && recoveryPoint.rewindFromTs !== undefined) {
        this.rewindFromTs = Math.max(this.rewindFromTs ?? 0, recoveryPoint.rewindFromTs)
      }
      this.symbolFills = new Map(Object.entries(structuredClone(recoveryPoint.fills)))
    }
    const activeSymbol = this.tradingSymbol() ?? this.snapshot.symbol
    const fill = activeSymbol ? this.symbolFills.get(activeSymbol.symbol) ?? null : null
    this.retainedSessionTrades = []
    this.orderDraft = null
    this.viewIndicators.clear()
    if (recoveryPoint.indicatorsByView) {
      for (const [viewId, list] of Object.entries(recoveryPoint.indicatorsByView)) {
        if (list.length > 0) this.viewIndicators.set(viewId, structuredClone(list))
      }
    } else if (recoveryPoint.indicators.length > 0) {
      const targetId = recoveryPoint.layout.activePaneId ?? this.resolveIndicatorViewId()
      this.viewIndicators.set(targetId, structuredClone(recoveryPoint.indicators))
    }
    const activeViewId = this.views.active()?.id ?? recoveryPoint.layout.activePaneId ?? null
    this.snapshot = {
      ...this.snapshot,
      journalRestoreCount: (this.snapshot.journalRestoreCount ?? 0) + 1,
      fill,
      evalFill: isEvalActive() ? this.aggregateEvaluationFill() : null,
      stats: fill ? journalStats(fill.trades) : EMPTY_STATS,
      activeViewId,
      indicators: this.indicatorsForView(this.resolveIndicatorViewId(activeViewId ?? undefined)),
      indicatorsByView: this.serializeIndicatorsByView(),
      speed: recoveryPoint.preferences.speed,
      stepTimeframe: recoveryPoint.preferences.stepTimeframe,
      qty: recoveryPoint.preferences.qty,
      drawingMode: recoveryPoint.preferences.drawingMode,
      keepDrawing: recoveryPoint.preferences.keepDrawing,
      drawingsLocked: recoveryPoint.preferences.drawingsLocked,
      drawingsHidden: recoveryPoint.preferences.drawingsHidden,
      indicatorsHidden: recoveryPoint.preferences.indicatorsHidden,
    }
    this.fillSnapshots.clear()
    this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
    this.views.all().forEach((view) => {
      view.adapter.setKeepDrawing(recoveryPoint.preferences.keepDrawing)
      view.adapter.setAllDrawingsLocked(recoveryPoint.preferences.drawingsLocked)
      view.adapter.setDrawingsHidden(recoveryPoint.preferences.drawingsHidden)
      this.applyWorkspaceRestoreToView(view)
    })
    this.syncChartTradingState(true)
  }

  private applyWorkspaceRestoreToView(view: ChartViewController): void {
    const recoveryPoint = this.pendingWorkspaceRestore
    if (!recoveryPoint) return
    const owner = this.currentSnapshotOwner()
    const ownerMatches = owner
      ? owner.kind === recoveryPoint.owner.kind && owner.id === recoveryPoint.owner.id
      : recoveryPoint.owner.kind === 'home'
    if (!ownerMatches) return
    const symbol = view.symbol()
    if (symbol && recoveryPoint.drawings[symbol.symbol]) this.reloadDrawingDocumentForView(symbol.symbol, view.id)
    const viewport = recoveryPoint.owner.kind === 'home' && !this.homePreview ? recoveryPoint.viewports[view.id] : undefined
    if (viewport) view.adapter.setViewportSync(viewport)
    else view.resetView()
  }

  private resetAllChartViews(): void {
    this.views.all().forEach((view) => view.resetView())
  }

  private normalizeReplaySelectionTimestamp(timestamp: number): number {
    if (!this.source || timestamp < this.source.firstTs || timestamp > this.source.lastTs) return timestamp
    const index = this.source.findIndex(timestamp)
    const current = this.source.at(index)
    const next = this.source.at(index + 1)
    return current && current.ts < timestamp && next ? next.ts : current?.ts ?? timestamp
  }

  private handleDrawingSelection(drawing: DrawingAppearance | null): void {
    this.setSnapshot({
      selectedDrawing: drawing,
      drawingInspectorOpen: drawing?.id === this.snapshot.selectedDrawing?.id ? this.snapshot.drawingInspectorOpen : false,
    }, true)
  }

  private resetFillEngine(): void {
    const symbol = this.snapshot.symbol
    if (!symbol) return
    this.orderDraft = null
    const current = this.source?.at(this.cursorIndex) ?? null
    const seeded = this.createSymbolFill(symbol, current)
    this.symbolFills.clear()
    this.symbolFills.set(symbol.symbol, seeded)
    this.snapshot = { ...this.snapshot, fill: seeded, evalFill: isEvalActive() ? this.aggregateEvaluationFill() : null, stats: EMPTY_STATS, lastBar: current }
    // A reset re-anchors the session, so every earlier snapshot is stale.
    this.fillSnapshots.clear()
    this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
  }

  private frame = (now: number): void => {
    if (!this.snapshot.playing) return
    recordPlaybackFrame(now, this.firstPlaybackFrame || now * 1000 - this.lastFrameAt > 1_000_000)
    this.firstPlaybackFrame = false
    const started = performance.now()
    // Quantize absolute timestamps, not deltas. Capping fractional deltas
    // loses a little time at each 250ms boundary and can miss a whole step.
    const stamp = Math.max(this.lastFrameAt, Math.round(now * 1000))
    const elapsed = Math.min(stamp - this.lastFrameAt, 250_000)
    this.lastFrameAt = stamp
    const step = 1_000_000
    if (this.snapshot.speed === 1 && this.playbackBatch) {
      this.accumulator = 0
    } else {
      this.accumulator = Math.min(this.accumulator + elapsed * this.snapshot.speed, MAX_DUE_PLAYBACK_TICKS * step)
    }
    const ticks = Math.floor(this.accumulator / step)
    const previousCursor = this.snapshot.cursorTs
    if (ticks > 0 && !this.playbackBatch) {
      this.accumulator -= ticks * step
      this.advancePlayback(this.stepBars(1, ticks))
    }
    const duration = performance.now() - started
    this.recordFrame(duration)
    // OHLC subscribers flush in the same turn. Never throttle the cursor
    // behind a committed candle, even when playback exceeds 10 ticks/s.
    const committed = previousCursor !== this.snapshot.cursorTs
    if (committed || started - this.lastEmitAt >= 100) this.emitSnapshot(committed)
    if (this.snapshot.playing) this.animationFrame = requestAnimationFrame(this.frame)
  }

  private advance(steps: number): void {
    if (!this.source || !this.snapshot.fill || this.views.size() === 0) return
    const previousCursorTs = this.snapshot.cursorTs
    const rawBars: Bar1m[] = []
    let processed = 0
    let blockedPeerSymbols: string[] = []
    let tradeCheckpoint: { cursorTs: number; fills: Map<string, FillEngineState> } | null = null
    let executionChanged = false
    for (let index = 0; index < steps; index += 1) {
      const bar = this.source.at(this.cursorIndex + 1)
      if (!bar) break
      if (challengeRoute && !challengeAllows(this.snapshot.sessionId,bar.ts)) {
        this.pause()
        if (!processed) return
        break
      }
      blockedPeerSymbols = this.peerSymbolsBehind(bar.ts)
      if (blockedPeerSymbols.length > 0) break
      this.cursorIndex += 1
      const tradesBeforeBar = this.closedTradeCount()
      for (const [fillSymbol, currentFill] of this.symbolFills) {
        const source = this.sourceForSymbol(fillSymbol)
        if (!source) continue
        const bars = fillSymbol === this.snapshot.symbol?.symbol
          ? [bar]
          : this.sourceBarsBetween(source, currentFill.lastTs, this.feedThrough(fillSymbol, bar.ts))
        let nextFill = currentFill
        for (const symbolBar of bars) {
          const before = nextFill
          nextFill = identifyExecutions(before, challengeRoute ? stepChallenge(before,symbolBar) : stepFillEngine(before, symbolBar))
          if (isEvent(before, nextFill)) {
            executionChanged = true
            this.recordTimelineFrame(before, nextFill, symbolBar.ts)
          }
        }
        if ((nextFill.rejectedOrders ?? 0) > (currentFill.rejectedOrders ?? 0)) {
          this.snapshot = { ...this.snapshot, error: challengeRoute ? 'Order canceled: price gap or challenge risk limit.' : fillSymbol + ': order rejected at execution (position limit).' }
        }
        this.symbolFills.set(fillSymbol, nextFill)
      }
      if (this.closedTradeCount() > tradesBeforeBar) {
        tradeCheckpoint = { cursorTs: bar.ts, fills: new Map(this.symbolFills) }
      }
      if (!isEvalActive()) this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
      rawBars.push(bar)
      this.viewportCache.append(bar)
      processed += 1
    }
    if (processed === 0 && blockedPeerSymbols.length > 0) {
      this.waitForPeerData(blockedPeerSymbols)
      return
    }
    if (processed === 0) {
      const shouldResume = this.snapshot.playing
      void this.prefetchSource(true)
      this.pause()
      if (!this.sourcePrefetchPromise) {
        this.setSnapshot({ status: 'ready', error: 'Replay reached the end of available data' }, true)
        return
      }
      this.resumeAfterSourcePrefetch = shouldResume
      this.setSnapshot({ status: 'buffering', error: 'Replay reached the end of the loaded data window' }, true)
      return
    }
    this.pruneFillSnapshots()
    const symbolCode = this.snapshot.symbol?.symbol
    // Every pane receives the same committed batch in the same engine turn.
    // Rendering fewer panes at high speed made the queues lossless, but the
    // charts could visibly disagree until pause — forbidden by the shared
    // cursor invariant.
    if (symbolCode) {
      this.views.pushRawBars(rawBars, symbolCode)
      publishAlertBars(symbolCode, rawBars)
    }
    const current = this.source.at(this.cursorIndex)
    const cursorTs = current?.ts ?? this.snapshot.cursorTs
    for (const [peerSymbol, peerSource] of this.peerSources) {
      if (peerSymbol === symbolCode) continue
      const peerBars = this.sourceBarsBetween(peerSource, this.feedThrough(peerSymbol, previousCursorTs), this.feedThrough(peerSymbol, cursorTs))
      if (peerBars.length > 0) {
        this.views.pushRawBars(peerBars, peerSymbol)
        publishAlertBars(peerSymbol, peerBars)
      }
    }
    const activeSymbol = this.tradingSymbol()
    const activeFill = activeSymbol ? this.symbolFills.get(activeSymbol.symbol) ?? null : null
    const activeSource = activeSymbol ? this.sourceForSymbol(activeSymbol.symbol) : null
    const activeBar = activeSource && activeSymbol ? this.barAtCursor(activeSource, activeSymbol.symbol, cursorTs) : current
    this.snapshot = {
      ...this.snapshot,
      fill: activeFill,
      evalFill: isEvalActive() ? this.aggregateEvaluationFill() : null,
      lastBar: activeBar,
      cursorTs,
      stats: activeFill ? journalStats(activeFill.trades) : EMPTY_STATS,
    }
    this.syncChartTradingState()
    this.scheduleSessionPersist()
    this.scheduleIndicatorRefresh()
    this.scheduleSecondsPaneRefresh()
    if (tradeCheckpoint) {
      this.captureWorkspaceRecoveryPoint('trade-close', tradeCheckpoint)
      this.saveActiveCheckpoint()
    } else if (executionChanged && !challengeRoute && !isEvalActive()) {
      this.saveActiveCheckpoint()
      this.saveCrashPoint()
    }
    this.prefetchPeerSources(cursorTs)
    void this.prefetchSource()
    if (blockedPeerSymbols.length > 0) this.waitForPeerData(blockedPeerSymbols)
  }

  private abortSourcePrefetch(): void {
    this.sourcePrefetchController?.abort()
    this.sourcePrefetchController = null
    this.sourcePrefetchPromise = null
    this.failedPrefetchSource = null
    this.resumeAfterSourcePrefetch = false
  }

  private abortPeerPrefetches(): void {
    this.peerPrefetchControllers.forEach((controller) => controller.abort())
    this.peerPrefetchControllers.clear()
    this.peerPrefetchPromises.clear()
    this.peerPrefetchFailures.clear()
    this.waitingForPeerData = false
    this.resumeAfterPeerPrefetch = false
  }

  /** Symbols whose loaded raw feed does not yet cover the requested cursor. */
  private peerSymbolsBehind(targetTs: number): string[] {
    const clockSymbol = this.snapshot.symbol?.symbol
    const lagging: string[] = []
    for (const [symbolCode, source] of this.peerSources) {
      if (symbolCode !== clockSymbol && source.lastTs < this.feedThrough(symbolCode, targetTs)) lagging.push(symbolCode)
    }
    return lagging
  }

  /**
   * Shared-cursor data barrier. No replay bar is committed while any visible
   * symbol is missing the corresponding time window. Fast playback therefore
   * applies backpressure to every chart and fill engine as one atomic stream.
   */
  private waitForPeerData(symbols: string[]): void {
    this.waitingForPeerData = true
    for (const symbol of symbols) this.peerPrefetchFailures.delete(symbol)
    const shouldResume = this.snapshot.playing
    this.prefetchPeerSources(this.snapshot.cursorTs)
    this.pause()
    this.resumeAfterPeerPrefetch = shouldResume
    this.setSnapshot({ status: 'buffering', error: `Synchronizing replay data: ${symbols.join(', ')}` }, true)
    this.finishPeerDataBarrier()
  }

  private finishPeerDataBarrier(): void {
    if (!this.waitingForPeerData || this.peerPrefetchPromises.size > 0 || !this.source) return
    const nextBar = this.source.at(this.cursorIndex + 1)
    const lagging = nextBar ? this.peerSymbolsBehind(nextBar.ts) : []
    if (lagging.length > 0) {
      // A very large replay step can require more than one 10k-bar page.
      // Continue paging until every peer covers the next shared cursor bar.
      if (!lagging.some(symbol => this.peerPrefetchFailures.has(symbol))) this.prefetchPeerSources(this.snapshot.cursorTs)
      if (this.peerPrefetchPromises.size === 0) {
        this.waitingForPeerData = false
        this.resumeAfterPeerPrefetch = false
        this.setSnapshot({ status: 'ready', error: `Replay paused: no data for ${lagging.join(', ')} at the next synchronized timestamp. Retry playback or change the pane.` }, true)
      }
      return
    }

    const shouldResume = this.resumeAfterPeerPrefetch
    this.waitingForPeerData = false
    this.resumeAfterPeerPrefetch = false
    this.setSnapshot({ status: 'ready', error: null }, true)
    if (shouldResume) this.play()
  }

  /**
   * Keeps every symbol feed represented by the workspace ahead of the shared
   * cursor. Session and evaluation modes use the same path: the clock feed
   * does not grant its symbol exclusive prefetch or chart-update ownership.
   */
  private prefetchPeerSources(cursorTs: number): void {
    for (const [symbolCode, source] of this.peerSources) {
      if (this.peerPrefetchPromises.has(symbolCode) || this.peerPrefetchFailures.has(symbolCode)) continue
      const symbol = this.snapshot.symbols.find((item) => item.symbol === symbolCode)
      const baseTimeframe = symbol ? replayBaseTimeframe(symbol) : null
      const range = symbol && baseTimeframe ? symbol.ranges[baseTimeframe] : null
      if (!symbol || !baseTimeframe || !range || source.count === 0 || source.lastTs >= range.to) continue
      const remaining = source.count - source.findIndex(cursorTs) - 1
      if (remaining > SOURCE_PREFETCH_REMAINING_BARS) continue

      const controller = new AbortController()
      this.peerPrefetchControllers.set(symbolCode, controller)
      const promise = fetchBarsAt(
        symbolCode,
        baseTimeframe,
        source.lastTs,
        0,
        SOURCE_PREFETCH_PAGE_BARS,
        controller.signal,
      ).then((frame) => {
        if (controller.signal.aborted || this.peerSources.get(symbolCode) !== source) return
        const clock = this.source
        const earliest = clock?.frame.ts[Math.max(0, this.cursorIndex - MAX_FILL_SNAPSHOTS)] ?? this.snapshot.cursorTs
        const drop = Math.max(0, source.findIndex(earliest) - MAX_VIEWPORT_RAW_BARS)
        const merged = source.append(frame, drop)
        if (merged === source) {
          this.peerPrefetchFailures.add(symbolCode)
          return
        }
        this.peerSources.set(symbolCode, merged)
        // Hàng rào giữ cursor đứng trước phần chưa có. Không dựng lại các pane
        // khác hoặc nạp lại lịch sử khi trang mới chỉ chứa dữ liệu tương lai.
        if (this.feedThrough(symbolCode, this.snapshot.cursorTs) > source.lastTs) {
          const raw = this.rawHistoryFromSource(merged, this.snapshot.cursorTs, symbol)
          this.views.rebuildSymbol(raw, symbol, true)
          void this.restoreDisplayHistory(this.peerViews().filter(view => view.symbol() === symbol), this.snapshot.cursorTs, true)
        }
      }).catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        this.peerPrefetchFailures.add(symbolCode)
        this.setSnapshot({ error: `${symbolCode} replay data could not be extended: ${error instanceof Error ? error.message : 'unknown error'}` }, true)
      }).finally(() => {
        if (this.peerPrefetchControllers.get(symbolCode) === controller) this.peerPrefetchControllers.delete(symbolCode)
        if (this.peerPrefetchPromises.get(symbolCode) === promise) this.peerPrefetchPromises.delete(symbolCode)
        this.finishPeerDataBarrier()
      })
      this.peerPrefetchPromises.set(symbolCode, promise)
    }
  }

  private prefetchSource(force = false): Promise<void> {
    if (this.sourcePrefetchPromise) return this.sourcePrefetchPromise
    const source = this.source
    const symbol = this.snapshot.symbol
    const baseTimeframe = symbol ? replayBaseTimeframe(symbol) : '1m'
    const range = symbol?.ranges[baseTimeframe]
    if (!source || !symbol || !range || source.count === 0 || source.lastTs >= range.to) return Promise.resolve()
    const remaining = source.count - this.cursorIndex - 1
    if (!force && (remaining > SOURCE_PREFETCH_REMAINING_BARS || this.failedPrefetchSource === source)) return Promise.resolve()

    const controller = new AbortController()
    this.sourcePrefetchController = controller
    const promise = fetchBarsAt(
      symbol.symbol,
      baseTimeframe,
      source.lastTs,
      0,
      SOURCE_PREFETCH_PAGE_BARS,
      controller.signal,
    ).then((frame) => {
      if (controller.signal.aborted || this.source !== source || this.snapshot.symbol?.symbol !== symbol.symbol) return
      // Retain full chart history even at the oldest rewindable fill. Display
      // history further left is paged separately and never drives execution.
      const drop = Math.max(0, this.cursorIndex - MAX_FILL_SNAPSHOTS - MAX_VIEWPORT_RAW_BARS)
      const merged = source.append(frame, drop)
      if (merged === source) {
        this.failedPrefetchSource = source
        if (this.snapshot.status === 'buffering' && !this.waitingForPeerData) {
          this.resumeAfterSourcePrefetch = false
          this.setSnapshot({ status: 'ready', error: 'No further replay bars are available' }, true)
        }
        return
      }
      if (drop) {
        this.cursorIndex -= drop
        this.startIndex = Math.max(0, this.startIndex - drop)
        const retained = new Map<number, Map<string, FillEngineState>>()
        for (const [index, fills] of this.fillSnapshots) if (index >= drop) retained.set(index - drop, fills)
        this.fillSnapshots = retained
      }
      this.failedPrefetchSource = null
      this.source = merged
      if (this.snapshot.status === 'buffering' && !this.waitingForPeerData) this.setSnapshot({ status: 'ready', error: null }, true)
      if (this.resumeAfterSourcePrefetch && !this.waitingForPeerData) {
        this.resumeAfterSourcePrefetch = false
        this.play()
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
      this.failedPrefetchSource = source
      if (this.snapshot.status === 'buffering' && !this.waitingForPeerData) {
        this.resumeAfterSourcePrefetch = false
        this.setSnapshot({ status: 'ready', error: error instanceof Error ? error.message : 'Could not load more replay data' }, true)
      }
    }).finally(() => {
      if (this.sourcePrefetchController === controller) this.sourcePrefetchController = null
      if (this.sourcePrefetchPromise === promise) this.sourcePrefetchPromise = null
    })
    this.sourcePrefetchPromise = promise
    return promise
  }

  private rebuildChart(): boolean {
    const source = this.source
    const symbol = this.snapshot.symbol
    if (!source || !symbol || this.views.size() === 0) return false
    this.abortViewportLoads()
    if (this.snapshot.status !== 'seeking') {
      for (const controller of this.timeframeControllers.values()) controller.abort()
      this.timeframeControllers.clear()
    }
    const seeking = this.snapshot.status === 'seeking'
    const last = source.at(this.cursorIndex)
    const cursorTs = last?.ts ?? this.snapshot.cursorTs
    for (const view of this.views.all()) {
      const previous = this.indicatorResultCursors.get(view.id)
      if (previous && (seeking || cursorTs < previous.cursorTs)) this.clearIndicatorResults(view, true)
    }
    this.views.rebuildSymbol(this.rawHistory(), symbol, !seeking)
    // Khi tua, phần dữ liệu cũ của mã phụ có thể cách đích nhiều năm.
    if (!seeking) this.rebuildPeerCharts(cursorTs, true)
    const previous = this.snapshot.cursorTs
    const newExposure = this.snapshot.replayMode === 'active' && !isEvalActive()
      && cursorTs < previous && previous > (this.rewindFromTs ?? -1)
    if (newExposure) this.rewindFromTs = previous
    const activeSymbol = this.tradingSymbol()
    const activeSource = activeSymbol && this.sourceForSymbol(activeSymbol.symbol)
    const lastBar = activeSource && activeSymbol ? this.barAtCursor(activeSource, activeSymbol.symbol, cursorTs) : last
    this.snapshot = { ...this.snapshot, cursorTs, lastBar }
    if (this.snapshot.status !== 'seeking') void this.restoreDisplayHistory(this.views.all(), cursorTs, true)
    this.syncChartTradingState()
    return newExposure
  }

  private rebuildSimulation(): void {
    this.resetFillEngine()
    if (!this.source || !this.snapshot.fill) return
    let fill = this.snapshot.fill
    for (let index = this.startIndex + 1; index <= this.cursorIndex; index += 1) {
      const bar = this.source.at(index)
      if (bar) fill = stepFillEngine(fill, bar)
    }
    this.snapshot = { ...this.snapshot, fill, stats: journalStats(fill.trades) }
  }

  private mutateFill(mutator: (state: FillEngineState) => FillEngineState): void {
    if (!this.canTrade()) return
    const symbol = this.tradingSymbol()
    if (!symbol) return
    const currentFill = this.symbolFills.get(symbol.symbol) ?? this.ensureSymbolFill(symbol)
    if (!currentFill) return
    try {
      const tradesBeforeMutation = this.closedTradeCount()
      const fill = identifyExecutions(currentFill, mutator(currentFill))
      if (challengeRoute) checkChallengeOrder(fill,this.snapshot.lastBar?.closeTicks)
      if (isEvent(currentFill, fill)) this.recordTimelineFrame(currentFill, fill, this.snapshot.lastBar?.ts ?? this.snapshot.cursorTs)
      this.symbolFills.set(symbol.symbol, fill)
      this.snapshot = { ...this.snapshot, fill, evalFill: isEvalActive() ? this.aggregateEvaluationFill() : null, error: null }
      // Orders placed while parked on this bar belong to this bar's state,
      // so a later step-back onto it restores them too.
      if (!isEvalActive()) this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
      this.scheduleSessionPersist()
      this.syncChartTradingState()
      this.emitSnapshot(true)
      if (this.closedTradeCount() > tradesBeforeMutation) this.captureWorkspaceRecoveryPoint('trade-close')
      else if (isEvent(currentFill, fill)) {
        this.saveActiveCheckpoint()
        this.saveCrashPoint()
      }
    } catch (error) {
      this.setSnapshot({ error: error instanceof Error ? error.message : 'Trading action failed' }, true)
    }
  }

  private amendOrderPrice(id: string, price: number): void {
    const symbol = this.tradingSymbol()
    if (!symbol) return
    this.mutateFill((state) => amendOrder(state, id, Math.round(price / symbol.tickSize)))
  }

  private priceFormatterFor(decimals: number): Intl.NumberFormat {
    if (this.priceFormatterCache?.decimals !== decimals) {
      this.priceFormatterCache = {
        decimals,
        formatter: new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
      }
    }
    return this.priceFormatterCache.formatter
  }

  private syncChartTradingState(force = false): void {
    const fill = this.snapshot.fill
    const symbol = this.tradingSymbol()
    if (this.views.size() === 0 || !fill || !symbol) return
    const positionQty = fill.position?.qty ?? null
    const positionPrice = fill.position?.avgPriceTicks ?? null

    // Markers/connections are O(closed trades) work — walking the journal,
    // folding in eval visuals, sorting — and are independent of unrealized
    // P&L, so they only need to be rebuilt when the trade set itself changed
    // (a new close, a rewind restoring an older journal, or the symbol
    // switching under this pane). unrealizedCents instead changes on nearly
    // every replay bar while a position is open; folding it into one combined
    // guard meant re-walking and re-sorting the whole trade history on every
    // such bar for a P&L number that only the position line displays.
    const tradesChanged = force
      || this.projectedTrades !== fill.trades
      || this.projectedHistory !== this.retainedSessionTrades
      || this.snapshot.cursorTs < this.projectedThrough || this.snapshot.cursorTs >= this.nextRetainedExit
      || this.projectedTradeSymbol !== symbol.symbol
    const linesChanged = tradesChanged
      || this.projectedOrders !== fill.orders
      || this.projectedPositionQty !== positionQty
      || this.projectedPositionPrice !== positionPrice
      || this.projectedRisk !== (fill.position?.initialRiskTicks ?? null)
      || this.projectedUnrealizedCents !== fill.unrealizedCents
      || this.projectedOrderDraft !== this.orderDraft
    if (!linesChanged) return

    if (tradesChanged) {
      this.projectedTrades = fill.trades
      this.projectedHistory = this.retainedSessionTrades
      this.projectedThrough = this.snapshot.cursorTs
      this.nextRetainedExit = Infinity
      const retainedTrades: EngineTrade[] = []
      if (this.retainedSessionTrades.length && !isEvalActive()) {
        const ids = new Set(fill.trades.map((trade) => trade.id))
        for (const trade of this.retainedSessionTrades) {
          if (trade.symbol !== symbol.symbol || ids.has(trade.id)) continue
          if (trade.exitTs <= this.snapshot.cursorTs) retainedTrades.push(trade)
          else this.nextRetainedExit = Math.min(trade.exitTs, this.nextRetainedExit)
        }
      }
      this.projectedTradeSymbol = symbol.symbol
      const markers: TradeMarker[] = []
      const connections: TradeConnection[] = []
      const priceFormatter = this.priceFormatterFor(symbol.priceDecimals)
      for (const trade of retainedTrades.length ? fill.trades.concat(retainedTrades) : fill.trades) {
        const entryPrice = trade.entryPriceTicks * symbol.tickSize
        const exitPrice = trade.exitPriceTicks * symbol.tickSize
        const tradeColor = trade.side === 'long' ? '#089981' : '#f23645'
        markers.push(executionMarker(trade.id, { time: trade.entryTs, price: entryPrice, text: `${trade.side === 'long' ? '+' : '-'}${trade.qty} @ ${priceFormatter.format(entryPrice)}`, color: tradeColor, shape: trade.side === 'long' ? 'arrowUp' : 'arrowDown' }))
        markers.push(executionMarker(trade.id, { time: trade.exitTs, price: exitPrice, text: `${trade.side === 'long' ? '-' : '+'}${trade.qty} @ ${priceFormatter.format(exitPrice)}`, color: tradeColor, shape: 'circle' }))
        connections.push({
          entryTime: trade.entryTs,
          entryPrice,
          exitTime: trade.exitTs,
          exitPrice,
          priceDecimals: symbol.priceDecimals,
          side: trade.side,
          initialStop: trade.initialStopTicks === null ? null : trade.initialStopTicks * symbol.tickSize,
          initialTakeProfit: trade.initialTakeProfitTicks === null ? null : trade.initialTakeProfitTicks * symbol.tickSize,
          protectionAdjustments: trade.protectionAdjustments.map((adjustment) => ({
            role: adjustment.role,
            time: adjustment.ts,
            price: adjustment.priceTicks * symbol.tickSize,
          })),
          exitReason: trade.exitReason,
        })
      }
      const savedEvalVisuals = this.evalTradeVisuals(symbol, priceFormatter, fill.trades)
      markers.push(...savedEvalVisuals.markers)
      connections.push(...savedEvalVisuals.connections)
      markers.sort((left, right) => left.time - right.time)
      this.projectedMarkers = markers
      this.projectedConnections = connections
    }

    this.projectedOrders = fill.orders
    this.projectedPositionQty = positionQty
    this.projectedPositionPrice = positionPrice
    this.projectedRisk = fill.position?.initialRiskTicks ?? null
    this.projectedUnrealizedCents = fill.unrealizedCents
    this.projectedOrderDraft = this.orderDraft
    const lines: OrderLine[] = []
    for (const order of fill.orders) {
      if (order.priceTicks === null || order.type === 'market') continue
      if (this.orderDraft?.sourceOrderIds.includes(order.id)) continue
      const price = order.priceTicks * symbol.tickSize
      lines.push({
        id: order.id,
        price,
        label: order.role === 'stopLoss' ? 'Stop Loss' : order.role === 'takeProfit' ? 'Take Profit' : `${order.side === 'buy' ? 'Buy' : 'Sell'} ${order.type === 'limit' ? 'Limit' : 'Stop'}`,
        color: order.role === 'stopLoss' ? '#ff9800' : order.role === 'takeProfit' ? '#089981' : '#2962ff',
        kind: order.role === 'stopLoss' ? 'stopLoss' : order.role === 'takeProfit' ? 'takeProfit' : order.type,
        editable: true,
        role: order.role,
        stage: 'working',
        qty: order.qty,
        priceLabel: price.toFixed(symbol.priceDecimals),
        maxQuantity: MAX_REPLAY_CONTRACTS,
      })
    }
    if (this.orderDraft) {
      const draft = this.orderDraft
      const toLine = (role: OrderTicketRole, priceTicks: number, color: string, label: string, kind: OrderLine['kind']): OrderLine => ({
        id: `ticket-${role === 'stopLoss' ? 'stop-loss' : role === 'takeProfit' ? 'take-profit' : 'entry'}`,
        price: priceTicks * symbol.tickSize,
        label,
        color,
        kind,
        editable: role !== 'entry' || draft.type !== 'market',
        side: draft.side,
        role,
        stage: 'draft',
        qty: draft.qty,
        priceLabel: (priceTicks * symbol.tickSize).toFixed(symbol.priceDecimals),
        showControls: role === 'entry',
        protectionEnabled: { stopLoss: draft.stopLossTicks !== null, takeProfit: draft.takeProfitTicks !== null },
        maxQuantity: MAX_REPLAY_CONTRACTS,
      })
      const entryColor = draft.side === 'buy' ? '#2962ff' : '#f23645'
      const orderTypeLabel = draft.type === 'market' ? 'Market' : draft.type === 'limit' ? 'Limit' : 'Stop'
      lines.push(toLine('entry', draft.entryPriceTicks, entryColor, `${draft.side === 'buy' ? 'Buy' : 'Sell'} ${orderTypeLabel}`, draft.type))
      if (draft.takeProfitTicks !== null) lines.push(toLine('takeProfit', draft.takeProfitTicks, '#089981', 'Take Profit', 'takeProfit'))
      if (draft.stopLossTicks !== null) lines.push(toLine('stopLoss', draft.stopLossTicks, '#ff9800', 'Stop Loss', 'stopLoss'))
    }
    const prefs = station()
    const sealed = !!this.snapshot.sessionId && useSealedSessions.getState().has(this.snapshot.sessionId)
    const privacy = useUiStore.getState().blindReplay || sealed ? 'hidden' : prefs.privacy
    if (fill.position) {
      const pnl = fill.unrealizedCents
      const result = openResult(fill, symbol, privacy)
      lines.unshift({
        id: 'position', price: fill.position.avgPriceTicks * symbol.tickSize,
        side: fill.position.qty > 0 ? 'buy' : 'sell',
        label: privacy === 'full'
          ? `${pnl >= 0 ? '+' : '−'}${(Math.abs(pnl) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol.currency}`
          : result,
        color: privacy === 'hidden' || result === '—' || pnl >= 0 ? '#2962ff' : '#f23645', kind: 'position', editable: false,
        role: 'position', stage: 'position', qty: Math.abs(fill.position.qty),
        priceLabel: (fill.position.avgPriceTicks * symbol.tickSize).toFixed(symbol.priceDecimals),
      })
    }
    const hide = privacy === 'hidden' || prefs.hideResults
    this.views.syncTrading(symbol.symbol, lines, hide ? [] : this.projectedMarkers, hide ? [] : this.projectedConnections)
  }

  // The fill engine restarts clean on every seek, so eval trades recorded
  // before the cursor only exist in the eval store — project them too.
  private evalTradeVisuals(symbol: SymbolMeta, priceFormatter: Intl.NumberFormat, fillTrades: EngineTrade[]): { markers: TradeMarker[]; connections: TradeConnection[] } {
    const evaluation = getEvalState()
    if (evaluation.trades.length === 0) return { markers: [], connections: [] }
    const fillTradeIds = new Set(fillTrades.map((trade) => trade.id))
    const markers: TradeMarker[] = []
    const connections: TradeConnection[] = []
    for (const trade of evaluation.trades) {
      if (trade.symbol !== symbol.symbol) continue
      if (trade.entryPriceTicks === undefined || trade.exitPriceTicks === undefined) continue
      if (trade.id && fillTradeIds.has(trade.id)) continue
      const entryTime = trade.entryTime ?? trade.exitTime
      const entryPrice = trade.entryPriceTicks * symbol.tickSize
      const exitPrice = trade.exitPriceTicks * symbol.tickSize
      const tradeColor = trade.side === 'short' ? '#f23645' : '#089981'
      const qty = trade.qty ?? 1
      markers.push(executionMarker(trade.id, { time: entryTime, price: entryPrice, text: `${trade.side === 'short' ? '-' : '+'}${qty} @ ${priceFormatter.format(entryPrice)}`, color: tradeColor, shape: trade.side === 'short' ? 'arrowDown' : 'arrowUp' }))
      markers.push(executionMarker(trade.id, { time: trade.exitTime, price: exitPrice, text: `${trade.side === 'short' ? '+' : '-'}${qty} @ ${priceFormatter.format(exitPrice)}`, color: tradeColor, shape: 'circle' }))
      connections.push({
        entryTime,
        entryPrice,
        exitTime: trade.exitTime,
        exitPrice,
        priceDecimals: symbol.priceDecimals,
        side: trade.side,
        initialStop: trade.initialStopTicks == null ? null : trade.initialStopTicks * symbol.tickSize,
        initialTakeProfit: trade.initialTakeProfitTicks == null ? null : trade.initialTakeProfitTicks * symbol.tickSize,
        protectionAdjustments: trade.protectionAdjustments?.map((adjustment) => ({
          role: adjustment.role,
          time: adjustment.ts,
          price: adjustment.priceTicks * symbol.tickSize,
        })) ?? [],
        exitReason: trade.exitReason ?? 'manual',
      })
    }
    return { markers, connections }
  }

  private rawHistory(_timeframe?: Timeframe): Bar1m[] {
    const cursorTs = this.source?.at(this.cursorIndex)?.ts ?? this.snapshot.cursorTs
    return this.viewportCache.values(cursorTs || Number.MAX_SAFE_INTEGER)
  }

  private rawHistoryFromSource(source: BarSource, clockTs: number, symbol: SymbolMeta): Bar1m[] {
    const cursorTs = this.feedThrough(symbol.symbol, clockTs)
    if (source.count === 0 || cursorTs < source.firstTs) return []
    const end = source.findIndex(cursorTs)
    const from = Math.max(0, end - MAX_VIEWPORT_RAW_BARS + 1)
    const bars: Bar1m[] = []
    for (let index = from; index <= end; index += 1) {
      const bar = source.at(index)
      if (bar && bar.ts <= cursorTs) bars.push(bar)
    }
    return bars
  }

  private sourceBarsBetween(source: BarSource, fromExclusive: number, toInclusive: number): Bar1m[] {
    if (source.count === 0 || toInclusive <= fromExclusive || toInclusive < source.firstTs || fromExclusive >= source.lastTs) return []
    const bars: Bar1m[] = []
    let index = source.findIndexAtOrAfter(fromExclusive + 1)
    while (index < source.count) {
      const bar = source.at(index)
      if (!bar || bar.ts > toInclusive) break
      if (bar.ts > fromExclusive) bars.push(bar)
      index += 1
    }
    return bars
  }

  private peerViews(): ChartViewController[] {
    const replaySymbol = this.snapshot.symbol?.symbol
    return this.views.all().filter((view) => {
      const symbol = view.symbol()?.symbol
      return Boolean(symbol && symbol !== replaySymbol)
    })
  }

  private rebuildPeerCharts(cursorTs: number, preserveViewport: boolean): void {
    for (const view of this.peerViews()) {
      const symbol = view.symbol()
      const source = symbol ? this.peerSources.get(symbol.symbol) : undefined
      if (!symbol || !source) continue
      view.rebuild(this.rawHistoryFromSource(source, cursorTs, symbol), symbol, preserveViewport)
      view.syncEconomicEventMarkers(this.economicEventMarkers)
    }
  }

  private async replaceSessionHistory(view: ChartViewController, symbol: SymbolMeta, cursor: number): Promise<void> {
    const session = this.marketSession
    const timeframe = view.timeframe
    const page = await this.loadInitialDisplayHistory(view.id, timeframe, symbol, [], cursor)
    const source = this.sourceForSymbol(symbol.symbol)
    if (!source || session !== this.marketSession || view !== this.views.get(view.id) || view.symbol() !== symbol ||
      view.timeframe !== timeframe || this.snapshot.cursorTs < cursor || this.timeframeControllers.has(view.id)) return
    const raw = this.rawHistoryFromSource(source, this.snapshot.cursorTs, symbol)
    view.rebuild(raw, symbol, false, page)
    view.syncEconomicEventMarkers(this.economicEventMarkers)
    this.syncChartTradingState(true)
  }

  private async restoreDisplayHistory(views: ChartViewController[], cursorTs: number, preserveViewport: boolean): Promise<void> {
    // A short raw window can cover just one RTH candle, even at intraday
    // resolutions. Restore its prefix and the elapsed portion of this minute.
    const session = this.marketSession
    await Promise.all(views.map(async view => {
      const { timeframe } = view
      const symbol = view.symbol()
      if (!symbol || !view.needsCursorHistory(this.pageSize(view.id))) return
      const range = symbol.ranges[timeframe.endsWith('s') ? '5s' : '1m']
      if (!range) return
      const source = this.snapshot.symbol?.symbol === symbol.symbol ? this.source : this.peerSources.get(symbol.symbol)
      if (!source || (source.firstTs <= range.from && cursorTs <= source.lastTs && source.findIndex(cursorTs) < MAX_VIEWPORT_RAW_BARS)) return
      const page = await this.loadInitialDisplayHistory(view.id, timeframe, symbol, [], cursorTs)
      if (!page || this.views.get(view.id) !== view || view.symbol() !== symbol || view.timeframe !== timeframe || this.marketSession !== session || this.snapshot.cursorTs < cursorTs) return
      const raw = this.snapshot.symbol?.symbol === symbol.symbol ? this.rawHistory() : this.rawHistoryFromSource(source, this.snapshot.cursorTs, symbol)
      if (this.snapshot.cursorTs > cursorTs && raw.length && raw[0].ts > cursorTs) return
      view.rebuild(raw, symbol, preserveViewport, page)
    }))
  }

  private peerSourceAt(symbol: SymbolMeta, cursorTs: number, signal: AbortSignal): Promise<BarSource> {
    const cached = this.peerSources.get(symbol.symbol)
    if (cached && cursorTs >= cached.firstTs && cursorTs <= cached.lastTs) return Promise.resolve(cached)
    return this.peerPages.read(JSON.stringify([symbol.symbol, cursorTs]), signal, async shared =>
      new BarSource(await fetchBarsAt(symbol.symbol, replayBaseTimeframe(symbol), cursorTs, 3000, initialAhead(symbol), shared)))
  }

  private async refreshPeerViewsAtCursor(cursorTs: number, signal: AbortSignal): Promise<void> {
    const views = this.peerViews()
    if (views.length === 0) return
    await Promise.all(views.map(async (view) => {
      const symbol = view.symbol()
      if (!symbol) return
      const timeframe = view.timeframe
      const source = await this.peerSourceAt(symbol, cursorTs, signal)
      if (signal.aborted || this.views.get(view.id) !== view || view.symbol() !== symbol) return
      this.peerSources.set(symbol.symbol, source)
      const raw = this.rawHistoryFromSource(source, cursorTs, symbol)
      const displayBars = await this.loadInitialDisplayHistory(view.id, timeframe, symbol, raw, cursorTs)
      if (signal.aborted || this.views.get(view.id) !== view || view.symbol() !== symbol || view.timeframe !== timeframe) return
      view.rebuild(raw, symbol, false, displayBars)
      view.syncEconomicEventMarkers(this.economicEventMarkers)
    }))
  }

  private pageSize(viewId: string): number {
    // One screen plus a screen in reserve at the default eight-pixel density.
    const width = this.views.get(viewId)?.element.clientWidth ?? 0
    return Math.min(2000, Math.max(VIEWPORT_PAGE_BARS, Math.ceil(width / 4)))
  }

  private async fetchCursorHistory(timeframe: Timeframe, symbol: SymbolMeta, cursorTs: number, signal: AbortSignal, pageBars: number): Promise<CursorChartHistory> {
    const throughTs = chartHistoryCutoff(timeframe, symbol, this.feedThrough(symbol.symbol, cursorTs))
    const key = JSON.stringify([symbol.symbol, timeframe, throughTs, pageBars, this.marketSession])
    return this.cursorPages.read(key, signal, async shared => {
      const page = await this.viewportClient.load({
        symbol: symbol.symbol, visibleTimeframe: timeframe, direction: 'before',
        anchorTs: throughTs, pageBars, maxTs: throughTs,
        tickSize: symbol.tickSize, marketSession: this.marketSession,
      }, shared)
      return { bars: page.bars.filter(bar => bar.time <= throughTs), throughTs }
    })
  }

  private async loadInitialDisplayHistory(
    viewId: string,
    timeframe: Timeframe,
    symbol: SymbolMeta,
    raw: Bar1m[],
    cursorTs = this.snapshot.cursorTs,
  ): Promise<CursorChartHistory | undefined> {
    const estimatedBars = raw.length / Math.max(1, timeframeSeconds(timeframe) / timeframeSeconds(replayBaseTimeframe(symbol)))
    const pageBars = this.pageSize(viewId)
    if (this.marketSession === 'eth' && estimatedBars >= pageBars) return undefined
    const controller = new AbortController()
    this.timeframeControllers.get(viewId)?.abort()
    this.timeframeControllers.set(viewId, controller)
    try {
      const page = await this.fetchCursorHistory(timeframe, symbol, cursorTs, controller.signal, pageBars)
      if (controller.signal.aborted || this.timeframeControllers.get(viewId) !== controller) return undefined
      return page
    } catch (error) {
      if (!controller.signal.aborted && !raw.length) this.setSnapshot({ eagerState: 'error', error: error instanceof Error ? error.message : 'Could not load chart history' }, true)
      return undefined
    } finally {
      if (this.timeframeControllers.get(viewId) === controller) this.timeframeControllers.delete(viewId)
    }
  }

  private recenterViewportCache(): void {
    if (!this.source) return
    const from = Math.max(0, this.cursorIndex - MAX_VIEWPORT_RAW_BARS + 1)
    const bars: Bar1m[] = []
    for (let index = from; index <= this.cursorIndex; index += 1) {
      const bar = this.source.at(index)
      if (bar) bars.push(bar)
    }
    // Built by walking BarSource forward, so already ascending by ts.
    this.viewportCache.replaceSorted(bars)
    this.snapshot = { ...this.snapshot, viewportCachedBars: this.viewportCache.count }
  }

  private ensureCursorViewport(): void {
    if (this.viewportCache.contains(this.snapshot.cursorTs)) return
    this.recenterViewportCache()
    this.rebuildChart()
  }

  private abortViewportLoads(): void {
    this.viewportRequests.forEach(({ controller }) => controller.abort())
    this.viewportRequests.clear()
  }

  private async handleViewportDemand(viewId: string, demand: ViewportDemand): Promise<void> {
    const view = this.views.get(viewId)
    const symbol = view?.symbol() ?? null
    if (!view || !symbol || this.snapshot.status !== 'ready') return
    // Bound paging by whichever raw dataset this pane's own timeframe
    // aggregates from — a seconds-unit pane's earliest available bucket is
    // ranges['5s'], not ranges['1m'] (see bars.BaseTimeframe server-side).
    const range = symbol.ranges[parseTimeframe(view.timeframe)?.unit === 's' ? '5s' : '1m']
    if (!range) return
    if (demand.direction === 'before' && (demand.anchorTs <= range.from || view.historyStart === demand.anchorTs)) {
      view.markHistoryStart(demand.anchorTs)
      return
    }
    if (demand.direction === 'after') {
      if (view.atReplayEdge(demand.anchorTs)) return
      // A weekly/monthly bucket can begin before the first actual trade.
      const source = this.sourceForSymbol(symbol.symbol)
      const bar = source ? this.barAtCursor(source, symbol.symbol) : null
      const forming = bar && aggregateRange([bar], view.timeframe, symbol, symbol.tickSize, this.marketSession)[0]
      if (forming && demand.anchorTs >= forming.time) return
    }
    if (this.timeframeControllers.has(viewId)) return

    const pending = this.viewportRequests.get(viewId)
    if (pending?.demand.direction === demand.direction && pending.demand.anchorTs === demand.anchorTs) return
    pending?.controller.abort()
    const controller = new AbortController()
    this.viewportRequests.set(viewId, { controller, demand })
    const revision = view.historyRevision
    const timeframe = view.timeframe
    const marketSession = this.marketSession
    const pageBars = Math.min(1500, Math.max(VIEWPORT_PAGE_BARS, Math.ceil(view.element.clientWidth / 2)))
    this.setSnapshot({ eagerState: 'loading' }, true)
    try {
      const page = await this.viewportClient.load({
        symbol: symbol.symbol,
        visibleTimeframe: view.timeframe,
        direction: demand.direction,
        anchorTs: demand.anchorTs,
        pageBars,
        maxTs: chartHistoryCutoff(view.timeframe, symbol, this.feedThrough(symbol.symbol, this.snapshot.cursorTs)),
        tickSize: symbol.tickSize,
        marketSession: this.marketSession,
      }, controller.signal)
      if (controller.signal.aborted || this.views.get(viewId) !== view || view.symbol() !== symbol || view.timeframe !== timeframe || this.marketSession !== marketSession) return
      if (revision !== view.historyRevision) {
        this.setSnapshot({ eagerState: 'ready' }, true)
        return
      }
      if (demand.direction === 'after' && !page.hasMore && !page.bars.some(b => b.time > demand.anchorTs)) {
        view.focusTime(this.snapshot.cursorTs)
        this.setSnapshot({ eagerState: 'ready' }, true)
        return
      }
      const through = this.feedThrough(symbol.symbol, this.snapshot.cursorTs)
      const spoilerSafeBars = page.bars.filter((bar) => bar.time <= through)
      if (demand.direction === 'before' && !page.hasMore) view.markHistoryStart(spoilerSafeBars[0]?.time ?? demand.anchorTs)
      this.views.mergeViewportPage(viewId, spoilerSafeBars, demand.direction)
      this.reloadDrawingDocumentForView(symbol.symbol, viewId)
      this.setSnapshot({ eagerState: 'ready', viewportCachedBars: this.viewportCache.count }, true)
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
      this.setSnapshot({ eagerState: 'error', error: error instanceof Error ? error.message : 'Could not load chart history' }, true)
    } finally {
      if (this.viewportRequests.get(viewId)?.controller === controller) this.viewportRequests.delete(viewId)
    }
  }

  private readonly frameWrites = new Set<Promise<void>>()
  private frameSerial = 0

  private recordTimelineFrame(before: FillEngineState, after: FillEngineState, ts: number, review=false): void {
    const { sessionId, sessionStatus } = this.snapshot
    if (!sessionId || sessionStatus !== 'active' || challengeRoute || isEvalActive() || !this.views.size()) return
    const source = this.sourceForSymbol(after.config.symbol)
    if (!source || !source.count) return
    const view = this.views.all().find(v => v.symbol()?.symbol === after.config.symbol)
    const frame = { sessionId, source, ts, before, after, review, tf: view?.timeframe ?? this.snapshot.timeframe,
      drawings: view?.adapter.getDrawings() ?? [], indicators: view ? this.indicatorsForView(view.id) : [] }
    const write = takeFrames(frame, ++this.frameSerial).then(() => {
      if (sessionId === this.snapshot.sessionId) window.dispatchEvent(new Event('replay:frames-saved'))
    }, err => {
      if (sessionId === this.snapshot.sessionId) this.setSnapshot({error: 'Screenshot not saved: ' + String(err)}, true)
    }).finally(() => this.frameWrites.delete(write))
    this.frameWrites.add(write)
  }

  private scheduleSessionPersist(): void {
    if (!this.snapshot.sessionId || this.snapshot.sessionStatus !== 'active') return
    if (!this.snapshot.persistencePending) this.setSnapshot({ persistencePending: true }, false)
    if (challengeRoute && !this.snapshot.playing) {
      if (this.persistTimer) clearTimeout(this.persistTimer)
      this.persistTimer = null
      this.saveActiveCheckpoint()
      return
    }
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.saveActiveCheckpoint()
    }, 1000)
  }

  private saveActiveCheckpoint(): void {
    const { sessionId, cursorTs, fill, sessionStatus } = this.snapshot
    if (!sessionId || !fill || sessionStatus !== 'active') return
    const write = this.enqueueCheckpoint(sessionId, cursorTs, fill, 'active')
    void write.then(() => {
      if (this.snapshot.sessionId === sessionId && this.writes === write && !this.persistTimer) {
        this.setSnapshot({ persistencePending: false }, true)
      }
    }, () => {
      if (this.snapshot.sessionId === sessionId) this.setSnapshot({ persistencePending: true, error: 'Journal sync failed. Pause to retry.' }, true)
    })
  }

  private enqueueCheckpoint(sessionId: string, cursorTs: number, fill: FillEngineState, status: ReplaySession['status']): Promise<void> {
    const journal = this.journal.collect(this.symbolFills)
    const runtime = serializeReplayRuntime(fill, this.snapshot.indicators, this.serializeIndicatorsByView(), this.symbolFills)
    const config = challengeRoute || isEvalActive() ? runtime : { ...runtime, checkpointId: this.checkpointId = crypto.randomUUID() }
    const equityCents = this.aggregateEvaluationFill()?.equityCents ?? fill.equityCents
    const rewindFromTs = this.snapshot.replayMode === 'inactive' ? undefined : this.rewindFromTs
    // Append an unchanged immutable prefix by tail identity. A rewind, pane
    // reorder or new owner needs a full reconciliation, not an append.
    const save = async () => {
      if (challengeRoute) return saveChallenge(sessionId,cursorTs,fill,status,config)
      const before = this.persistedOwner === sessionId ? this.persistedTrades : null
      const toRow = (trade: EngineTrade): ClosedTrade => ({ ...trade, sessionId, createdAt: trade.exitTs })
      const patch = { cursorTs, equityCents, status, config, rewindFromTs }
      if (before?.length && before.length < journal.length && before.every((trade, i) => trade === journal[i])) {
        const journalAppend = { baseCount: before.length, afterId: before[before.length - 1].id, trades: journal.slice(before.length).map(toRow) }
        await patchSession(sessionId, { ...patch, journalAppend })
      } else {
        if (before !== journal) await putTrades(sessionId, journal.map(toRow))
        await patchSession(sessionId, patch)
      }
      this.persistedOwner = sessionId
      this.persistedTrades = journal
    }
    this.writes = this.writes.then(save, save)
    return this.writes
  }

  /**
   * Bounds the snapshot ring to the same window the raw bar cache keeps.
   *
   * Peels only the leading run of now-too-old entries instead of scanning
   * every key: fillSnapshots' insertion order is always ascending (see the
   * field's own doc comment for why), so the oldest survivor is always
   * first, and the loop can stop the instant it sees one that's still in
   * bounds. The previous version scanned the entire map on every call — up
   * to ~6,000 keys, every single replay frame — to find and delete the one
   * entry that had just aged out.
   */
  private pruneFillSnapshots(): void {
    if (this.fillSnapshots.size <= MAX_FILL_SNAPSHOTS) return
    const floor = this.cursorIndex - MAX_FILL_SNAPSHOTS
    for (const index of this.fillSnapshots.keys()) {
      if (index >= floor) break
      this.fillSnapshots.delete(index)
    }
  }

  async pauseForNavigation(): Promise<boolean> {
    if (this.snapshot.replayMode === 'active' || this.snapshot.playing) this.pause()
    if (!await this.flushDrawingPersistence()) {
      this.setSnapshot({ error: 'Could not save drawings. Please retry.' }, true)
      return false
    }
    if (!this.snapshot.sessionId || isEvalActive()) return true
    const owner = this.snapshot.sessionId
    if (!await this.checkpointSession('active') || owner !== this.snapshot.sessionId || this.snapshot.playing || this.persistTimer) return false
    this.setSnapshot({ persistencePending: false }, true)
    return true
  }

  async flushReplayCheckpoint(): Promise<boolean> {
    const owner = this.snapshot.sessionId
    this.pause()
    return await this.checkpointSession('paused') && owner === this.snapshot.sessionId
  }

  private handlePageHide = (): void => {
    // Flat sessions keep the last closed trade as their review anchor.
    if (this.hasTradingRisk()) this.saveCrashPoint()
    this.flushHomeSave(true)
    void this.checkpointSession('paused')
  }

  private async checkpointSession(status: ReplaySession['status']): Promise<boolean> {
    const { sessionId, cursorTs, fill } = this.snapshot
    if (!sessionId || !fill) return true
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    try {
      await this.enqueueCheckpoint(sessionId, cursorTs, fill, status)
      if (this.frameWrites.size) await Promise.all(this.frameWrites)
      this.retainedSessionTrades = this.journal.collect(this.symbolFills)
      return true
    } catch {
      this.setSnapshot({ error: 'Session could not be saved. It remains open so you can retry.', persistencePending: true }, true)
      return false
    }
  }

  private async deactivateReplaySession(
    status: 'paused' | 'stopped',
    options: {
      returnToLatest?: boolean
      drawingsFlushed?: boolean
      snapshotOnExit?: boolean
      restoreHomeAfterExit?: boolean
      forceHomeRestore?: boolean
      preserveRisk?: boolean
    } = {},
  ): Promise<void> {
    cancelAnimationFrame(this.animationFrame)
    this.seekController?.abort()
    this.resumeAfterSourcePrefetch = false
    this.resumeAfterPeerPrefetch = false
    this.views.flushRawBars()
    const detachedSessionId = this.snapshot.sessionId
    const hadSession = detachedSessionId !== null
    this.playRequestedWhileEvaluationResumes = false
    this.setSnapshot({ playing: false }, true)
    if (!options.drawingsFlushed && !await this.flushDrawingPersistence()) {
      this.setSnapshot({ error: 'Session drawings could not be saved. The session remains open so you can retry.' }, true)
      return
    }
    if (options.snapshotOnExit) {
      for (const fill of this.symbolFills.values()) {
        if (fill.trades.length) this.recordTimelineFrame(fill, fill, fill.lastTs, true)
      }
    }
    if (!options.preserveRisk) this.cancelActiveOrders()
    if (options.snapshotOnExit) this.captureWorkspaceRecoveryPoint('explicit-exit')
    if (!await this.checkpointSession(status)) return
    if (options.preserveRisk) this.saveCrashPoint()
    this.createSessionOnSelection = false
    this.orderDraft = null
    this.setSnapshot({ playing: false, sessionStatus: hadSession ? status : null, replayMode: 'inactive', replayStartTs: null }, true)
    this.syncChartTradingState(true)
    this.views.setReplaySelection({ mode: 'inactive' })
    if (this.snapshot.sessionId === detachedSessionId && this.snapshot.sessionStatus === status) {
      this.branchStart = null
      this.checkpointId = undefined
      this.setSnapshot({ sessionId: null, sessionName: null, sessionStatus: null, persistencePending: false }, true)
    }
    if (options.returnToLatest) await this.resetChartToLatest()
    if (options.restoreHomeAfterExit && (hadSession || options.forceHomeRestore)) {
      await this.returnToHomeWorkspace()
    }
  }

  private async resetChartToLatest(): Promise<void> {
    const symbol = this.snapshot.symbol
    const latest = symbol?.ranges[symbol ? replayBaseTimeframe(symbol) : '1m']?.to
    if (!symbol || latest === undefined) return
    this.views.active()?.adapter.setDrawingTool(null)
    this.views.active()?.adapter.deselectDrawing()
    this.setSnapshot({ activeDrawingTool: null, selectedDrawing: null, drawingInspectorOpen: false }, true)
    await this.loadSymbol(symbol, latest)
  }

  private cancelActiveOrders(): void {
    let changed = this.orderDraft !== null
    this.orderDraft = null
    for (const [symbol, fill] of this.symbolFills) {
      const next = cancelAllOrders(fill)
      if (next !== fill) changed = true
      this.symbolFills.set(symbol, next)
    }
    const activeSymbol = this.tradingSymbol()
    const activeFill = activeSymbol ? this.symbolFills.get(activeSymbol.symbol) ?? null : null
    this.snapshot = { ...this.snapshot, fill: activeFill, evalFill: isEvalActive() ? this.aggregateEvaluationFill() : null }
    if (!isEvalActive() && changed) this.fillSnapshots.set(this.cursorIndex, new Map(this.symbolFills))
    if (changed) {
      this.syncChartTradingState(true)
      this.emitSnapshot(true)
    }
  }

  private async reconcileDrawings(viewId?: string, signal?: AbortSignal): Promise<void> {
    const requestedView = viewId ? this.views.get(viewId) : null
    const symbol = requestedView?.symbol() ?? this.snapshot.symbol
    if (!symbol) return
    const targets = requestedView
      ? [requestedView]
      : this.views.all().filter((view) => view.symbol()?.symbol === symbol.symbol)
    try {
      // No createdTf filter: the canonical drawing document belongs to the
      // symbol/session, then each pane projects epoch/price anchors to its TF.
      const requests = challengeRoute || this.branchStart !== null ? [] : [fetchDrawings(`global:${symbol.symbol}`, symbol.symbol, [])]
      if (this.snapshot.sessionId) requests.push(fetchDrawings(`session:${this.snapshot.sessionId}`, symbol.symbol, [], this.snapshot.cursorTs))
      const groups = await Promise.all(requests)
      if (signal?.aborted) return
      const byId = new Map<string, PersistedDrawing>()
      for (const drawing of groups.flat()) {
        if (drawing.deleted) continue
        if (this.snapshot.drawingMode === 'replay' && drawing.createdAtCursor > this.snapshot.cursorTs) continue
        byId.set(drawing.id, drawing)
      }
      const drawings = [...byId.values()].map((drawing) => JSON.parse(drawing.payload) as SerializedDrawing)
      drawings.sort((a, b) => (a.options.zIndex ?? 0) - (b.options.zIndex ?? 0))
      const document: DrawingDocument = {
        buckets: new Map([...byId.values()].map((drawing) => [drawing.id, drawing.bucket])),
        previousIds: new Set(drawings.map((drawing) => drawing.id)),
        createdTimeframes: new Map([...byId.values()].map((drawing) => [drawing.id, drawing.createdTf])),
        drawings,
      }
      this.drawingDocuments.set(this.drawingDocumentKey(symbol.symbol), document)
      for (const view of targets) this.reloadDrawingDocumentForView(symbol.symbol, view.id)
    } catch {
      this.syncingDrawings = false
      // Drawing persistence is non-blocking; local drawing remains available.
    }
  }

  private reloadDrawingDocumentForView(symbol: string, viewId: string): boolean {
    const document = this.drawingDocuments.get(this.drawingDocumentKey(symbol))
    const view = this.views.get(viewId)
    if (!document || !view || view.symbol()?.symbol !== symbol) return false
    this.syncingDrawings = true
    try {
      view.adapter.loadDrawings(paneDrawings(document, view.timeframe, this.syncFlags))
    } finally {
      this.syncingDrawings = false
    }
    if (this.views.active() === view) notifyDrawingObjects()
    return true
  }

  private cancelPendingTimeframeSwitch(viewId: string): void {
    this.requestedTimeframes.delete(viewId)
    const pending = this.pendingTimeframeSwitches.get(viewId)
    if (pending) {
      clearTimeout(pending)
      this.pendingTimeframeSwitches.delete(viewId)
    }
    this.timeframeControllers.get(viewId)?.abort()
    this.timeframeControllers.delete(viewId)
  }

  drawingObjects(): SerializedDrawing[] {
    const view = this.views.active()
    const symbol = view?.symbol()
    const document = symbol && this.drawingDocuments.get(this.drawingDocumentKey(symbol.symbol))
    return view && document ? paneDrawings(document, view.timeframe, this.syncFlags) : []
  }

  replaceDrawingObjects(drawings: SerializedDrawing[]): void {
    const view = this.views.active()
    if (view) this.commitDrawingObjects(view, drawings, true)
  }

  private handleViewDrawingsChanged(viewId: string, drawingId?: string): void {
    if (this.syncingDrawings) return
    const source = this.views.get(viewId)
    if (source) this.commitDrawingObjects(source, source.adapter.getDrawings(), false, drawingId)
  }

  private commitDrawingObjects(source: ChartViewController, drawings: SerializedDrawing[], reloadSource: boolean, drawingId?: string): void {
    const symbol = source.symbol()
    if (!symbol) return
    const key = this.drawingDocumentKey(symbol.symbol)
    const document = this.drawingDocuments.get(key) ?? this.emptyDrawingDocument()
    const updated = mergePaneDrawings(document, drawings, source.timeframe, this.syncFlags, drawingId)
    if (drawingId) {
      if (!document.createdTimeframes.has(drawingId)) document.createdTimeframes.set(drawingId, source.timeframe)
    } else {
      for (const d of updated) if (!document.createdTimeframes.has(d.id)) document.createdTimeframes.set(d.id, source.timeframe)
    }
    this.drawingDocuments.set(key, { ...document, drawings: updated })
    for (const view of this.views.all()) {
      if (view === source && !reloadSource) continue
      if (this.syncFlags.drawings === false && source.timeframe !== view.timeframe) continue
      if (view.symbol()?.symbol === symbol.symbol) this.reloadDrawingDocumentForView(symbol.symbol, view.id)
    }
    if (!reloadSource && source === this.views.active()) notifyDrawingObjects()
    this.scheduleDrawingPersist(source.id)
    this.scheduleHomeSave()
  }

  private scheduleDrawingPersist(viewId: string): void {
    if (challengeRoute) return
    if (this.snapshot.replayMode === 'active' && !isEvalActive() && !this.snapshot.sessionId) return
    if (this.drawingTimer) clearTimeout(this.drawingTimer)
    this.pendingDrawingViewId = viewId
    this.saveCrashPoint()
    this.drawingTimer = setTimeout(() => {
      const pending = this.pendingDrawingViewId
      this.drawingTimer = null
      this.pendingDrawingViewId = null
      if (pending) void this.persistDrawings(pending)
    }, 500)
  }

  private async flushDrawingPersistence(): Promise<boolean> {
    if (this.drawingTimer) {
      clearTimeout(this.drawingTimer)
      this.drawingTimer = null
    }
    const pending = this.pendingDrawingViewId
    this.pendingDrawingViewId = null
    return pending ? this.persistDrawings(pending) : true
  }

  private async persistDrawings(viewId: string): Promise<boolean> {
    if (this.snapshot.replayMode === 'active' && !isEvalActive() && !this.snapshot.sessionId) return true
    const view = this.views.get(viewId)
    const symbol = view?.symbol() ?? null
    if (!view || !symbol) return true
    const key = this.drawingDocumentKey(symbol.symbol)
    const document = this.drawingDocuments.get(key) ?? this.emptyDrawingDocument()
    const current = document.drawings
    const now = Math.floor(Date.now() / 1000)
    const currentIds = new Set(current.map((drawing) => drawing.id))
    const deltas: PersistedDrawing[] = current.map((drawing) => {
      const anchor = drawing.anchors[0]
      const bucket = document.buckets.get(drawing.id)
        ?? (this.branchStart === null && this.snapshot.drawingMode === 'analysis' ? `global:${symbol.symbol}` : `session:${this.snapshot.sessionId ?? 'offline'}`)
      document.buckets.set(drawing.id, bucket)
      return {
        id: drawing.id, bucket, symbol: symbol.symbol, anchorTs: Number(anchor?.time ?? this.snapshot.cursorTs),
        createdAtCursor: this.snapshot.cursorTs, createdTf: document.createdTimeframes.get(drawing.id) ?? view.timeframe,
        payload: JSON.stringify(drawing), deleted: false, updatedAt: now,
      }
    })
    for (const id of document.previousIds) {
      if (currentIds.has(id)) continue
      deltas.push({
        id, bucket: document.buckets.get(id) ?? `global:${symbol.symbol}`, symbol: symbol.symbol,
        anchorTs: 0, createdAtCursor: this.snapshot.cursorTs, createdTf: document.createdTimeframes.get(id) ?? view.timeframe,
        payload: '{}', deleted: true, updatedAt: now,
      })
    }
    document.previousIds = currentIds
    document.drawings = current
    for (const drawing of current) {
      if (!document.createdTimeframes.has(drawing.id)) document.createdTimeframes.set(drawing.id, view.timeframe)
    }
    this.drawingDocuments.set(key, document)
    if (deltas.length === 0) return true
    try {
      await upsertDrawings(deltas)
      return true
    } catch {
      return false
    }
  }

  private emptyDrawingDocument(): DrawingDocument {
    return { buckets: new Map(), previousIds: new Set(), createdTimeframes: new Map(), drawings: [] }
  }

  private drawingDocumentKey(symbol: string): string { return symbol }

  /**
   * Records one frame's duration into a fixed ring buffer. Deliberately
   * does no percentile work: the previous version copied and sorted the
   * whole 120-sample window on every animation frame, which measured 17 µs
   * per frame — by far the largest fixed cost in the replay loop, and
   * entirely wasted until the next snapshot publication.
   */
  private recordFrame(duration: number): void {
    this.frameSamples[this.frameSampleCursor] = duration
    this.frameSampleCursor = (this.frameSampleCursor + 1) % FRAME_SAMPLE_WINDOW
    if (this.frameSampleCount < FRAME_SAMPLE_WINDOW) this.frameSampleCount += 1
    this.frameMetricsStale = true
  }

  /** Computes the percentiles recordFrame deferred, at emit rate. */
  private flushFrameMetrics(): void {
    if (!this.frameMetricsStale) return
    this.frameMetricsStale = false
    const samples = this.frameSampleCount
    if (samples === 0) return
    // Ring order is irrelevant to a percentile, and the valid entries are
    // always [0, samples) — the cursor only wraps once the window is full.
    const sorted = this.frameSortScratch.subarray(0, samples)
    sorted.set(this.frameSamples.subarray(0, samples))
    sorted.sort()
    const metric = (ratio: number): number => sorted[Math.min(samples - 1, Math.floor(samples * ratio))] ?? 0
    this.snapshot = {
      ...this.snapshot,
      frameMetrics: { p50: metric(0.5), p95: metric(0.95), max: sorted[samples - 1] ?? 0, samples },
    }
  }

  private setSnapshot(patch: Partial<ReplaySnapshot>, immediate: boolean): void {
    if (patch.playing === false || patch.indicators || patch.speed || patch.stepTimeframe || (patch.status && patch.status !== 'ready')) this.cancelPlaybackBatch()
    this.snapshot = { ...this.snapshot, ...patch }
    if ('error' in patch || patch.status === 'error') {
      if (this.transientErrorTimer) clearTimeout(this.transientErrorTimer)
      this.transientErrorTimer = null
      const message = patch.error
      if (message && this.snapshot.status !== 'error') {
        this.transientErrorTimer = setTimeout(() => {
          this.transientErrorTimer = null
          if (this.snapshot.error !== message || this.snapshot.status === 'error') return
          this.setSnapshot({ error: null }, true)
        }, TRANSIENT_ERROR_TIMEOUT_MS)
      }
    }
    this.emitSnapshot(immediate)
  }
  private emitSnapshot(immediate: boolean): void {
    const journal = this.journal.collect(this.symbolFills)
    const sessionEquityCents = this.snapshot.sessionId ? this.aggregateEvaluationFill()?.equityCents : undefined
    if (this.snapshot.journal !== journal || this.snapshot.sessionEquityCents !== sessionEquityCents) {
      this.snapshot = { ...this.snapshot, journal, sessionEquityCents }
    }
    this.scheduleHomeSave()
    const now = performance.now()
    if (!immediate && now - this.lastEmitAt < 100) return
    this.lastEmitAt = now
    this.flushFrameMetrics()
    for (const listener of this.listeners) listener()
  }
}

export const replayEngine = new ReplayEngine()
