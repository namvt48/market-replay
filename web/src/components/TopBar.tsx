import { SlidersHorizontal, ChevronDown, Ellipsis, Keyboard, NotebookPen, PanelRightClose, PanelRightOpen, Rewind, Save, Settings } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type ReactElement } from 'react'
import { useDismissableLayer } from '../hooks/use-dismissable-layer'
import { replayEngine } from '../replay/replay-engine'
import { Navigation, InterfaceModes } from './Navigation'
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
  const [expanded, setExpanded] = useState(false)
  const more = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  function closeMenu() {
    setExpanded(false)
    trigger.current?.focus()
  }
  useDismissableLayer({
    open: expanded,
    layerRef: more,
    onDismiss: reason => {
      if (reason === 'escape') closeMenu()
      else setExpanded(false)
    },
  })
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
      </Navigation>
      <div className="chart-tools">
        <button type="button" onClick={() => setSymbolBrowserOpen(true)} aria-label={`Change symbol, current ${activeSymbol}`}
          aria-haspopup="dialog" className="topbar-control instrument-picker" title={activeSymbol}>
          <strong className="truncate">{activeSymbol || '—'}</strong>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
        <IntervalStrip active={activeTf} onSelect={setActiveTf} hasSecondsData={hasSecondsData} />
        {!evalLocked && <button type="button"
          disabled={replay.status !== 'ready' && replay.status !== 'buffering'}
          onClick={() => replayEngine.beginReplaySelection()}
          aria-label={replay.replayMode === 'inactive' ? 'Start bar replay' : 'Replay mode: select start bar'}
          aria-pressed={replay.replayMode !== 'inactive'}
          className="topbar-control start-replay text-ui-control">
          <Rewind size={15} aria-hidden="true" /><span>Replay</span>
        </button>}
        {activeSourceName && (
          <div className="chart-source" aria-label={`Active ${evaluationRunning ? 'evaluation' : 'replay session'}`}>
            <span className="truncate" title={activeSourceName}>{activeSourceName}</span>
            <span>{evaluationRunning ? 'Eval' : 'Session'}</span>
          </div>
        )}
        {!evalLocked && replay.replayMode === 'active' && replay.sessionId === null && (
          <button type="button" onClick={() => { setSaveAt(replayEngine.getSnapshot().cursorTs); setSaveSessionOpen(true) }}
            className="topbar-control session-action" title="Save session" aria-label="Save temporary replay as session">
            <Save size={16} aria-hidden="true" /><span>Save session</span>
          </button>
        )}
        {!evalLocked && replay.sessionId && replay.replayMode === 'active' && (
          <button type="button" className="topbar-control session-action" title="Log decision" aria-label="Log decision"
            onClick={() => { replayEngine.pause(); setDeciding(true) }}>
            <NotebookPen size={16} aria-hidden="true" /><span>Log decision</span>
          </button>
        )}
        <div className="chart-utilities">
          <IndicatorMenu openRequest={indicatorMenuRequest} />
          <LayoutMenu openRequest={layoutMenuRequest} />
          <div className="chart-more" ref={more}>
            <button type="button" ref={trigger} aria-label="More chart tools" title="More chart tools"
              aria-expanded={expanded} aria-controls="chart-utilities" className="tool-button" onClick={() => setExpanded(!expanded)}>
              <Ellipsis size={19} />
            </button>
            <div id="chart-utilities" className="desk-popover" hidden={!expanded}
              onClick={event => {
                if (event.target instanceof Element && event.target.closest('button')) closeMenu()
              }}>
              <InterfaceModes />
              {replay.replayMode === 'inactive' && <ChartWorkspaceControls />}
              <button type="button" aria-label="Replay tools" aria-haspopup="dialog" onClick={() => setToolsOpen(true)}>
                <SlidersHorizontal size={16}/>Replay tools
              </button>
              <StationMenu />
              <button type="button" onClick={onOpenShortcuts} aria-label="Keyboard shortcuts">
                <Keyboard size={16}/>Keyboard shortcuts<kbd>?</kbd>
              </button>
            </div>
          </div>
        </div>
        {toolsOpen && <Suspense fallback={null}><ReplayTools close={() => setToolsOpen(false)}/></Suspense>}
        <button type="button" onClick={() => setSidebarOpen(!sidebarOpen)}
          className="tool-button sidebar-trigger" aria-expanded={sidebarOpen}
          title={sidebarOpen ? 'Hide operations panel' : 'Show operations panel'}
          aria-label={sidebarOpen ? 'Hide operations panel' : 'Show operations panel'}>
          {sidebarOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
        </button>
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
