import { EvidenceButton, type TradeGroup } from './TradeEvidence'
import { Check, CircleAlert, FlaskConical, Scale, ShieldCheck, TrendingUp } from 'lucide-react'
import type { AnalyticsEdge } from '../../api/analytics'
import { uiText } from '../../locale/text'
import { ConfidenceBand, StabilityChart } from './DecisionIntelligenceCharts'
import { DecisionMetric, DecisionPanel, DecisionSectionTitle, SignalBadge } from './DecisionIntelligenceUi'

interface EdgeTabProps { report: AnalyticsEdge }
type Screen = NonNullable<AnalyticsEdge['decision']>
type Sample = AnalyticsEdge['walkForward']['inSample']

const verdictCopy = {
  insufficient: { title: 'Insufficient sample', tone: 'warning' },
  'no-evidence': { title: 'No evidence of a positive edge', tone: 'warning' },
  'oos-failed': { title: 'OOS failed', tone: 'negative' },
  unstable: { title: 'Unstable edge', tone: 'warning' },
  candidate: { title: 'Candidate edge', tone: 'neutral' },
} as const

const fullSampleCopy = {
  edge: 'Positive full-sample test', insufficient: 'Too few trades',
  'no-evidence': 'No positive evidence', 'zero-edge': 'Below breakeven',
}

function percentage(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`
}

function formatPValue(value: number | null): string {
  return value === null ? '—' : value < 0.001 ? '<0.001' : value.toFixed(3)
}

function sampleValue(sample: Sample): string {
  return sample.trades ? `${sample.expectancyR.toFixed(3)}R` : '—'
}

function sampleNote(sample: Sample): string {
  if (!sample.trades) return 'No separate sample'
  if (sample.startTs == null || sample.endTs == null) return `${sample.trades} trades`
  const date = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10)
  return `${sample.trades} trades · ${sample.days ?? '—'} days · ${sample.blocks ?? '—'} blocks · ${date(sample.startTs)} – ${date(sample.endTs)}`
}

function edgeGroup(report: AnalyticsEdge, sample?: Sample): TradeGroup {
  const eligible = report.edge.sampleSize
  const start = sample && sample === report.walkForward.outOfSample ? eligible - sample.trades : 0
  return { expected: sample?.trades ?? eligible, eligibleCount: eligible, eligibleSlice: [start, start + (sample?.trades ?? eligible)] }
}

function decisionCopy(report: AnalyticsEdge) {
  const { decision, edge, walkForward: { inSample, outOfSample } } = report
  if (!decision) {
    // Older reports contain no day-block evidence. Never unlock sizing from the trade test alone.
    if (edge.sampleSize < 50) return { ...verdictCopy.insufficient, description: 'At least 50 eligible trades are required.' }
    if (inSample.expectancyR > 0 && outOfSample.trades && outOfSample.expectancyR <= 0) {
      return { ...verdictCopy['oos-failed'], description: 'The latest trades did not retain positive expectancy.' }
    }
    if (edge.verdict !== 'edge' || report.bootstrap.expectancyR.lower <= 0) {
      return { ...verdictCopy['no-evidence'], description: 'The historical test or expectancy interval did not clear zero.' }
    }
    if (report.walkForward.parameterSensitivity?.shape === 'knife-edge' || (report.walkForward.retentionRatio ?? 0) < 0.65) {
      return { ...verdictCopy.unstable, description: 'Check holdout retention and parameter sensitivity before collecting new data.' }
    }
    return { ...verdictCopy.insufficient, description: 'This report lacks day-block evidence. Recompute before drawing conclusions.' }
  }
  const reasons: Record<Screen['reasons'][number], string> = {
    sample: 'At least 50 trades with a finite R multiple are required.',
    'nonpositive-oos': `Expectancy fell from ${sampleValue(inSample)} in sample to ${sampleValue(outOfSample)} in the holdout.`,
    'full-sample': 'The full sample needs positive expectancy, p < 0.05 and a win rate above an estimable breakeven rate.',
    'day-blocks': `The screen requires at least ${decision.minBlocks} separate day blocks. More exits on one day do not add blocks.`,
    holdout: `The holdout needs at least ${decision.minOosTrades} trades across ${decision.minOosBlocks} blocks.`,
    interval: 'The lower bound of the day-block expectancy interval is not above zero.',
    retention: `The holdout must retain at least ${percentage(decision.minRetention, 0)} of a positive in-sample mean.`,
    windows: 'Half or fewer of the chronological windows have positive expectancy.',
    sensitivity: 'The OHLC proxy shows strong dependence on stop or target distance.',
    concentration: `The largest ${report.decomposition.topN} wins account for at least half of gross winning R.`,
  }
  const description = decision.status === 'candidate'
    ? 'The historical screen passed. Freeze the setup and test it on new, unseen data before acting on it.'
    : decision.reasons.map((reason) => uiText(reasons[reason])).join(' ')
  return { ...verdictCopy[decision.status], description }
}

function SampleAudit({ report }: EdgeTabProps) {
  const { audit, decomposition } = report
  const missing = audit.missingMarketDataTrades ?? audit.totalTrades - audit.excludedNoInitialRisk - audit.marketDataCoverageTrades
  return (
    <div className="border-t border-line px-5 py-4 text-ui-body leading-6 text-muted sm:px-7">
      <h4 className="mb-1 font-semibold text-ink">Sample audit · {audit.totalTrades} closed trades</h4>
      <p>R statistics: {audit.eligibleRTrades} included · {audit.excludedNoRMultiple} excluded without a finite R multiple.
        {decomposition.timingTrades !== undefined && ` Timing: ${decomposition.timingTrades} with both R and initial risk.`}</p>
      <p>OHLC proxy: {audit.eligibleExcursionTrades} covered · {audit.excludedNoInitialRisk} missing or invalid initial risk · {missing} missing market data.</p>
      {audit.warnings?.map((warning) => <p key={warning} className="text-caution-bright">{warning === 'zeroVarianceSample'
        ? 'No sample variation: the t-test is undefined.'
        : warning.replace('smallSymbolGroup:', 'Fewer than 20 covered trades for ')}</p>)}
    </div>
  )
}

function EvidenceHeader({ report }: EdgeTabProps) {
  const { edge, walkForward: wf } = report
  const verdict = decisionCopy(report)
  return (
    <section>
      <DecisionSectionTitle info="The verdict combines sample size, full-sample evidence, day-block uncertainty, chronological holdout and stability. These are screening rules, not proof of future performance.">Edge verdict</DecisionSectionTitle>
      <DecisionPanel className="overflow-hidden">
        <div className="grid gap-7 p-5 sm:p-5 lg:grid-cols-[1.2fr_1fr] lg:items-center">
          <div className="max-w-2xl">
            <SignalBadge label="Exploratory only" tone={verdict.tone} />
            <h3 className="mt-4 text-ui-page font-semibold leading-8 tracking-[-0.025em] text-ink sm:text-ui-kpi">{verdict.title}</h3>
            <p className="mt-3 max-w-[66ch] text-ui-body leading-6 text-ink">{verdict.description}</p>
            <p className="mt-2 max-w-[66ch] text-ui-body leading-6 text-muted">This is a retrospective split, not a locked independent experiment. Repeated searches are not corrected for multiple testing.</p>
          </div>
          <dl className="grid grid-cols-2 gap-x-5 gap-y-4 border-t border-line pt-6 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <DecisionMetric label="Eligible sample" help="Count of closed trades with finite recorded R, where 1R is the initial risk." group={edgeGroup(report)} value={`${edge.sampleSize} trades`} note={fullSampleCopy[edge.verdict]} />
            <DecisionMetric label="Full-sample p-value" group={edgeGroup(report)} help="Two-sided t-test of mean R against zero. Unitless; not a probability that the strategy works." value={formatPValue(edge.pValue)} note={`Two-sided t = ${edge.tStatistic?.toFixed(2) ?? '—'} · assumes independent trades`} />
            <DecisionMetric label="In-sample E[R]" group={edgeGroup(report, wf.inSample)} help="Mean realized R per eligible trade in the earlier sample." value={sampleValue(wf.inSample)} note={`${wf.inSample.trades} trades`} />
            <DecisionMetric label="Out-of-sample E[R]" group={edgeGroup(report, wf.outOfSample)} help="Mean realized R per eligible trade in the later sample." value={sampleValue(wf.outOfSample)} note={`${wf.outOfSample.trades} trades`} tone={!wf.outOfSample.trades ? 'warning' : wf.outOfSample.expectancyR > 0 ? 'positive' : 'negative'} />
          </dl>
        </div>
        <details><summary className="cursor-pointer border-t border-line px-5 py-3 text-ui-table font-medium text-active-bright">Sample audit · {report.audit.eligibleRTrades} of {report.audit.totalTrades} eligible</summary><SampleAudit report={report} /></details>
      </DecisionPanel>
    </section>
  )
}

function Uncertainty({ report }: EdgeTabProps) {
  const { bootstrap: b, edge } = report
  const byDay = b.method === 'trading-day-block'
  const showInterval = byDay ? (b.blocks ?? 0) > 1 : edge.sampleSize > 1
  const interval = b.expectancyR
  return (
    <section>
      <DecisionSectionTitle info="Seeded resampling with replacement estimates uncertainty in mean R per close. Day blocks preserve within-day dependence but assume separate blocks are independent.">Expectancy and validity</DecisionSectionTitle>
      <DecisionPanel className="p-4 sm:p-4">
        <div className="grid gap-4 lg:grid-cols-[260px_1fr] lg:items-center">
          <div className="lg:border-r lg:border-line lg:pr-6">
            <p className="text-ui-body text-muted">Observed expectancy</p>
            <EvidenceButton group={edgeGroup(report)} label="Observed expectancy" className={`mt-1 text-ui-kpi font-semibold tabular-nums ${edge.expectancyR > 0 ? 'text-profit-bright' : edge.expectancyR < 0 ? 'text-loss-bright' : 'text-ink'}`}>{edge.sampleSize ? `${edge.expectancyR.toFixed(3)}R` : '—'}</EvidenceButton>
            {showInterval && <p className="mt-2 text-ui-body text-muted">{percentage(b.confidence, 0)} interval: {interval.lower.toFixed(3)}R to {interval.upper.toFixed(3)}R</p>}
          </div>
          <div className="overflow-x-auto">
            {!showInterval ? <p className="text-ui-body text-muted">Too few separate observations to estimate uncertainty.</p>
              : b.confidence === 0.9 ? <ConfidenceBand lower={interval.lower} median={interval.median} upper={interval.upper} actual={edge.expectancyR} />
                : <DecisionMetric label="Bootstrap median" value={`${interval.median.toFixed(3)}R`} />}
          </div>
        </div>
        <p className="mt-4 border-t border-line pt-4 text-ui-body leading-6 text-muted">
          {byDay ? `Day-block bootstrap · ${b.blocks} blocks of UTC close dates` : 'Individual-trade bootstrap · no day-block evidence'} · {b.iterations} resamples · seed {b.seed}.
          {showInterval && ` Peak-to-trough drawdown interval: ${b.maxDrawdownR.lower.toFixed(2)}R to ${b.maxDrawdownR.upper.toFixed(2)}R.`}
        </p>
        {showInterval && <p className="mt-2 text-ui-table text-muted">Trade-R Sharpe · unannualized bootstrap interval: {b.tradeRSharpe ? b.tradeRSharpe.lower.toFixed(2) + ' to ' + b.tradeRSharpe.upper.toFixed(2) : 'N/A'}</p>}
      </DecisionPanel>
    </section>
  )
}

function Decomposition({ report }: EdgeTabProps) {
  const { edge, decomposition: d } = report
  const timing = { 'exit-leak': 'Exit leak detected', 'entry-good': 'Entry quality leads', 'entry-risk': 'Entry heat elevated', balanced: 'Timing balanced' }
  return (
    <section>
      <DecisionSectionTitle info="Hit rate, payoff asymmetry, execution timing and dependence on large wins use different eligible subsets. See the sample audit above.">Edge decomposition</DecisionSectionTitle>
      <div className="grid gap-3 lg:grid-cols-3">
        <DecisionPanel className="p-5">
          <div className="flex items-center justify-between"><h3 className="font-semibold text-ink">Hit rate × payoff</h3><Scale size={17} className="text-active-bright" /></div>
          <p className="mt-5 font-mono text-ui-section text-ink">{edge.sampleSize ? `${edge.winRate.toFixed(1)}%` : '—'} × {edge.averageRR === null ? '—' : `${edge.averageRR.toFixed(2)}R`}</p>
          <p className="mt-2 text-ui-body leading-5 text-muted">Average win {edge.winRate ? `${edge.averageWinR.toFixed(2)}R` : '—'} versus average loss {edge.lossRate ? `${Math.abs(edge.averageLossR).toFixed(2)}R` : '—'}.</p>
        </DecisionPanel>
        <DecisionPanel className="p-5">
          <div className="flex items-center justify-between"><h3 className="font-semibold text-ink">Timing edge</h3><TrendingUp size={17} className="text-active-bright" /></div>
          <p className="mt-5 text-ui-section font-semibold text-ink">{d.timingTrades === 0 ? 'Unavailable' : timing[d.timingFlag]}</p>
          <p className="mt-2 text-ui-body leading-5 text-muted">{d.timingTrades === 0 ? 'Requires both R and initial risk.' : `Average MFE ${d.averageMfeR.toFixed(2)}R · MAE ${d.averageMaeR.toFixed(2)}R · capture ${d.averageMfeR > 0 ? percentage(d.captureRatio) : '—'}.`}</p>
        </DecisionPanel>
        <DecisionPanel className="p-5">
          <div className="flex items-center justify-between"><h3 className="font-semibold text-ink">Profit concentration</h3><FlaskConical size={17} className="text-active-bright" /></div>
          <p className={`mt-5 font-mono text-ui-section ${d.concentrationFlag === 'diversified' ? 'text-ink' : 'text-caution-bright'}`}>{edge.winRate ? `${d.topNConcentrationPercent.toFixed(1)}%` : '—'}</p>
          <p className="mt-2 text-ui-body leading-5 text-muted">{edge.winRate ? `Share of gross winning R from the top ${d.topN} wins · ${d.concentrationFlag}.` : 'No winning R to decompose.'}</p>
        </DecisionPanel>
      </div>
    </section>
  )
}

function Sensitivity({ report }: EdgeTabProps) {
  const grid = report.walkForward.parameterSensitivity
  if (!grid?.points.length) return <p className="mt-6 border-t border-line pt-4 text-ui-body text-muted">Sensitivity unavailable: requires initial risk and market data.</p>
  const targets = grid.points.filter((p) => p.stopDeltaPercent === 0)
  const stops = grid.points.filter((p) => p.targetDeltaPercent === 0)
  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-ink">SL / TP sensitivity · OHLC proxy</h3>
        <SignalBadge label={`${grid.shape === 'plateau' ? 'Plateau' : 'Knife-edge'} · ${grid.rangeR.toFixed(3)}R spread`} tone={grid.shape === 'plateau' ? 'neutral' : 'warning'} />
      </div>
      <p className="mb-4 text-ui-body leading-6 text-muted">Each cell is mean R per covered close, not a new backtest. Bars stop at the recorded exit; later opening gaps take precedence, then stop first for unresolved ties. Missing targets stay unset. No tick sequence or new fills are inferred.</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[610px] border-separate border-spacing-1 text-right font-mono text-ui-table tabular-nums" aria-label="Mean R by change in stop and target distance">
          <thead className="text-muted"><tr><th scope="col">SL / TP</th>{targets.map((p) => <th key={p.targetDeltaPercent} scope="col">{p.targetDeltaPercent}%</th>)}</tr></thead>
          <tbody>{stops.map((stop) => (
            <tr key={stop.stopDeltaPercent}>
              <th scope="row" className="text-muted">{stop.stopDeltaPercent}%</th>
              {grid.points.filter((p) => p.stopDeltaPercent === stop.stopDeltaPercent).map((p) => (
                <td key={p.targetDeltaPercent} className={`h-[var(--ui-row)] rounded-control border px-3 ${!p.stopDeltaPercent && !p.targetDeltaPercent ? 'border-active-bright' : 'border-line'} ${p.expectancyR > 0 ? 'bg-profit/10 text-profit-bright' : p.expectancyR < 0 ? 'bg-loss/10 text-loss-bright' : 'text-ink'}`}>{p.expectancyR.toFixed(3)}R</td>
              ))}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  )
}

function Robustness({ report }: EdgeTabProps) {
  const { walkForward: wf, decision } = report
  const byDay = wf.splitUnit === 'utc-close-day'
  const hasSplit = wf.inSample.trades > 0 && wf.outOfSample.trades > 0
  return (
    <section>
      <DecisionSectionTitle info="One chronological split and non-overlapping historical windows. This does not refit or optimize a strategy.">Walk-forward robustness</DecisionSectionTitle>
      <DecisionPanel className="p-4 sm:p-4">
        <p className="mb-5 text-ui-body leading-6 text-muted">{byDay
          ? `Target: first ${percentage(wf.split, 0)} of distinct UTC close dates in sample. Dates linked by open positions stay together. Windows group whole blocks.`
          : 'Trade-order split only. No usable date partition; results cannot support a candidate.'}</p>
        <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <dl className="grid grid-cols-2 gap-5">
              <DecisionMetric label="IS · earlier" group={edgeGroup(report, wf.inSample)} help="Mean realized R per eligible trade in the earlier sample." value={sampleValue(wf.inSample)} note={sampleNote(wf.inSample)} />
              <DecisionMetric label="OOS · latest" group={edgeGroup(report, wf.outOfSample)} help="Mean realized R per eligible trade in the later sample." value={sampleValue(wf.outOfSample)} note={sampleNote(wf.outOfSample)} />
              <DecisionMetric label="OOS − IS" group={edgeGroup(report)} help="Later mean R minus earlier mean R." value={hasSplit ? `${wf.expectancyDeltaR.toFixed(3)}R` : '—'} />
              <DecisionMetric label="OOS retention" group={edgeGroup(report)} help="Later mean R ÷ positive earlier mean R × 100." value={!hasSplit || wf.retentionRatio === null || wf.inSample.expectancyR <= 0 ? '—' : percentage(wf.retentionRatio)} note={decision && `Screen: ≥ ${percentage(decision.minRetention, 0)} of positive IS`} />
            </dl>
            {decision && wf.windows.length > 0 && <p className="mt-5 text-ui-body text-muted">{decision.positiveWindows} of {wf.windows.length} windows positive · a majority is required.</p>}
          </div>
          <div className="overflow-x-auto border-t border-line pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">{wf.windows.length > 1 ? <StabilityChart windows={wf.windows} /> : <p className="text-ui-body text-muted">Not enough windows for comparison.</p>}</div>
        </div>
        <Sensitivity report={report} />
      </DecisionPanel>
    </section>
  )
}

function KellyEligibilityStrip({ report }: EdgeTabProps) {
  const { edge, walkForward: { outOfSample }, decision } = report
  const clears = edge.breakevenRate !== null && edge.winRate > edge.breakevenRate
  const checks = [
    { label: 'Sample size', value: `${edge.sampleSize}/50`, passed: edge.sampleSize >= 50 },
    { label: 'Statistical evidence', value: `p ${formatPValue(edge.pValue)}`, passed: edge.pValue !== null && edge.pValue < 0.05 && edge.expectancyR > 0 },
    { label: 'Breakeven', value: edge.breakevenRate === null ? '—' : `${edge.winRate.toFixed(1)}% ${clears ? '>' : '≤'} ${edge.breakevenRate.toFixed(1)}%`, passed: clears },
    { label: 'OOS expectancy', value: outOfSample.trades ? `${outOfSample.expectancyR.toFixed(2)}R` : '—', passed: outOfSample.trades > 0 && outOfSample.expectancyR > 0 },
    { label: 'Payoff ratio', value: edge.averageRR === null ? '—' : `${edge.averageRR.toFixed(2)}R`, passed: edge.averageRR !== null && edge.averageRR > 0 },
    { label: 'Decision', value: decision ? verdictCopy[decision.status].title : 'Missing day checks', passed: decision?.status === 'candidate' },
  ]
  return (
    <div role="status" aria-label="Kelly eligibility" className="mb-5 flex flex-wrap items-center gap-2 rounded-control border border-line bg-surface-0 px-3 py-2">
      <span className="mr-1 text-ui-meta font-semibold text-muted">Kelly checks</span>
      {checks.map((check) => (
        <span key={check.label} className={`inline-flex flex-wrap items-center gap-1 rounded-control border px-2 py-1 text-ui-meta ${check.passed ? 'border-profit/50 text-profit-bright' : 'border-caution/50 text-caution-bright'}`}>
          {check.passed ? <Check size={13} aria-hidden="true" /> : <CircleAlert size={13} aria-hidden="true" />}
          <span>{check.label}</span><span className="font-mono tabular-nums">{check.value}</span>
        </span>
      ))}
    </div>
  )
}

function Sizing({ report }: EdgeTabProps) {
  const sizing = report.decision?.status === 'candidate' ? report.sizing : null
  return (
    <section>
      <DecisionSectionTitle info="Binary Kelly uses conditional win and loss rates and average payoff magnitudes. It does not model the entire return distribution.">Position sizing</DecisionSectionTitle>
      <DecisionPanel className="p-5 sm:p-5">
        <KellyEligibilityStrip report={report} />
        {sizing ? <div className="grid gap-7 lg:grid-cols-[1.2fr_1fr] lg:items-center">
          <div>
            <h3 className="text-ui-section font-semibold text-ink">Exploratory Kelly estimate</h3>
            <p className="mt-3 max-w-[68ch] text-ui-body leading-6 text-muted">A binary approximation based on historical average payoffs, not a recommendation for live risk.</p>
          </div>
          <dl className="grid grid-cols-2 gap-5">
            <DecisionMetric label="Full Kelly approximation" help="Conditional win probability minus conditional loss probability divided by the payoff ratio. Percent of capital." value={percentage(sizing.fullKelly)} />
            <DecisionMetric label="Fractional Kelly" help="Full Kelly multiplied by the chosen fraction, as a percentage of capital." value={percentage(sizing.fractionalKelly)} />
            <DecisionMetric label="Capped estimate / trade" help="Fractional estimate limited by the maximum risk cap. Percent of capital per trade." value={percentage(sizing.suggestedRiskPerTrade)} />
            <DecisionMetric label="Risk cap" help="Maximum permissible percentage of capital at risk per trade." value={percentage(sizing.maxRiskCap)} note={sizing.capped ? 'Cap applied' : 'Cap not binding'} />
          </dl>
        </div> : <div className="flex items-start gap-4">
          <ShieldCheck size={22} className="mt-0.5 text-caution-bright" />
          <div><h3 className="text-ui-section font-semibold text-ink">Sizing remains locked</h3><p className="mt-2 text-ui-body leading-6 text-muted">Kelly requires a candidate and observed wins and losses.</p></div>
        </div>}
      </DecisionPanel>
    </section>
  )
}

export function EdgeTab({ report }: EdgeTabProps) {
  return (
    <div className="space-y-11">
      <EvidenceHeader report={report} />
      <Uncertainty report={report} />
      <Robustness report={report} />
      <Decomposition report={report} />
      <Sizing report={report} />
    </div>
  )
}
