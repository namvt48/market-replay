import { AlertCircle, AlertTriangle, Plus, RotateCcw, Sparkles } from 'lucide-react'
import { useCallback, useMemo, useState, type SubmitEvent, type ReactNode } from 'react'
import {
  hasNoEligibleTrades, runMonteCarloSimulation,
  type AnalyticsDrawdown, type AnalyticsPerformance, type AnalyticsSourceType, type MonteCarloSimulation,
  type RrSimulation, type StopLossSimulation,
} from '../../api/analytics'
import { DrawdownChart, HistogramChart, MonteCarloChart, MultiSeriesChart, type DrawdownPoint, type SimulationSeries } from './AdvancedAnalyticsCharts'
import { AnalyticsInfoTip } from './AnalyticsFloatingTooltip'
import { shouldShowCoverageWarning } from './coverage-warning'
import { useAnalyticsResource, type ResourceState } from './use-analytics-resource'

import { EvidenceButton, Measure, resultTone, signedDollars, type TradeGroup } from './TradeEvidence'
import { runReport } from './report-client'
import { reportRisk } from './report-model'
import type { Output } from './report-jobs'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const colors = ['active-bright', 'evaluation', 'profit-bright', 'caution-bright', 'loss-bright', 'ink', 'active', 'profit', 'caution', 'loss', 'muted'].map(token => 'var(--color-' + token + ')')

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <AnalyticsInfoTip label={label} className="ml-1">{children}</AnalyticsInfoTip>
}
function Title({ children, info, action }: { children: ReactNode; info?: string; action?: ReactNode }) { return <div className="mb-2 flex min-h-9 flex-wrap items-center justify-between gap-3"><h2 className="text-ui-section font-semibold text-ink">{children}{info ? <Info label={String(children)}>{info}</Info> : null}</h2>{action}</div> }
function Panel({ children, className = '' }: { children: ReactNode; className?: string }) { return <section className={`rounded-panel border border-line bg-surface-1 ${className}`}>{children}</section> }
function totalExcluded(value: { noInitialStop: number; invalidRisk: number; missingMarketData: number }): number { return value.noInitialStop + value.invalidRisk + value.missingMarketData }
function ErrorNote({ message }: { message: string }) { return <div role="alert" className="my-4 flex items-center gap-2 rounded-control border border-loss/40 bg-loss/10 px-3 py-2 text-ui-meta text-loss-bright"><AlertCircle size={14} />{message}</div> }
function CoverageWarning({ included, excluded, subject }: { included: number; excluded: number; subject: string }) { return <div role="alert" className="my-4 flex items-center gap-2 rounded-control border border-caution/60 bg-caution/10 px-3 py-2 text-ui-body text-caution-bright"><AlertTriangle size={14} className="shrink-0" />Low {subject} coverage: only {included} of {included + excluded} trades qualified, so the result may not represent the full history.</div> }
function LoadingNote() { return <div role="status" className="my-4 rounded-control border border-line px-3 py-2 text-ui-meta text-muted">Calculating from completed trades…</div> }

function SimulationFailure({ state }: { state: Extract<ResourceState<unknown>, { status: 'error' }> }) {
  if (hasNoEligibleTrades(state.error)) return <p role="status" className="py-4 text-ui-body text-muted">This simulation needs a closed trade with an initial stop, measurable risk and market data covering the trade.</p>
  return <div role="alert" className="flex items-center gap-3 py-4 text-ui-body text-muted">Unable to load the scenario results.<button type="button" onClick={state.retry} className="secondary-button">Retry</button></div>
}

interface StatProps { label: string; value: string; help: string; tone?: string; group?: TradeGroup }
function Stat({ label, value, help, tone = 'text-ink', group }: StatProps) {
  return <div className="relative px-4 py-3">
    <p className="pr-6 text-ui-table text-muted">{label}</p>
    <span className="absolute right-3 top-2"><Info label={label}>{help}</Info></span>
    <EvidenceButton label={label} group={group} className={'analytics-value ' + (value === '—' || value === 'N/A' ? 'text-muted' : tone)}>{value}</EvidenceButton>
  </div>
}

function RiskStatistics({ performance }: { performance: AnalyticsPerformance }) {
  const risk = useMemo(() => 'risk' in performance ? (performance as Output<'performance'>).risk : reportRisk(performance), [performance])
  const ratio = (value?: number | null) => !risk || risk.days < 2 ? '—' : value == null ? 'N/A' : value.toFixed(2)
  const loss = (cents?: number | null) => cents == null ? '—' : money.format(cents === 0 ? 0 : cents / 100)
  const tail: TradeGroup = { match: p => p.closed !== null && !!risk?.worst.has(Math.floor(p.closed / 86400)) }
  return <section>
    <Title info="Unannualized, zero target. The sample is realized net P&L per active UTC close date, as in Strategy Lab. Tail risk needs at least 20 dates. Positive VaR and CVaR denote losses.">Daily risk</Title>
    <div className="analytics-stats">
      <Measure label="Sharpe" value={ratio(risk?.sharpe)} group={{}} help="Mean daily net P&L ÷ sample standard deviation, unitless. Undefined with zero variance." />
      <Measure label="Sortino" value={ratio(risk?.sortino)} group={{}} help="Mean daily net P&L ÷ root mean square of negative daily P&L (positive days set to zero), unitless. Undefined with no downside." />
      <Measure label="VaR 95%" value={loss(risk?.var95)} group={tail} help="USD loss at the boundary of the worst 5% of days, rounding the day count up. Select to see the tail trades." />
      <Measure label="CVaR 95%" value={loss(risk?.cvar95)} group={tail} help="Average USD loss over the worst 5% of active UTC days, rounding the day count up." />
    </div>
    <p className="mt-2 text-ui-meta text-muted">{risk ? risk.days + ' active UTC days · Unannualized · Zero target' + (risk.days < 20 ? ' · Tail risk needs 20 days' : ' · Positive tail values denote losses') : 'Complete dated closes are required for daily risk.'}</p>
  </section>
}

export function DrawdownTab({ report, performance }: { report: AnalyticsDrawdown; performance?: AnalyticsPerformance }) {
  const [mode, setMode] = useState<'dollar' | 'percent'>('dollar')
  const { equityDrawdown: dd, maximumAdverseExcursion: mae } = report
  const points = useMemo<DrawdownPoint[]>(() => dd.points.map(p => ({ date: p.closedAt ?? 'Opening balance', time: p.closedAt ? Date.parse(p.closedAt) : null, equity: p.equity, peak: p.peakEquity, dollars: p.drawdownAmount, percent: p.drawdownPercent })), [dd])
  const isDollar = mode === 'dollar'
  const max = isDollar ? dd.maxDrawdownAmount : dd.maxDrawdownPercent
  const drawdowns = new Map<string, number>()
  const evidence = { evidence: drawdowns, unit: isDollar ? 'Drawdown ($)' : 'Drawdown (%)' }
  const recoveries = new Set<string>()
  const starts = new Set<string>()
  let underwater = false
  for (const point of dd.points) {
    if (point.tradeId !== null) drawdowns.set(point.tradeId, isDollar ? point.drawdownAmount : point.drawdownPercent)
    const down = point.drawdownAmount < 0
    if (down !== underwater && point.tradeId !== null) (down ? starts : recoveries).add(point.tradeId)
    underwater = down
  }
  const { winningTrades: wins } = mae
  const excluded = wins.excludedNoInitialRisk + wins.missingMarketDataTrades
  const value = (usd: number, pct: number) => isDollar ? money.format(usd) : pct.toFixed(2) + '%'
  return <div className="space-y-5">
    <section>
      <Title info="Equity minus the highest closed balance so far. Percent is relative to that peak. Dates are UTC." action={<div className="analytics-switch" role="group" aria-label="Drawdown units">
        <button type="button" aria-pressed={isDollar} onClick={() => setMode('dollar')}>$</button>
        <button type="button" aria-pressed={!isDollar} onClick={() => setMode('percent')}>%</button>
      </div>}>Drawdown on equity</Title>
      <Panel>
        <div className="analytics-stats analytics-risk">
          <Stat label="Max drawdown" tone={max < 0 ? 'text-loss-bright' : 'text-ink'} value={value(dd.maxDrawdownAmount, dd.maxDrawdownPercent)} help="Deepest decline from a prior peak. Select to see trough closes in the selected unit." group={{ ...evidence, match: p => drawdowns.get(p.id) === max }} />
          <Stat label="Average drawdown" tone="text-loss-bright" value={dd.drawdownFrequency ? value(dd.averageDrawdownAmount, dd.averageDrawdownPercent) : '—'} help="Mean of strictly negative drawdown observations, excluding closes at the peak." group={dd.drawdownFrequency ? { ...evidence, match: p => (drawdowns.get(p.id) ?? 0) < 0 } : undefined} />
          <Stat label="Time to recovery (days)" tone="text-active-bright" value={dd.completedEpisodes ? dd.averageRecoveryDays.toFixed(1) : '—'} help="Mean days from first close below peak to first recovery. Select to see recovery closes; ongoing episodes are excluded." group={{ ...evidence, expected: dd.completedEpisodes, match: p => recoveries.has(p.id) }} />
          <Stat label="Drawdown frequency" tone="text-caution-bright" value={String(dd.drawdownFrequency)} help="Number of episodes below the running peak, including any open episode. Select to see the first close of each episode." group={{ ...evidence, expected: dd.drawdownFrequency, match: p => starts.has(p.id) }} />
        </div>
        <div className="overflow-x-auto border-t border-line p-3"><div className="min-w-[560px]"><DrawdownChart points={points} mode={mode} /></div></div>
        <p className="px-4 pb-3 text-ui-table text-muted">UTC · {dd.completedEpisodes} recovered · {dd.openEpisode ? '1 still open' : 'None open'}</p>
      </Panel>
    </section>
    {performance && <RiskStatistics performance={performance} />}
    <section>
      <Title info="Largest unrealized loss before close ÷ initial risk. Only net profitable closes with valid risk qualify; the breakeven filter is not used.">Maximum adverse excursion</Title>
      <Panel>
        <p className="px-4 pt-3 text-ui-body text-muted">Winning trades · {wins.includedTrades} included · {excluded} excluded</p>
        {wins.includedTrades ? <>
          <div className="analytics-stats">
            <Measure label="Average MAE" value={wins.averageMaeR.toFixed(2) + 'R'} help="Mean adverse excursion of eligible winners in initial risk units." />
            <Measure label="Minimum MAE" value={wins.minMaeR.toFixed(2) + 'R'} help="Smallest adverse excursion in initial risk units." />
            <Measure label="Maximum MAE" value={wins.maxMaeR.toFixed(2) + 'R'} help="Largest adverse excursion in initial risk units." />
          </div>
          <div className="overflow-x-auto p-4"><div className="min-w-[920px]"><HistogramChart bins={mae.histogram.map(bin => ({ label: bin.label, value: bin.count }))} /></div></div>
        </> : <p className="p-4 text-ui-body text-muted">No eligible winners with initial risk.</p>}
      </Panel>
      {shouldShowCoverageWarning(wins.includedTrades, excluded) && <CoverageWarning included={wins.includedTrades} excluded={excluded} subject="MAE" />}
    </section>
  </div>
}

function Chip({ active, color, label, onClick }: { active: boolean; color: string; label: string; onClick?: () => void }) { return <button type="button" aria-pressed={active} disabled={!onClick} onClick={onClick} style={{ borderColor: color }} className="min-h-[var(--ui-button)] rounded-control border bg-surface-1 px-3 font-mono text-ui-meta text-ink hover:bg-surface-2 aria-pressed:bg-active/20 aria-pressed:ring-2 aria-pressed:ring-active">{label}</button> }
function Table({ headers, children, caption }: { headers: string[]; children: ReactNode; caption: string }) { return <div className="overflow-x-auto rounded-panel border border-line"><table className="w-full min-w-[850px] border-collapse text-left text-ui-table"><caption className="sr-only">{caption}</caption><thead className="bg-surface-2 text-ink"><tr>{headers.map((header, i) => <th key={header} className={'h-[var(--ui-row)] border-b border-line px-4 font-semibold ' + (i ? 'text-right' : 'text-left')}>{header}</th>)}</tr></thead><tbody className="font-mono text-muted">{children}</tbody></table></div> }

function StopLossSimulator({ source }: { source: { id: string; type: AnalyticsSourceType } }) {
  const [reductions, setReductions] = useState([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60])
  const [selected, setSelected] = useState(10); const [custom, setCustom] = useState('65'); const [showAdd, setShowAdd] = useState(false)
  const load = useCallback((signal: AbortSignal) => runReport('stop', { type: source.type, id: source.id, reductions }, signal), [reductions, source.id, source.type])
  const state = useAnalyticsResource(true, load)
  const add = (event: SubmitEvent<HTMLFormElement>) => { event.preventDefault(); const value = Math.round(Number(custom)); if (value > 0 && value < 100 && !reductions.includes(value)) { setReductions((current) => [...current, value].sort((a, b) => a - b)); setSelected(value); setShowAdd(false) } }
  return <section><Title info="Replays eligible completed trades with tighter initial-stop scenarios.">Stop loss simulator</Title><Panel className="p-4"><div className="flex flex-wrap items-start justify-between gap-4"><div className="flex flex-wrap gap-2">{reductions.map((value, index) => <Chip key={value} active={selected === value} color={colors[index % colors.length] ?? 'var(--color-active-bright)'} label={value === 0 ? '0% · Current SL' : `${value}%`} onClick={() => setSelected(value)} />)}</div><button type="button" onClick={() => setShowAdd((value) => !value)} className="flex min-h-[var(--ui-button)] items-center gap-2 rounded-full bg-active px-5 text-ui-body text-ink"><Plus size={16} />Add scenario</button></div>{showAdd ? <form onSubmit={add} className="mt-4 flex max-w-sm items-end gap-2"><label className="flex-1 text-ui-meta text-muted">Stop-loss reduction<input type="number" required min={1} max={99} aria-label="Custom stop-loss reduction" value={custom} onChange={(event) => setCustom(event.target.value)} className="field-input mt-1 w-full text-right font-mono" /></label><button className="primary-button">Add</button></form> : null}{state.status === 'loading' || state.status === 'idle' ? <LoadingNote /> : null}{state.status === 'error' ? <SimulationFailure state={state} /> : null}{state.status === 'success' ? <StopLossResults report={state.data} selected={selected} /> : null}</Panel></section>
}
function StopLossResults({ report, selected }: { report: StopLossSimulation; selected: number }) {
  const series: SimulationSeries[] = report.scenarios.map((row, index) => ({ id: String(row.reductionPercent), label: `${row.reductionPercent}% reduction`, color: colors[index % colors.length] ?? 'var(--color-active-bright)', values: row.equityCurve.map((point) => point.cumulativeR) }))
  const excluded = totalExcluded(report.excludedTrades)
  return <><div className="mt-6 overflow-x-auto"><div className="min-w-[640px]"><MultiSeriesChart series={series} selectedId={String(selected)} yLabel="Cumulative R" valueFormatter={(value) => `${value.toFixed(1)}R`} ariaLabel="Stop loss simulation equity curves" tooltipRows={(item) => { const row = report.scenarios.find((candidate) => String(candidate.reductionPercent) === item.id); return row ? [{ label: 'Win rate', value: `${row.winRate.toFixed(2)}%` }, { label: 'Stopped out', value: `${row.stoppedOutTrades} of ${report.includedTrades}` }, { label: 'Expectancy', value: `${row.expectancyR.toFixed(2)}R` }, { label: 'Profit', value: money.format(row.profit), tone: row.profit >= 0 ? 'profit' : 'loss' }] : [] }} /></div></div><div className="mt-3 flex flex-wrap justify-between gap-3"><h3 className="text-ui-section font-semibold text-ink">Results</h3><p className="text-ui-body text-muted">Best scenario: <strong className="text-active-bright">{report.bestScenario.reductionPercent}% reduction</strong>.</p></div>{shouldShowCoverageWarning(report.includedTrades, excluded) ? <CoverageWarning included={report.includedTrades} excluded={excluded} subject="stop-loss simulation" /> : null}<Table headers={['SL reduction', 'Win rate', 'Total R', 'Profit', 'Profit factor', 'Avg drawdown']} caption="Stop loss simulation results">{report.scenarios.map((row, index) => <tr key={row.reductionPercent} className="border-b border-line hover:bg-surface-2"><th className="h-[var(--ui-row)] px-4 text-left font-sans font-medium text-ink"><span style={{ color: colors[index % colors.length] }}>●</span> {row.reductionPercent}%</th><td className="px-4 text-right">{row.winRate.toFixed(2)}%</td><td className="px-4 text-right">{row.totalR.toFixed(2)}R</td><td className={`px-4 text-right ${resultTone(row.profit)}`}>{signedDollars.format(row.profit)}</td><td className="px-4 text-right">{row.profitFactor?.toFixed(2) ?? 'N/A'}</td><td className="px-4 text-right text-loss-bright">{row.averageDrawdownR.toFixed(2)}R</td></tr>)}</Table></>
}

function RrSimulator({ source }: { source: { id: string; type: AnalyticsSourceType } }) {
  const [targets, setTargets] = useState([1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]); const [selected, setSelected] = useState('target-1'); const [custom, setCustom] = useState('5.5'); const [showAdd, setShowAdd] = useState(false)
  const load = useCallback((signal: AbortSignal) => runReport('rr', { type: source.type, id: source.id, targets }, signal), [source.id, source.type, targets])
  const state = useAnalyticsResource(true, load)
  const add = (event: SubmitEvent<HTMLFormElement>) => { event.preventDefault(); const value = Math.round(Number(custom) * 10) / 10; if (value >= .5 && value <= 20 && !targets.includes(value)) { setTargets((current) => [...current, value]); setShowAdd(false) } }
  return <section><Title info="Replays eligible trades against fixed risk-reward targets while preserving their original stop.">RR simulator</Title><Panel className="p-4"><div className="flex flex-wrap items-start justify-between gap-4"><div className="flex flex-wrap gap-2">{state.status === 'success' ? state.data.scenarios.map((row, index) => <Chip key={row.id} active={selected === row.id} color={colors[index % colors.length] ?? 'var(--color-active-bright)'} label={row.label} onClick={() => setSelected(row.id)} />) : targets.map((value, index) => <Chip key={value} active={false} color={colors[index % colors.length] ?? 'var(--color-active-bright)'} label={`${value}R`}  />)}</div><button type="button" onClick={() => setShowAdd((value) => !value)} className="flex min-h-[var(--ui-button)] items-center gap-2 rounded-full bg-active px-5 text-ui-body text-ink"><Plus size={16} />Add target</button></div>{showAdd ? <form onSubmit={add} className="mt-4 flex max-w-sm items-end gap-2"><label className="flex-1 text-ui-meta text-muted">Risk-reward target<input type="number" required min={0.5} max={20} step="0.1" aria-label="Custom risk-reward target" value={custom} onChange={(event) => setCustom(event.target.value)} className="field-input mt-1 w-full text-right font-mono" /></label><button className="primary-button">Add</button></form> : null}{state.status === 'loading' || state.status === 'idle' ? <LoadingNote /> : null}{state.status === 'error' ? <SimulationFailure state={state} /> : null}{state.status === 'success' ? <RrResults report={state.data} selected={selected} /> : null}</Panel></section>
}
function RrResults({ report, selected }: { report: RrSimulation; selected: string }) {
  const series: SimulationSeries[] = report.scenarios.map((row, index) => ({ id: row.id, label: row.label, color: colors[index % colors.length] ?? 'var(--color-active-bright)', values: row.equityCurve.map((point) => point.cumulativeR) }))
  const excluded = totalExcluded(report.excludedTrades)
  return <><div className="mt-6 overflow-x-auto"><div className="min-w-[640px]"><MultiSeriesChart series={series} selectedId={selected} yLabel="Cumulative R" valueFormatter={(value) => `${value.toFixed(1)}R`} ariaLabel="Risk-reward simulation curves" tooltipRows={(item) => { const row = report.scenarios.find((candidate) => candidate.id === item.id); return row ? [{ label: 'Win rate', value: `${row.winRate.toFixed(2)}%` }, { label: 'Profit', value: money.format(row.profit), tone: row.profit >= 0 ? 'profit' : 'loss' }, { label: 'Profit factor', value: row.profitFactor?.toFixed(2) ?? 'N/A' }] : [] }} /></div></div><div className="mt-3 flex flex-wrap justify-between gap-3"><h3 className="text-ui-section font-semibold text-ink">Results</h3><p className="text-ui-body text-muted">Best scenario: <strong className="text-active-bright">{report.scenarios.find((row) => row.id === report.bestScenario.id)?.label ?? report.bestScenario.id}</strong>.</p></div>{shouldShowCoverageWarning(report.includedTrades, excluded) ? <CoverageWarning included={report.includedTrades} excluded={excluded} subject="risk-reward simulation" /> : null}<Table headers={['Model', 'Win rate', 'Profit', 'Profit factor', 'Avg drawdown']} caption="Risk-reward simulation results">{report.scenarios.map((row, index) => <tr key={row.id} className="border-b border-line hover:bg-surface-2"><th className="h-[var(--ui-row)] px-4 text-left font-sans font-medium text-ink"><span style={{ color: colors[index % colors.length] }}>●</span> {row.label}</th><td className="px-4 text-right text-active-bright">{row.winRate.toFixed(2)}%</td><td className={`px-4 text-right ${resultTone(row.profit)}`}>{signedDollars.format(row.profit)}</td><td className="px-4 text-right">{row.profitFactor?.toFixed(2) ?? 'N/A'}</td><td className="px-4 text-right text-loss-bright">{row.averageDrawdownPercent.toFixed(2)}%</td></tr>)}</Table></>
}

interface MonteInputs { simulations: number; trades: number; startBalance: number; averageGain: number; averageLoss: number; winRate: number }

function roundTo(value: number, increment: number): number {
  return Math.round(value / increment) * increment
}

function MonteCarloSimulator({ performance }: { performance: AnalyticsPerformance }) {
  const defaults: MonteInputs = {
    simulations: 25,
    trades: Math.max(10, Math.min(100, performance.overview.totalTrades)),
    startBalance: Math.max(100, roundTo(performance.overview.accountBalance, 100)),
    averageGain: Math.max(1, roundTo(Math.abs(performance.expectancy.averageWin), 10)),
    averageLoss: Math.max(1, roundTo(Math.abs(performance.expectancy.averageLoss), 10)),
    winRate: Math.min(100, Math.max(1, Math.round(performance.overview.winRate))),
  }
  const [inputs, setInputs] = useState(defaults); const [result, setResult] = useState<MonteCarloSimulation | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const fields: Array<{ key: keyof MonteInputs; label: string; min: number; max: number; step?: number }> = [{ key: 'simulations', label: 'N. simulations', min: 1, max: 50 }, { key: 'trades', label: 'Trades per sim', min: 1, max: 500 }, { key: 'startBalance', label: 'Start balance $', min: 1, max: 10_000_000 }, { key: 'averageGain', label: 'Avg gain', min: 1, max: 1_000_000 }, { key: 'averageLoss', label: 'Avg loss', min: 1, max: 1_000_000 }, { key: 'winRate', label: 'Win rate', min: 1, max: 100 }]
  const submit = async (event: SubmitEvent<HTMLFormElement>) => { event.preventDefault(); const invalid = fields.find((field) => inputs[field.key] < field.min || inputs[field.key] > field.max); if (invalid) { setError(`${invalid.label} must be between ${invalid.min} and ${integer.format(invalid.max)}.`); return } setBusy(true); setError(''); try { setResult(await runMonteCarloSimulation({ simulationCount: Math.round(inputs.simulations), tradesPerSimulation: Math.round(inputs.trades), startBalance: inputs.startBalance, averageGain: inputs.averageGain, averageLoss: inputs.averageLoss, winRatePercent: inputs.winRate })) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Simulation failed') } finally { setBusy(false) } }
  const stats = result ? [['Average balance', money.format(result.summary.averageEndingBalance)], ['Max balance', money.format(result.summary.maxEndingBalance)], ['Min balance', money.format(result.summary.minEndingBalance)], ['Pooled PF (all simulated trades)', result.summary.pooledProfitFactor?.toFixed(2) ?? 'N/A'], ['Max consecutive wins', String(result.summary.maxConsecutiveWins)], ['Max consecutive losses', String(result.summary.maxConsecutiveLosses)], ['Total wins', String(result.summary.totalWins)], ['Total losses', String(result.summary.totalLosses)]] : []
  const series: SimulationSeries[] = result?.paths.map((path, index) => ({ id: String(path.simulationIndex), label: `Simulation ${path.simulationIndex}`, color: colors[index % colors.length] ?? 'var(--color-active-bright)', values: path.balances })) ?? []
  return <section><Title info="Runs server-side Monte Carlo paths from the selected assumptions.">Monte Carlo simulation</Title><Panel className="p-4"><form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(6,minmax(100px,1fr))_auto_auto] xl:items-end">{fields.map((field) => <label key={field.key} className="text-ui-meta text-muted">{field.label}<input type="number" aria-label={field.label} min={field.min} max={field.max} step={field.step ?? 1} value={inputs[field.key]} onChange={(event) => setInputs((current) => ({ ...current, [field.key]: Number(event.target.value) }))} className="field-input mt-1 w-full text-right font-mono" /></label>)}<button type="button" onClick={() => { setInputs(defaults); setResult(null); setError('') }} className="secondary-button"><RotateCcw size={14} />Reset</button><button disabled={busy} className="primary-button"><Sparkles size={14} />{busy ? 'Running…' : 'Start simulation'}</button></form>{error ? <ErrorNote message={error} /> : null}{result ? <><div className="mt-5 overflow-x-auto"><div className="min-w-[640px]"><MonteCarloChart series={series} /></div></div><h3 className="mt-2 text-ui-title font-semibold text-ink">Simulation results</h3><div className="analytics-stats analytics-simulation mt-4">{stats.map(([label, value]) => <div key={label} className="p-4"><p className="text-ui-meta text-muted">{label}</p><p className="mt-1 font-mono text-ui-section font-semibold text-ink">{value}</p></div>)}</div></> : <div className="mt-5 rounded-panel border border-dashed border-line px-5 py-12 text-center text-ui-body text-muted">Set the assumptions and start a server simulation.</div>}</Panel></section>
}

export function SimulationTab({ source, performance }: { source: { id: string; type: AnalyticsSourceType }; performance: AnalyticsPerformance }) {
  return <div className="space-y-6">{performance.overview.totalTrades > 0
    ? <><p className="text-ui-body text-muted">OHLC scenarios end at the recorded exit. Later opening gaps fill at the open; unresolved ties use the stop first. Fees are charged once. Legacy journals without recorded stop friction assume zero extra slippage. The entry bar may include prices before the fill.</p><StopLossSimulator source={source} /><RrSimulator source={source} /></>
    : <Panel className="p-5"><h2 className="text-ui-title font-semibold">Trade simulations</h2><p className="mt-1 text-ui-body text-muted">Close a trade with an initial stop to compare stop-loss and risk-reward scenarios.</p></Panel>}<MonteCarloSimulator performance={performance} /></div>
}
