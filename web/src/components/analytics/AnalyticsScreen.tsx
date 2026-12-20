import { navigate } from '../../workspace-route'
import { Activity, ArrowLeft, BarChart3, Calendar, FlaskConical, Gauge, Tags, LineChart as LineChartIcon, TrendingDown } from 'lucide-react'
import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import {
  hasNoEligibleTrades, analyticsSourceTypeSchema, fetchAnalyticsSources,
  type AnalyticsSource, type AnalyticsSourceType,
} from '../../api/analytics'
import { runReport } from './report-client'
import { DrawdownTab, SimulationTab } from './ConnectedAnalyticsTabs'
import { EdgeTab } from './EdgeTab'
import { ExecutionDisciplineTab } from './ExecutionDisciplineTab'
import { EvaluationObjectives } from './EvalAnalyticsOverview'
import { AnalyticsInfoTip } from './AnalyticsFloatingTooltip'
import { ModeComparisonStrip } from './AnalyticsInsights'
import { PerformanceViews } from './PerformanceViews'
import { TagAnalyticsTab } from './TagAnalyticsTab'
import { useAnalyticsResource, type ResourceState } from './use-analytics-resource'
import { loadChartLayout } from '../../chart-workspace/layout-storage'
import { chartTimezoneQueryValue, timezoneLabel } from '../../replay/chart-timezone'
import { loadEvalAccounts } from '../../store/eval-store'
import { evaluationDisplayName } from '../../sources/source-name'
import { TradeEvidence, dollars as money } from './TradeEvidence'
import { handleTabKeys } from './tab-keys'
import './analytics.css'

const DashboardBuilder = lazy(() => import('./DashboardBuilder'))

const tabs = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'performance', label: 'Performance', icon: LineChartIcon },
  { id: 'drawdown', label: 'Risk', icon: TrendingDown, accessible: 'Drawdown' },
  { id: 'time', label: 'Time', icon: Calendar },
  { id: 'discipline', label: 'Execution', icon: Activity, accessible: 'Execution & Discipline' },
  { id: 'edge', label: 'Edge', icon: FlaskConical },
  { id: 'tags', label: 'Tags', icon: Tags },
  { id: 'simulation', label: 'Simulation', icon: Gauge },
  { id: 'dashboard', label: 'Dashboard Builder', icon: BarChart3 },
] as const
type AnalyticsTab = typeof tabs[number]['id']

function ThresholdFilter({ applied, onApply }: { applied: number; onApply: (amount: number) => void }) {
  const [draft, setDraft] = useState(String(applied))
  return <form className="flex items-center gap-2" onSubmit={event => {
    event.preventDefault()
    const amount = Number(draft)
    if (Number.isFinite(amount) && amount >= 0) onApply(amount)
  }}>
    <label className="flex items-center gap-2 text-ui-table text-muted">Breakeven ±$
      <input className="field-input max-w-28 text-right font-mono" type="number" aria-label="Breakeven threshold" required min="0" step="0.01" inputMode="decimal" value={draft} onChange={event => setDraft(event.target.value)} />
    </label>
    <button className="secondary-button" disabled={!draft || Number(draft) === applied}>Apply</button>
    <AnalyticsInfoTip label="Breakeven threshold">Closes within ±{money.format(applied)} count as breakeven in performance, time and tag win rates. This does not change P&amp;L, risk, execution, edge or recorded trades.</AnalyticsInfoTip>
    <span className="sr-only" role="status">Applied breakeven threshold: {applied}</span>
  </form>
}

interface ReportPanelProps {
  children: ReactNode
  className?: string
}

function ReportPanel({ children, className = '' }: ReportPanelProps) {
  return <section className={`rounded-panel border border-line bg-surface-1 ${className}`}>{children}</section>
}

function ResourcePanel<T>({ state, children }: { state: ResourceState<T>; children: (data: T) => ReactNode }) {
  if (state.status === 'success') return <>{children(state.data)}</>
  if (state.status === 'error') {
    if (hasNoEligibleTrades(state.error)) return <ReportPanel className="p-5"><p className="text-ui-body text-muted">This report needs a closed trade.</p></ReportPanel>
    return <ReportPanel className="p-5"><p role="alert" className="text-ui-body text-loss-bright">Unable to load this analytics report.</p><button type="button" onClick={state.retry} className="secondary-button mt-3">Retry</button></ReportPanel>
  }
  return <ReportPanel className="flex min-h-64 items-center justify-center"><span role="status" className="text-ui-body text-muted">Loading analytics…</span></ReportPanel>
}

interface PickerProps {
  groupedSources: { evaluations: AnalyticsSource[]; sessions: AnalyticsSource[]; live: AnalyticsSource[] }
  sourceName: (source: AnalyticsSource) => string
  loading: boolean
  failed: boolean
  retry?: () => void
}
function ReportSourcePicker({ groupedSources, sourceName, loading, failed, retry }: PickerProps) {
  const [query, setQuery] = useState('')
  const filter = query.trim().toLowerCase()
  const groups = [
    { label: 'Evaluation accounts', entries: groupedSources.evaluations },
    { label: 'Replay sessions', entries: groupedSources.sessions },
    { label: 'Live accounts', entries: groupedSources.live },
  ].map(group => ({ ...group, entries: filter ? group.entries.filter(source => sourceName(source).toLowerCase().includes(filter)) : group.entries }))
  const count = groups.reduce((total, group) => total + group.entries.length, 0)
  return <section>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      {!loading && <h2 className="text-ui-section font-semibold">Reports</h2>}
      <input className="field-input w-full sm:w-72" aria-label="Search reports" placeholder="Search accounts and sessions" type="search" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {loading && <p role="status" className="py-8 text-ui-body text-muted">Loading report sources…</p>}
    {failed && <p role="alert" className="py-8 text-ui-body text-loss-bright">Unable to load report sources. <button className="secondary-button" onClick={retry}>Retry</button></p>}
    {!loading && !failed && !count && <p role="status" className="py-8 text-ui-body text-muted">{filter ? 'No reports match this search.' : 'No reports yet. Close a trade to begin your review.'}</p>}
    <div className="analytics-sources">
      {groups.map(({ label, entries }) => entries.length > 0 && <section key={label} className="min-w-0 rounded-panel border border-line bg-surface-1">
        <h3 className="flex min-h-[var(--ui-panel)] items-center justify-between border-b border-line px-4 text-ui-title font-semibold">{label}<span className="font-mono text-ui-table text-muted">{entries.length}</span></h3>
        <ul className="divide-y divide-line">{entries.map(source => <li key={source.id}>
          <a className="flex min-h-16 items-center justify-between gap-3 px-4 py-2 hover:bg-surface-2 focus-visible:bg-surface-2" href={'/analytics?analytics=' + encodeURIComponent(source.id) + '&sourceType=' + source.type}>
            <span className="min-w-0"><strong className="block truncate text-ui-body font-medium" title={sourceName(source)}>{sourceName(source)}</strong>
              <span className="text-ui-meta capitalize text-muted">{source.status}</span></span>
            <span className="shrink-0 text-ui-table text-muted"><span className="font-mono text-ink">{source.tradeCount}</span> trades</span>
          </a>
        </li>)}</ul>
      </section>)}
    </div>
  </section>
}

export function AnalyticsScreen() {
  const [tab, setTab] = useState<AnalyticsTab>('overview')
  const scroll = useRef<HTMLDivElement>(null)
  const [breakevenThreshold, setBreakevenThreshold] = useState(0)
  const params = useMemo(() => typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams(), [])
  const sourceId = params.get('analytics') ?? ''
  const parsedType = analyticsSourceTypeSchema.safeParse(params.get('sourceType'))
  const sourceType: AnalyticsSourceType | null = parsedType.success ? parsedType.data : null
  const validSource = sourceId.length > 0 && sourceType !== null
  const evalAccounts = useMemo(() => loadEvalAccounts(), [])
  const evalAccount = useMemo(() => sourceType === 'evaluation'
    ? evalAccounts.find((account) => account.sessionId === sourceId) ?? null
    : null, [evalAccounts, sourceId, sourceType])
  const timezone = useMemo(() => loadChartLayout().timezone, [])
  const workspaceTimezone = chartTimezoneQueryValue(timezone)
  const loadPerformance = useCallback((signal: AbortSignal) => {
    if (!sourceType) return Promise.reject(new Error('Missing analytics source type'))
    return runReport('performance', { type: sourceType, id: sourceId, threshold: breakevenThreshold, zone: workspaceTimezone }, signal)
  }, [breakevenThreshold, sourceId, sourceType, workspaceTimezone])
  const loadDrawdown = useCallback((signal: AbortSignal) => {
    if (!sourceType) return Promise.reject(new Error('Missing analytics source type'))
    return runReport('drawdown', { type: sourceType, id: sourceId }, signal)
  }, [sourceId, sourceType])
  const loadEdge = useCallback((signal: AbortSignal) => {
    if (!sourceType) return Promise.reject(new Error('Missing analytics source type'))
    return runReport('edge', { type: sourceType, id: sourceId }, signal)
  }, [sourceId, sourceType])
  const loadExecution = useCallback((signal: AbortSignal) => {
    if (!sourceType) return Promise.reject(new Error('Missing analytics source type'))
    return runReport('execution', { type: sourceType, id: sourceId }, signal)
  }, [sourceId, sourceType])
  const loadSources = useCallback((signal: AbortSignal) => fetchAnalyticsSources(signal), [])
  const performance = useAnalyticsResource(validSource, loadPerformance)
  const sealed = performance.status === 'error' && performance.error instanceof Error && performance.error.message.includes('reveal the holdout')
  const ready = performance.status === 'success' && performance.data.overview.totalTrades > 0
  const drawdown = useAnalyticsResource(ready && tab === 'drawdown', loadDrawdown)
  const edge = useAnalyticsResource(ready && tab === 'edge', loadEdge)
  const execution = useAnalyticsResource(ready && tab === 'discipline', loadExecution)
  const sources = useAnalyticsResource(true, loadSources)
  const sourceName = (source: AnalyticsSource): string => {
    if (source.type !== 'evaluation') return source.title
    const account = evalAccounts.find((candidate) => candidate.sessionId === source.id)
    return account ? evaluationDisplayName(account) : source.title
  }
  const switchSource = (event: ChangeEvent<HTMLSelectElement>): void => {
    const selected = sources.status === 'success' ? sources.data.find((source) => `${source.type}:${source.id}` === event.target.value) : undefined
    if (!selected) return
    navigate(`/analytics?analytics=${encodeURIComponent(selected.id)}&sourceType=${selected.type}`)
  }
  if (sealed) return <main className="h-full bg-surface-0 p-8 text-ink"><h1>Holdout sealed</h1><a className="text-active-bright" href="/research">Open Strategy Lab</a></main>
  const groupedSources = sources.status === 'success' ? {
    evaluations: sources.data.filter((source) => source.type === 'evaluation'),
    sessions: sources.data.filter((source) => source.type === 'session'),
    live: sources.data.filter((source) => source.type === 'live'),
  } : { evaluations: [], sessions: [], live: [] }

  // The reports landing route is a picker, not an empty report. Keeping the
  // report-only controls out of this state makes the next action unambiguous.
  if (!validSource || sourceType === null) {
    return (
      <div className="analytics-desk scrollbar-gutter-stable h-full overflow-y-auto bg-surface-0 font-sans text-ink">
        <header className="border-b border-line bg-desk"><div className="analytics-wrap flex h-11 items-center gap-3">
          <a href="/" title="Back to chart" className="tool-button" aria-label="Back to chart">
            <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          </a>
          <h1 className="flex items-center gap-2 border-l border-line pl-3 text-ui-section font-semibold"><BarChart3 size={17} aria-hidden="true" />Analytics</h1>
        </div></header>
        <main className="analytics-wrap py-5">
          {sources.status === 'success' ? <ModeComparisonStrip groupedSources={groupedSources} /> : null}
          <ReportSourcePicker
            groupedSources={groupedSources}
            sourceName={sourceName}
            loading={sources.status === 'loading' || sources.status === 'idle'}
            retry={sources.status === 'error' ? sources.retry : undefined}
            failed={sources.status === 'error'}
          />
        </main>
      </div>
    )
  }
  return (
    <div ref={scroll} className="analytics-desk scrollbar-gutter-stable h-full min-h-0 overflow-y-auto bg-surface-0 text-ink">
      <header className="z-30 border-b border-line bg-desk lg:sticky lg:top-0">
        <div className="analytics-wrap flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
          <a href="/analytics" className="tool-button" aria-label="Back to reports"><ArrowLeft size={18} /></a>
          <h1 className="text-ui-title font-semibold">Analytics</h1>
          <label className="min-w-0 max-sm:order-3 max-sm:w-full">
            <select aria-label={sources.status === 'loading' || sources.status === 'idle' ? 'Loading sources' : 'Analytics source'} value={sourceType + ':' + sourceId} onChange={switchSource} disabled={sources.status !== 'success' || !sources.data.length} className="field-input w-full sm:w-64 xl:w-80">
              {!(sources.status === 'success' && sources.data.some(s => s.id === sourceId && s.type === sourceType)) && <option value={sourceType + ':' + sourceId}>{performance.status === 'success' ? performance.data.source.title : 'Selected report'}</option>}
              {groupedSources.evaluations.length > 0 ? <optgroup label="Eval accounts">{groupedSources.evaluations.map((source) => <option key={`evaluation:${source.id}`} value={`evaluation:${source.id}`}>{sourceName(source)}</option>)}</optgroup> : null}
              {groupedSources.sessions.length > 0 ? <optgroup label="Replay sessions">{groupedSources.sessions.map((source) => <option key={`session:${source.id}`} value={`session:${source.id}`}>{sourceName(source)}</option>)}</optgroup> : null}
              {groupedSources.live.length > 0 ? <optgroup label="Live accounts">{groupedSources.live.map((source) => <option key={`live:${source.id}`} value={`live:${source.id}`}>{sourceName(source)}</option>)}</optgroup> : null}
            </select>
          </label>
          <span className="text-ui-table text-muted max-lg:hidden">{timezoneLabel(timezone)}{tab !== 'dashboard' && ' · USD'}</span>
          <div className="ml-auto max-sm:order-4 max-sm:ml-0"><ThresholdFilter applied={breakevenThreshold} onApply={setBreakevenThreshold} /></div>
          <a className="secondary-button max-sm:ml-auto" href={'/research?session=' + encodeURIComponent(sourceId)}>Journal &amp; Lab</a>
        </div>
        {sources.status === 'error' && <p className="analytics-wrap pb-2 text-ui-meta text-caution-bright">Source list unavailable. <button className="underline" onClick={sources.retry}>Retry</button></p>}
        <nav className="analytics-wrap analytics-tabs" role="tablist" aria-label="Analytics views" onKeyDown={handleTabKeys}>
          {tabs.map(item => <button key={item.id} role="tab" type="button" aria-description={item.id === 'drawdown' ? 'Risk, drawdown and tail statistics' : undefined} aria-label={'accessible' in item ? item.accessible : item.label}
            tabIndex={tab === item.id ? 0 : -1} aria-selected={tab === item.id} aria-controls="analytics-panel" id={'analytics-tab-' + item.id}
            onClick={() => { setTab(item.id); if (scroll.current) scroll.current.scrollTop = 0 }}>
            <item.icon size={16} aria-hidden="true" />{item.label}
          </button>)}
        </nav>
      </header>
      <main className="analytics-wrap py-4" role="tabpanel" tabIndex={0} id="analytics-panel" aria-labelledby={'analytics-tab-' + tab}>
        <ResourcePanel state={performance}>{data => {
            if (tab === 'dashboard') return <Suspense fallback={<p role="status">Loading dashboard…</p>}>
              <DashboardBuilder performance={data} sources={sources.status === 'success' ? sources.data : []}
                timezone={timezone} threshold={Math.round(breakevenThreshold * 100)} />
            </Suspense>
            if (!data.overview.totalTrades && tab !== 'simulation' && tab !== 'tags') return <div className="space-y-4">
              <ReportPanel className="p-5">
                <h2 className="text-ui-title font-semibold text-ink">No closed trades yet</h2>
                <p className="mt-1 text-ui-body text-muted">Performance charts appear after the first closed trade.</p>
                <dl className="mt-4 flex flex-wrap gap-x-12 gap-y-3">
                  {[['Balance', money.format(data.overview.accountBalance)], ['Net P/L', money.format(data.overview.totalPnl)], ['Closed trades', '0']].map(([label, value]) => <div key={label}><dt className="text-ui-meta font-medium text-muted">{label}</dt><dd className="font-mono text-ui-body font-semibold text-ink">{value}</dd></div>)}
                </dl>
              </ReportPanel>
              {sourceType === 'evaluation' && <EvaluationObjectives account={evalAccount} />}
            </div>
          return <TradeEvidence key={sourceId + ':' + breakevenThreshold} performance={data} timezone={timezone} threshold={Math.round(breakevenThreshold * 100)}>
            {(tab === 'overview' || tab === 'performance' || tab === 'time') && <PerformanceViews tab={tab} data={data} account={evalAccount} timeZone={workspaceTimezone} />}
            {tab === 'drawdown' && <ResourcePanel state={drawdown}>{result => <DrawdownTab report={result} performance={data} />}</ResourcePanel>}
            {tab === 'edge' && <ResourcePanel state={edge}>{result => <EdgeTab report={result} />}</ResourcePanel>}
            {tab === 'discipline' && <ResourcePanel state={execution}>{result => <ExecutionDisciplineTab report={result} />}</ResourcePanel>}
            {tab === 'simulation' && <SimulationTab source={{ id: sourceId, type: sourceType }} performance={data} />}
            {tab === 'tags' && <TagAnalyticsTab verifyJournal thresholdCents={Math.round(breakevenThreshold * 100)} sourceType={sourceType} sourceId={sourceId} />}
          </TradeEvidence>
        }}</ResourcePanel>
      </main>
      <footer className="analytics-wrap flex flex-wrap justify-between gap-2 border-t border-line py-4 text-ui-meta text-muted">
        <span>{sourceType === 'live' ? 'Live account' : sourceType === 'evaluation' ? 'Evaluation' : 'Replay session'} · {workspaceTimezone}{tab !== 'dashboard' && ' · USD'}</span>
        <span>— Missing sample · N/A Undefined · R Initial risk</span>
      </footer>
    </div>
  )
}
