import { challengeRoute } from './research/challenge-guard'
import { lazy, Suspense, useEffect } from 'react'
import { ChartWorkspace } from './components/chart/ChartWorkspace'
import { TradingPanel } from './components/trading/TradingPanel'
import { CommandPalette } from './components/CommandPalette'
import { KeyboardCommandDialogs } from './components/KeyboardCommandDialogs'
import { EvalProgressPanel } from './components/eval/EvalProgressPanel'
import { DockLayout } from './components/station/DockLayout'
const ReviewPanel = lazy(() => import('./components/review/ReviewPanel').then(m => ({default:m.ReviewPanel})))
import { TradeCloseToast } from './components/review/TradeCloseToast'
import { Sidebar } from './components/panels/Sidebar'
import { TopBar } from './components/TopBar'
import { useHotkeys } from './hooks/use-hotkeys'
import { ChartWorkspaceProvider } from './chart-workspace/ChartWorkspaceContext'
import { useEvalTicker } from './replay/use-eval-session'
import { EconomicCalendarChartSync } from './components/calendar/EconomicCalendarChartSync'
import { useReplaySelector } from './replay/use-replay'
import { replayEngine } from './replay/replay-engine'
import { ReplayLaunch } from './components/station/ReplayLaunch'
import { PauseWarmup } from './replay/pause-warmup'
import { bindReplayInputs } from './components/ui/numeric-keys'
import { useEvalStore } from './store/eval-store'
import { useUiStore } from './store/ui-store'

const ChallengeBar = lazy(()=>import('./research/Challenge').then(m=>({ default:m.ChallengeBar })))
const LiveAccountsScreen = lazy(() => import('./components/live/LiveAccountsScreen').then((module) => ({ default: module.LiveAccountsScreen })))

export default function App({ active = true }: { active?: boolean }) {
  return <ChartWorkspaceProvider><WorkspaceShell active={active} /></ChartWorkspaceProvider>
}

function ReviewSurface() {
  const reviewing = useUiStore(s => s.reviewOpen)
  return reviewing ? <Suspense fallback={null}><ReviewPanel /></Suspense> : null
}

export function LiveWorkspace() {
  return <Suspense fallback={<div className="ui-loading" role="status">Loading live accounts…</div>}>
    <LiveAccountsScreen /><ReviewSurface />
  </Suspense>
}

function ReplayCommands() {
  const hotkeys = useHotkeys()
  useEffect(() => bindReplayInputs(replayEngine), [])
  useEvalTicker()
  return <>
      {challengeRoute ? <Suspense fallback={null}><ChallengeBar /></Suspense> : <TopBar layoutMenuRequest={hotkeys.layoutMenuRequest} indicatorMenuRequest={hotkeys.indicatorMenuRequest} onOpenShortcuts={hotkeys.openShortcutHelp} />}
    {!challengeRoute && <>
      <EvalProgressPanel />
      <ReviewSurface />
      <TradeCloseToast />
      <CommandPalette />
      <KeyboardCommandDialogs state={hotkeys.dialog} onClose={hotkeys.closeDialog} />
    </>}
    <span className="sr-only" role="status" aria-live="polite">{hotkeys.statusMessage}</span>
  </>
}

function WorkspaceShell({ active }: { active: boolean }) {
  const sessionActive = useReplaySelector((snapshot) => snapshot.sessionId !== null && snapshot.sessionStatus === 'active')
  const evaluationActive = useEvalStore((state) => state.phase === 'running')
  const setSidebarOpen = useUiStore((state) => state.setSidebarOpen)
  const selecting = useReplaySelector((snapshot) => snapshot.replayMode === 'selecting')
  const sessions = active && new URLSearchParams(location.search).has('sessions')
  useEffect(() => {
    if (sessions) {
      useUiStore.getState().setSidebarTab('sessions')
      setSidebarOpen(true)
    } else if (sessionActive || evaluationActive) setSidebarOpen(false)
  }, [evaluationActive, sessionActive, sessions, setSidebarOpen])
  useEffect(() => {
    if (selecting && window.innerWidth <= 1050) setSidebarOpen(false, false)
  }, [selecting, setSidebarOpen])
  return (
    <div style={active ? undefined : { display: 'none' }} className="workspace-shell flex h-full min-h-0 flex-col overflow-hidden bg-surface-0 text-ink">
      {active && !challengeRoute && <EconomicCalendarChartSync />}
      {active && !challengeRoute && <ReplayLaunch key={location.search} />}
      {active && !challengeRoute && !evaluationActive && <PauseWarmup />}
      {active && <ReplayCommands key={String(sessions || new URLSearchParams(location.search).has('settings'))} />}
      {challengeRoute ? <main style={!sessionActive ? {visibility:'hidden'} : undefined} className="flex min-h-0 flex-1 flex-col overflow-hidden"><ChartWorkspace /></main> :
        <DockLayout trading={<TradingPanel />} operations={active && <Sidebar key={String(sessions)} />}><ChartWorkspace /></DockLayout>}
    </div>
  )
}
