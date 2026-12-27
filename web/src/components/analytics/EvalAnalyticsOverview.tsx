import { CheckCircle2, Clock3, MinusCircle, XCircle } from 'lucide-react'
import { useAppearance } from '../../store/appearance'
import { useMemo, useState, type ReactElement } from 'react'
import type { AnalyticsPerformance } from '../../api/analytics'
import { evalStatus, type EvalStatus } from '../../eval/rules'
import type { SavedEvalAccount } from '../../store/eval-store'
import { LineChart, type LineChartReferenceLine } from './InteractiveAnalyticsCharts'
import { dollars, Measure, resultTone, signedDollars } from './TradeEvidence'
import type { EvalChartPeriod } from './eval-analytics-period'
import { useReport } from './report-client'

type ObjectiveState = 'passed' | 'failed' | 'pending' | 'recorded'

interface EvalObjective {
  id: string
  label: string
  rule: string
  result: string
  state: ObjectiveState
}

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const wholeCurrency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

const periods: ReadonlyArray<{ id: EvalChartPeriod; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'day', label: 'Day' },
  { id: 'hour', label: '1 Hour' },
  { id: '15m', label: '15 Min' },
]

function signedPercent(value: number): string {
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(2)}%`
}

function signedMoneyAndPercent(value: number, base: number): string {
  const normalized = Object.is(value, -0) ? 0 : value
  const percent = base > 0 ? normalized / base * 100 : 0
  return `${currency.format(normalized)} (${signedPercent(percent)})`
}

function elapsedTime(startTs: number, endTs: number): string {
  const minutes = Math.max(0, Math.floor((endTs - startTs) / 60))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes % 1440 / 60)
  const remainder = minutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${remainder}m`
  return `${remainder}m`
}

function ObjectiveStatus({ state }: { state: ObjectiveState }): ReactElement {
  if (state === 'passed') return <span className="inline-flex items-center gap-2 text-profit-bright"><CheckCircle2 size={15} />Passed</span>
  if (state === 'failed') return <span className="inline-flex items-center gap-2 text-loss-bright"><XCircle size={15} />Not passed</span>
  if (state === 'recorded') return <span className="inline-flex items-center gap-2 text-muted"><Clock3 size={15} />Recorded</span>
  return <span className="inline-flex items-center gap-2 text-muted"><MinusCircle size={15} />In progress</span>
}

function objectiveRows(account: SavedEvalAccount, status: EvalStatus): EvalObjective[] {
  const { config } = account
  const rows: EvalObjective[] = [{
    id: 'elapsed', label: 'Total time tested', rule: 'Observed',
    result: elapsedTime(account.attemptStartedAt, account.lastCursorTs), state: 'recorded',
  }]

  if (config.maxDailyLoss > 0) rows.push({
    id: 'daily-loss', label: 'Max daily loss', rule: wholeCurrency.format(config.maxDailyLoss),
    result: signedMoneyAndPercent(-status.dailyLoss, config.accountSize),
    state: status.outcome === 'failed' && status.failReason === 'daily' ? 'failed' : 'passed',
  })

  if (config.maxTotalLoss > 0) rows.push({
    id: 'total-loss', label: config.drawdownType === 'trailing' ? 'Max trailing loss' : 'Max total loss',
    rule: wholeCurrency.format(config.maxTotalLoss), result: signedMoneyAndPercent(-status.totalDrawdown, config.accountSize),
    state: status.outcome === 'failed' && status.failReason === 'total' ? 'failed' : 'passed',
  })

  if (config.profitTarget > 0) rows.push({
    id: 'profit-target', label: 'Profit target', rule: wholeCurrency.format(config.profitTarget),
    result: signedMoneyAndPercent(status.realizedProfit, config.accountSize),
    state: status.realizedProfit >= config.profitTarget ? 'passed' : status.outcome === 'failed' ? 'failed' : 'pending',
  })

  if (config.minTradingDays > 0) rows.push({
    id: 'minimum-days', label: 'Minimum trading days', rule: `${config.minTradingDays} days`,
    result: `${status.daysTraded} / ${config.minTradingDays} days`, state: status.minDaysMet ? 'passed' : status.outcome === 'failed' ? 'failed' : 'pending',
  })

  if (config.consistencyRulePct > 0) rows.push({
    id: 'consistency', label: 'Consistency limit', rule: `${config.consistencyRulePct}%`,
    result: status.realizedProfit > 0 ? `${(status.consistencyPct * 100).toFixed(1)}% / ${config.consistencyRulePct}%` : 'Awaiting positive profit',
    state: status.consistencyMet && status.realizedProfit > 0 ? 'passed' : status.outcome === 'failed' ? 'failed' : 'pending',
  })

  if (config.maxPositionSize > 0) {
    const largestPosition = Math.max(0, ...account.trades.map((trade) => trade.qty ?? 1))
    rows.push({
      id: 'position-size', label: 'Max position size', rule: `${config.maxPositionSize} contracts`,
      result: `${largestPosition} / ${config.maxPositionSize} contracts`, state: largestPosition <= config.maxPositionSize ? 'passed' : 'failed',
    })
  }

  return rows
}

export function EvaluationObjectives({ account }: { account: SavedEvalAccount | null }): ReactElement {
  if (!account) {
    return (
      <section className="rounded-panel border border-line-strong bg-surface-1 px-4 py-8 sm:px-6" aria-labelledby="evaluation-objectives-title">
        <h2 id="evaluation-objectives-title" className="text-ui-section font-semibold text-ink">Evaluation objectives</h2>
        <p className="mt-2 max-w-2xl text-ui-body leading-5 text-muted">The exact rule snapshot is unavailable for this analytics source, so targets and pass/fail states are not estimated.</p>
      </section>
    )
  }

  const status = evalStatus(account.config, account.runtime, {
    balance: account.lastEvalBalance,
    equity: account.lastEvalEquity,
    trades: account.trades,
  }, account.sessionTimezone)
  const rows = objectiveRows(account, status)
  return (
    <section className="overflow-hidden rounded-panel border border-line bg-surface-1" aria-labelledby="evaluation-objectives-title">
      <div className="grid gap-1 border-b border-line px-4 py-4 md:grid-cols-[minmax(13rem,1.15fr)_minmax(10rem,1fr)_minmax(8rem,.7fr)] sm:gap-6 sm:px-6">
        <h2 id="evaluation-objectives-title" className="text-ui-section font-semibold text-ink">Challenge objectives</h2>
        <span className="hidden text-ui-body font-semibold text-muted md:block md:text-right">Results</span>
        <span className="hidden text-ui-body font-semibold text-muted md:block md:text-right">Summary</span>
      </div>
      <div className="divide-y divide-line/80">
        {rows.map((row) => (
          <div key={row.id} className="grid gap-2 px-4 py-2 md:grid-cols-[minmax(13rem,1.15fr)_minmax(10rem,1fr)_minmax(8rem,.7fr)] sm:items-center sm:gap-6 sm:px-6">
            <div className="min-w-0"><h3 className="text-ui-control font-medium text-ink">{row.label}</h3><p className="mt-0.5 text-ui-meta text-muted">{row.rule}</p></div>
            <p className={`min-w-0 font-mono text-ui-table font-medium tabular-nums md:text-right ${row.state === 'failed' ? 'text-loss-bright' : row.state === 'passed' ? 'text-profit-bright' : row.state === 'recorded' ? 'text-active-bright' : 'text-muted'}`}>{row.result}</p>
            <p className="text-ui-body font-medium md:text-right"><ObjectiveStatus state={row.state} /></p>
          </div>
        ))}
      </div>
    </section>
  )
}

interface EquityOverviewProps {
  performance: AnalyticsPerformance
  account: SavedEvalAccount | null
}

export function EquityOverview({ performance, account }: EquityOverviewProps) {
  const equity = useAppearance().interfaceMode === 'minimal'
  const [period, setPeriod] = useState<EvalChartPeriod>('all')
  const timeZone = account?.sessionTimezone ?? 'UTC'
  const input = useMemo(() => ({ points: performance.equityCurve, initial: performance.source.initialBalance, period, timeZone }), [performance, period, timeZone])
  const result = useReport('equity', input)
  const curve = result.status === 'success' ? result.data : null
  const accountStatus = account ? evalStatus(account.config, account.runtime, {
    balance: account.lastEvalBalance,
    equity: account.lastEvalEquity,
    trades: account.trades,
  }, account.sessionTimezone) : null
  const baseline = equity && account ? account.runtime.startBalance : 0
  const referenceLines: LineChartReferenceLine[] = account && accountStatus
    ? [
        ...(account.config.profitTarget > 0
          ? [{ value: baseline + account.config.profitTarget, label: 'Profit target', tone: 'profit' as const }]
          : []),
        ...(account.config.maxTotalLoss > 0
          ? [{ value: baseline + accountStatus.floor - account.runtime.startBalance, label: 'Loss limit', tone: 'loss' as const }]
          : []),
      ]
    : []
  const source = performance.source.type === 'evaluation' ? 'Evaluation' : performance.source.type === 'live' ? 'Live account' : 'Replay session'
  return <section className="rounded-panel bg-surface-1" aria-labelledby="analytics-equity-heading">
    <OverviewMetrics equity={equity} performance={performance} maxDrawdown={curve?.maxDrawdown ?? null} />
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 id="analytics-equity-heading" className="text-ui-section font-semibold text-ink">{equity ? 'Equity curve' : 'Profit and loss'}</h2>
        <span className="text-ui-meta text-active-bright">{equity ? 'Account balance' : 'Cumulative P&L'}</span>
        <span className="text-ui-meta text-loss-bright">Drawdown</span>
        <span className="text-ui-meta text-muted">USD · {timeZone}</span>
      </div>
      <div className="analytics-switch" role="group" aria-label="Profit and loss period">
        {periods.map(item => <button type="button" key={item.id} aria-pressed={period === item.id} onClick={() => setPeriod(item.id)}>{item.label}</button>)}
      </div>
    </div>
    <div className="overflow-x-auto px-3 pb-2" role="region" aria-label={'Scrollable ' + source.toLowerCase() + ' profit and loss chart'}>
      {result.status === 'error' ? <p role="alert">{result.error.message} <button className="secondary-button" onClick={result.retry}>Retry</button></p>
        : !curve ? <p role="status">Preparing equity curve…</p>
        : <LineChart key={period} reportSized includeZero={!equity} values={equity ? curve.balances : curve.values} times={curve.times} pairedDrawdown={curve.drawdown}
        referenceLines={referenceLines} valueLabel={equity ? 'Account balance' : 'Cumulative P&L'} valueFormatter={dollars.format} timeZone={timeZone}
        ariaLabel={source + (equity ? ' equity curve for ' : ' profit and loss curve for ') + periods.find(p => p.id === period)?.label + ' period and drawdown on the same time axis'} />}
    </div>
  </section>
}

function OverviewMetrics({ equity, performance, maxDrawdown }: { equity: boolean; performance: AnalyticsPerformance; maxDrawdown: number | null }) {
  const { overview: o, winners, losers, source, expectancy } = performance
  const all = { expected: o.totalTrades }
  return <div className="analytics-stats analytics-headline" data-equity={equity}>
    <Measure label="Net P&L" help="Sum of net realized profit and loss in USD, after recorded fees. Return = net P&L ÷ starting balance × 100." value={signedDollars.format(o.totalPnl)} tone={resultTone(o.totalPnl)} detail={source.initialBalance ? signedPercent(o.pnlPercent) + ' ' + 'return' : 'Return undefined'} group={all} />
    <Measure label="Win rate" help="Closes above the breakeven threshold ÷ all closed trades × 100. Select to see winners." value={o.winRate.toFixed(2) + '%'} detail={winners.total + 'W / ' + losers.total + 'L'} group={{ match: (row, limit) => row.cents > limit, expected: winners.total }} />
    <Measure label="Profit factor" group={{ match: p => p.cents !== 0 }} value={expectancy.profitFactor?.toFixed(2) ?? 'N/A'} detail={expectancy.profitFactor === null ? 'No gross losses' : 'Gross profit / gross loss'} help="Sum of positive P&L ÷ absolute sum of negative P&L. Unitless; undefined when losses are zero." />
    <Measure label="Max drawdown" help="Largest drop from a previous peak in realized equity, measured at every trade close." value={maxDrawdown === null ? '—' : dollars.format(maxDrawdown)} tone={resultTone(maxDrawdown ?? 0)} detail="Peak to trough" />
    {!equity && <Measure label="Account balance" help="Starting balance + realized P&L (USD). Open positions are excluded." value={dollars.format(o.accountBalance)} detail={'Start ' + dollars.format(source.initialBalance)} group={all} />}
  </div>
}
