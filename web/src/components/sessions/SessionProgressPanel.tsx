import { BarChart3, ChevronDown, ChevronUp, LogOut, ShieldAlert } from 'lucide-react'
import { useMemo, useRef, useState, type ReactElement } from 'react'
import { journalStats } from '../../replay/session-journal'
import { sessionProgress, type OutcomeSummary } from './session-summary'
import { replaySessionDisplayName } from '../../sources/source-name'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { useEvalStore } from '../../store/eval-store'
import { useDisclosure } from '../trading/disclosure'
import { DetailDialog } from '../ui/DetailDialog'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

function money(value: number): string {
  return Number.isInteger(value) ? currency.format(value) : cents.format(value)
}

function pnlTone(value: number): string {
  return value > 0 ? 'text-profit-bright' : value < 0 ? 'text-loss-bright' : 'text-ink'
}

function formatPercent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(2)}%`
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—'
  const minutes = Math.max(0, Math.round(seconds / 60))
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

type OutcomeTone = 'profit' | 'loss'

interface LiveMetricProps {
  label: string
  value: string
  tone?: string
}

function LiveMetric({ label, value, tone = 'text-ink' }: LiveMetricProps): ReactElement {
  return (
    <div className="min-w-0 border-line px-3 py-2 sm:[&:not(:last-child)]:border-r">
      <dt className="text-ui-meta text-dim">{label}</dt>
      <dd className={`mt-1 truncate font-mono text-ui-body font-semibold tabular-nums ${tone}`}>{value}</dd>
    </div>
  )
}

interface OutcomeMetricProps {
  label: string
  value: string
}

function OutcomeMetric({ label, value }: OutcomeMetricProps): ReactElement {
  return <div className="min-w-0"><dt className="text-ui-meta text-dim">{label}</dt><dd className="mt-1 truncate font-mono text-ui-body font-semibold tabular-nums text-ink">{value}</dd></div>
}

interface OutcomeSectionProps {
  title: 'Winners' | 'Losers'
  summary: OutcomeSummary
  tone: OutcomeTone
}

function OutcomeSection({ title, summary, tone }: OutcomeSectionProps): ReactElement {
  const isProfit = tone === 'profit'
  return (
    <section className={`min-w-0 px-3 py-2 ${isProfit ? 'bg-profit/[0.035]' : 'bg-loss/[0.035]'}`} aria-label={`${title} performance`}>
      <h3 className={`mb-1 text-ui-table font-semibold ${isProfit ? 'text-profit-bright' : 'text-loss-bright'}`}>{title}</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
        <OutcomeMetric label={`Total ${title.toLowerCase()}`} value={String(summary.total)} />
        <OutcomeMetric label={isProfit ? 'Best win' : 'Worst loss'} value={formatPercent(summary.extremePercent)} />
        <OutcomeMetric label={isProfit ? 'Average win' : 'Average loss'} value={formatPercent(summary.averagePercent)} />
        <OutcomeMetric label="Average duration" value={formatDuration(summary.averageDuration)} />
        <OutcomeMetric label={`Max consecutive ${title.toLowerCase()}`} value={String(summary.maximumStreak)} />
        <OutcomeMetric label={`Avg consecutive ${title.toLowerCase()}`} value={summary.averageStreak === null ? '—' : summary.averageStreak.toFixed(2)} />
      </dl>
    </section>
  )
}

interface ProgressProps {
  docked?: boolean
}

function useProgress(docked: boolean) {
  const replay = useReplaySelector((s) => ({
    sessionId: s.sessionId, sessionName: s.sessionName, sessionStatus: s.sessionStatus, mode: s.replayMode,
    rejected: s.fill?.rejectedOrders ?? 0, symbol: s.fill?.config?.symbol, position: !!s.fill?.position,
    trades: s.sessionId ? s.journal ?? s.fill?.trades : s.fill?.trades,
    equity: s.sessionEquityCents ?? s.fill?.equityCents,
    start: s.fill && s.fill.equityCents - s.fill.realizedCents - s.fill.unrealizedCents,
    stats: s.sessionId && s.journal ? journalStats(s.journal) : s.stats,
  }))
  const disclosure = useDisclosure()
  const running = useEvalStore(state => state.phase === 'running')
  const active = docked ? replay.mode === 'active' : !!replay.sessionId && replay.sessionStatus === 'active'
  const eligible = active && !running && !disclosure.evaluation && replay.start != null && replay.equity != null
  return { ...replay, ...disclosure, eligible }
}

type Progress = ReturnType<typeof useProgress>

function warnings({ rejected, symbol, stats, blind, sealed }: Progress): string {
  const ambiguous = blind || sealed ? 0 : stats.ambiguousTrades ?? 0
  return [
    rejected > 0 && `${symbol ? symbol + ' · ' : ''}${rejected} order${rejected === 1 ? '' : 's'} rejected at the position limit.`,
    ambiguous > 0 && `${ambiguous} ambiguous trade${ambiguous === 1 ? '' : 's'}: intrabar fill order was estimated.`,
  ].filter(Boolean).join(' ')
}

function signed(value: number): string {
  return (value > 0 ? '+' : '') + money(value / 100)
}

function Results({ data, docked }: { data: Progress; docked: boolean }): ReactElement {
  const { stats, message, trades, start, equity, hideWinRate, hideBalance, privacy, position } = data
  const progress = useMemo(() => !message && trades?.length && start != null && (privacy === 'full' || privacy === 'r')
    ? sessionProgress(trades, start) : null, [message, privacy, trades, start])
  const explain = warnings(data)
  const showMoney = privacy === 'full' && !message
  const showR = !message && (privacy === 'r' || privacy === 'full')
  const unrealized = (equity ?? 0) - (start ?? 0) - stats.netCents
  const winRate = `${(stats.winRate * 100).toFixed(0)}%`
  const averageR = stats.averageR === null ? '—' : `${stats.averageR > 0 ? '+' : ''}${stats.averageR.toFixed(2)}R`
  const drawdownR = progress?.drawdownR ?? null
  return <>
    {explain && <p role="status" className="border-t border-line px-3 py-1 text-ui-table text-caution-bright">{explain}</p>}
    {message && <p className="p-3 text-ui-body text-muted">{message}</p>}
    {!message && !showR && <p className="p-3 text-ui-body text-muted">See Trades for net {privacy} per contract.</p>}
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] border-y border-line">
      {docked && !hideBalance && <LiveMetric label="Equity" value={money((equity ?? 0) / 100)} />}
      {showMoney && <LiveMetric label="Realized P&L" value={signed(stats.netCents)} tone={pnlTone(stats.netCents)} />}
      {showMoney && (!docked || position || unrealized !== 0) && <LiveMetric label="Unrealized P&L" value={signed(unrealized)} tone={pnlTone(unrealized)} />}
      <LiveMetric label="Closed trades" value={String(stats.trades)} />
      {stats.trades > 0 && <>
        {!hideWinRate && <LiveMetric label="Win rate" value={winRate} />}
        {showR && <LiveMetric label="Average R" value={averageR} tone={pnlTone(stats.averageR ?? 0)} />}
        {showMoney && <LiveMetric label="Profit factor" value={stats.profitFactor?.toFixed(2) ?? '—'} tone={pnlTone((stats.profitFactor ?? 1) - 1)} />}
        {showR && <LiveMetric label="Avg drawdown RR" value={drawdownR === null ? '—' : drawdownR.toFixed(2) + 'R'} tone="text-caution-bright" />}
      </>}
    </dl>
    {progress && showMoney && !hideWinRate && !hideBalance && <div className="grid divide-y divide-line">
      <OutcomeSection title="Winners" summary={progress.winners} tone="profit" />
      <OutcomeSection title="Losers" summary={progress.losers} tone="loss" />
    </div>}
  </>
}

function ExitControl({ temporary }: { temporary: boolean }) {
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const exit = () => {
    const { journal, fill } = replayEngine.getSnapshot()
    if (replayEngine.hasTradingRisk() || (temporary && (journal ?? fill?.trades)?.length)) {
      replayEngine.pause()
      setConfirming(true)
    } else replayEngine.exitReplay()
  }
  return <>
    <button type="button" ref={trigger} onClick={exit} className="dock-action" aria-label="Exit replay session" title="Exit replay session">
      <LogOut size={15} aria-hidden="true" /><span className="dock-caption">{temporary ? 'Exit replay' : 'Exit session'}</span>
    </button>
    {confirming && <DetailDialog titleId="exit-title" title={<h2 id="exit-title" className="text-ui-title font-semibold">Exit replay?</h2>}
      status={null} onClose={() => setConfirming(false)} returnFocusRef={trigger}>
      <div className="grid gap-3 p-4">
        <p>Exiting cancels working orders and discards the active draft.</p>
        {temporary && <p className="text-caution-bright">This replay is temporary. Save a session before leaving to keep its history.</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary-button" onClick={() => setConfirming(false)}>Stay in replay</button>
          <button type="button" className="primary-button" onClick={() => { setConfirming(false); replayEngine.exitReplay() }}>Confirm exit</button>
        </div>
      </div>
    </DetailDialog>}
  </>
}

function EvaluationWarnings({ data }: { data: Progress }) {
  const explain = warnings(data)
  return explain ? <span role="status" title={explain} className="flex shrink-0 items-center gap-1 px-1 text-ui-meta text-caution-bright">
    <ShieldAlert size={16} /><span className="sr-only">{explain}</span>{data.rejected > 0 && 'Limit'}
  </span> : null
}

function CompactProgress({ data }: { data: Progress }): ReactElement {
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { message, hideBalance, stats, equity, privacy, sessionId, symbol } = data
  const explain = warnings(data)
  return <>
    <button ref={trigger} type="button" className="dock-progress" aria-label="Show replay session progress"
      title={explain || 'Session details'} aria-haspopup="dialog" aria-expanded={expanded} onClick={() => setExpanded(true)}>
      {explain && <span role="status" className="text-caution-bright"><span className="sr-only">{explain}</span><ShieldAlert size={16} /></span>}
      {!hideBalance && <span className="dock-equity">Equity <b className="font-mono text-ink">{money((equity ?? 0) / 100)}</b></span>}
      {!message && privacy === 'full' && <span className="dock-net">Realized <b className={'font-mono ' + pnlTone(stats.netCents)}>{signed(stats.netCents)}</b></span>}
      <BarChart3 size={16} /><span className="dock-caption">Details</span>
    </button>
    <ExitControl temporary={!sessionId} />
    {expanded && <DetailDialog titleId="progress-title" title={<h2 id="progress-title" className="text-ui-title font-semibold">
      {sessionId ? 'Session progress' : 'Temporary replay · ' + symbol}
    </h2>} status={null} onClose={() => setExpanded(false)} returnFocusRef={trigger}>
      <section aria-label="Replay session progress"><Results data={data} docked /></section>
    </DetailDialog>}
  </>
}

export function SessionProgressPanel({ docked = false }: ProgressProps = {}): ReactElement | null {
  const data = useProgress(docked)
  if (!data.eligible) return docked && data.evaluation ? <EvaluationWarnings data={data} /> : null
  if (docked) return <CompactProgress key={data.sessionId} data={data} />
  return <StandaloneProgress key={data.sessionId} data={data} />
}

function StandaloneProgress({ data }: { data: Progress }): ReactElement {
  const [collapsed, setCollapsed] = useState(false)
  const displayName = replaySessionDisplayName({ id: data.sessionId!, name: data.blind ? null : data.sessionName })
  const explain = warnings(data)
  return <section className="max-h-[35dvh] shrink-0 overflow-y-auto border-t border-line bg-surface-1"
    aria-label={collapsed ? 'Collapsed replay session progress' : 'Replay session progress'}>
    <div className="sticky top-0 flex min-h-(--ui-panel) items-center gap-2 bg-surface-1 px-3 text-ui-body whitespace-nowrap sm:gap-3">
      <span className="hidden text-ui-meta font-medium text-active-bright lg:inline">Replay session</span>
      <span className="min-w-0 flex-1 truncate font-semibold text-ink" title={displayName}>{displayName}</span>
      {collapsed && explain && <span role="status" title={explain} className="truncate text-ui-meta text-caution-bright">{explain}</span>}
      {collapsed && !data.hideResults && data.privacy === 'full' && <span className="text-ui-table text-muted">Realized <b className="font-mono">{signed(data.stats.netCents)}</b></span>}
      {!data.hideBalance && <span className="flex items-baseline gap-2"><span className="text-ui-table text-muted">Equity</span>
        <span className="font-mono font-semibold">{money((data.equity ?? 0) / 100)}</span></span>}
      <button type="button" onClick={() => setCollapsed(!collapsed)} className="secondary-button shrink-0 gap-1 px-2"
        aria-label={collapsed ? 'Show replay session progress' : 'Hide replay session progress'} aria-expanded={!collapsed}>
        {collapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      <button type="button" onClick={() => replayEngine.exitReplay()} className="secondary-button shrink-0 gap-1 px-2" aria-label="Exit replay session">
        <LogOut size={15} /><span className="hidden md:inline">Exit session</span>
      </button>
    </div>
    {!collapsed && <Results data={data} docked={false} />}
  </section>
}
