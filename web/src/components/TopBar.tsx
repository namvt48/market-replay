import { SlidersHorizontal, CandlestickChart, Keyboard, PanelRightClose, PanelRightOpen, Rewind, Settings } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type ReactElement } from 'react'
import { replayEngine } from '../replay/replay-engine'
import { Navigation, FocusControl } from './Navigation'
import { ChartWorkspaceControls } from './chart/ChartWorkspaceControls'
import { useReplaySelector } from '../replay/use-replay'
import { useUiStore } from '../store/ui-store'
import { useEvalStore } from '../store/eval-store'
import { evalAccountName } from '../eval/rules'
import { replaySessionDisplayName } from '../sources/source-name'
import { IntervalStrip } from './timeframe/IntervalStrip'
import { StationMenu } from './station/StationMenu'
import { useDisclosure } from './trading/disclosure'
import { LayoutMenu } from './chart/LayoutMenu'
import { useChartWorkspace } from '../chart-workspace/use-chart-workspace'
import { IndicatorMenu } from './indicators/IndicatorMenu'
import { paneIds } from '../chart-workspace/layout-presets'
import { ReplaySessionDialog } from './sessions/ReplaySessionDialog'
// Opened by a keystroke or a click, never on first paint — so its symbol
// table, filters and search index stay out of the initial download.
const ReplayTools = lazy(() => import('./station/ReplayTools'))
const DecisionDialog = lazy(() => import('../research/DecisionDialog'))
const SymbolBrowserDialog = lazy(() => import('./symbols/SymbolBrowserDialog').then((module) => ({ default: module.SymbolBrowserDialog })))
const SettingsDialog = lazy(() => import('./settings/SettingsDialog').then((module) => ({ default: module.SettingsDialog })))

interface TopBarProps {
  layoutMenuRequest?: number
  indicatorMenuRequest?: number
  onOpenShortcuts?: () => void
}

export function TopBar({ layoutMenuRequest = 0, indicatorMenuRequest = 0, onOpenShortcuts = () => undefined }: TopBarProps): ReactElement {
  // Scoped so the header ignores cursor/fill/stats churn while replay plays.
  const replay = useReplaySelector((snapshot) => ({
    symbol: (snapshot.activeSymbol ?? snapshot.symbol)?.symbol ?? '',
    symbols: snapshot.symbols,
    status: snapshot.status,
    replayMode: snapshot.replayMode,
    sessionId: snapshot.sessionId,
    sessionName: snapshot.sessionName,
    sessionStatus: snapshot.sessionStatus,

  }))
  const evaluationRunning = useEvalStore((state) => state.phase === 'running')
  const evaluationName = useEvalStore((state) => state.phase === 'running' && state.config
    ? evalAccountName(state.config)
    : null)
  const [deciding, setDeciding] = useState(false)
  const evalLocked = evaluationRunning
  const { allowJournal } = useDisclosure()
  const blind = useUiStore((state) => state.blindReplay)
  const activeSourceName = evaluationName ?? (evaluationRunning ? 'Active evaluation' : replay.sessionId && replay.sessionStatus === 'active'
    ? replaySessionDisplayName({ id: replay.sessionId, name: blind ? null : replay.sessionName })
    : null)
  const { state: chartWorkspace, dispatch: dispatchChartWorkspace } = useChartWorkspace()
  const sidebarOpen = useUiStore((state) => state.sidebarOpen)
  const activeTf = useUiStore((state) => state.activeTf)
  const setSidebarOpen = useUiStore((state) => state.setSidebarOpen)
  const setActiveTf = useUiStore((state) => state.setActiveTf)
  const showSearch = useUiStore(state => state.setCommandPaletteOpen)
  const [symbolBrowserOpen, setSymbolBrowserOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(() => new URLSearchParams(location.search).has('settings'))
  const [toolsOpen, setToolsOpen] = useState(false)
  useEffect(()=>{
    const open=()=>setToolsOpen(true)
    const close=()=>setToolsOpen(false)
    window.addEventListener('mr:replay-tools',open)
    window.addEventListener('mr:close-tools',close)
    return ()=>{window.removeEventListener('mr:replay-tools',open);window.removeEventListener('mr:close-tools',close)}
  },[])
  const [saveSessionOpen, setSaveSessionOpen] = useState(false)
  const targetPaneId = chartWorkspace.panes[chartWorkspace.activePaneId]
    ? chartWorkspace.activePaneId
    : paneIds(chartWorkspace.root)[0]
  const activeSymbol = chartWorkspace.panes[targetPaneId]?.symbol ?? replay.symbol
  const hasSecondsData = !!replay.symbols.find((symbol) => symbol.symbol === activeSymbol)?.ranges?.['5s']
  const [saveAt, setSaveAt] = useState(0)
  useEffect(() => {
    if (evalLocked || !replay.sessionId || replay.replayMode !== 'active') return
    const decide = () => { replayEngine.pause(); setDeciding(true) }
    window.addEventListener('mr:decision', decide)
    return () => window.removeEventListener('mr:decision', decide)
  }, [evalLocked, replay.sessionId, replay.replayMode])

  return (
    <header className="workspace-topbar relative shrink-0 border-b border-line bg-surface-1" aria-label="Workspace controls">
      <Navigation maskReports={replay.replayMode === 'active' && !allowJournal} session={replay.sessionId} onSearch={() => showSearch(true)}>
        <button type="button" onClick={() => setSettingsOpen(true)} className="tool-button" aria-label="Workspace settings" title="Workspace settings"><Settings size={16} strokeWidth={1.7} /></button>
        <button type="button" onClick={onOpenShortcuts} className="tool-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts · ?"><Keyboard size={16} strokeWidth={1.7} /></button>
      </Navigation>
      <div className="chart-tools">
      <div className="flex min-w-0 flex-1 items-center gap-2 px-3">
        <button type="button" onClick={() => setSymbolBrowserOpen(true)} aria-label={`Change symbol, current ${activeSymbol}`} aria-haspopup="dialog" className="topbar-control flex h-8 shrink-0 items-center gap-2 rounded-control bg-surface-2 px-2.5 text-left text-ink transition-colors hover:bg-surface-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-active">
          <CandlestickChart size={15} strokeWidth={1.8} className="shrink-0 text-ink" aria-hidden="true" />
          <strong className="min-w-0 flex-1 truncate text-ui-title font-semibold">{activeSymbol || '—'}</strong>
        </button>

        <IntervalStrip active={activeTf} onSelect={setActiveTf} hasSecondsData={hasSecondsData} />
        {replay.replayMode === 'inactive' && <ChartWorkspaceControls />}
        {evalLocked ? null : (
          <>
            <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-line" />
            <button
              type="button"
              disabled={replay.status !== 'ready' && replay.status !== 'buffering'}
              onClick={() => replayEngine.beginReplaySelection()}
              aria-label={replay.replayMode === 'inactive' ? 'Start bar replay' : 'Replay mode: select start bar'}
              aria-pressed={replay.replayMode !== 'inactive'}
              className="topbar-control flex h-8 shrink-0 items-center gap-1.5 rounded-control border border-line px-2.5 text-ui-control font-medium text-muted transition-colors hover:bg-surface-3 hover:text-ink disabled:cursor-wait disabled:opacity-40 aria-pressed:border-active/50 aria-pressed:bg-active/15 aria-pressed:text-active-bright"
            >
              <Rewind size={14} strokeWidth={1.9} />Replay
            </button>
          </>
        )}
        {activeSourceName ? (
          <div className="hidden min-w-0 flex-1 items-center gap-2 overflow-hidden min-[1140px]:flex min-[1140px]:justify-center" aria-label={`Active ${evaluationRunning ? 'evaluation' : 'replay session'}`}>
            <span title={activeSourceName} className="truncate text-ui-body font-semibold text-ink">{activeSourceName}</span>
            <span className="hidden min-[1400px]:inline shrink-0 border-l border-line pl-2 text-ui-meta text-muted">{evaluationRunning ? 'Eval' : 'Session'}</span>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1 px-2 text-ui-body text-muted">
        {!evalLocked && replay.replayMode === 'active' && replay.sessionId === null ? <button type="button" onClick={() => { setSaveAt(replayEngine.getSnapshot().cursorTs); setSaveSessionOpen(true) }} className="topbar-control flex h-8 shrink-0 items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-ui-control font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink" aria-label="Save temporary replay as session">Save session</button> : null}
        {!evalLocked && replay.sessionId && replay.replayMode === 'active' && <button type="button" className="secondary-button h-8" onClick={() => { replayEngine.pause(); setDeciding(true) }}>Log decision</button>}
        <button type="button" className="tool-button" aria-label="Replay tools" title="Replay tools" aria-haspopup="dialog" onClick={()=>setToolsOpen(true)}><SlidersHorizontal size={16}/></button>
        {toolsOpen && <Suspense fallback={null}><ReplayTools close={()=>setToolsOpen(false)}/></Suspense>}
        <StationMenu />
        <LayoutMenu openRequest={layoutMenuRequest} />
        <IndicatorMenu openRequest={indicatorMenuRequest} />
        <FocusControl />
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="topbar-control grid size-8 place-items-center rounded-control text-muted transition-colors hover:bg-surface-3 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-active"
          aria-label={sidebarOpen ? 'Hide operations panel' : 'Show operations panel'}
        >
          {sidebarOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
        </button>
      </div>
      </div>
      {symbolBrowserOpen ? <Suspense fallback={null}><SymbolBrowserDialog symbols={replay.symbols} activeSymbol={activeSymbol} onClose={() => setSymbolBrowserOpen(false)} onSelect={(meta) => {
        if (!targetPaneId) return
        dispatchChartWorkspace({ type: 'set-pane-symbol', paneId: targetPaneId, symbol: meta.symbol })
        setSymbolBrowserOpen(false)
        if (evalLocked) replayEngine.requestChartViewSymbol(targetPaneId, meta.symbol)
        else void replayEngine.selectSymbol(meta.symbol).then(() => replayEngine.requestChartViewSymbol(targetPaneId, meta.symbol))
      }} /></Suspense> : null}
      {settingsOpen ? <Suspense fallback={null}><SettingsDialog symbols={replay.symbols} timezone={chartWorkspace.timezone} onTimezoneChange={(timezone) => dispatchChartWorkspace({ type: 'set-timezone', timezone })} syncFlags={chartWorkspace.syncFlags} onSyncFlagsChange={(syncFlags) => dispatchChartWorkspace({ type: 'set-sync-flags', syncFlags })} onClose={() => {
        setSettingsOpen(false)
        const url = new URL(location.href)
        url.searchParams.delete('settings')
        if (url.href !== location.href) history.replaceState(null, '', url)
      }} /></Suspense> : null}
      {deciding && <Suspense fallback={null}><DecisionDialog onClose={() => setDeciding(false)} /></Suspense>}
      {saveSessionOpen ? <ReplaySessionDialog mode="save" initialTimestamp={saveAt} timezone={chartWorkspace.timezone} onClose={() => setSaveSessionOpen(false)} onSubmit={(name) => replayEngine.saveTemporaryReplayAsSession(name)} /> : null}
    </header>
  )
}
