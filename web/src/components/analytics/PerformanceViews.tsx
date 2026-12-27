import { useMemo, useState } from 'react'
import { useAppearance } from '../../store/appearance'
import type { AnalyticsPerformance } from '../../api/analytics'
import type { SavedEvalAccount } from '../../store/eval-store'
import { toAnalyticsReportView, type AnalyticsReportView, type PointDatum, type SplitPointDatum } from './analytics-view-model'
import { EquityOverview, EvaluationObjectives } from './EvalAnalyticsOverview'
import { AnalyticsInsightStrip } from './AnalyticsInsights'
import { FrequencyChart, HorizontalDayBars, LineChart, SplitBars, VerticalBars } from './InteractiveAnalyticsCharts'
import { DecisionSectionTitle as SectionTitle, DecisionPanel as ReportPanel } from './DecisionIntelligenceUi'
import { PerformanceCalendar } from './PerformanceCalendar'
import { EvidenceButton, Measure, resultTone, signedDollars, useOpenTrades, type TradeGroup } from './TradeEvidence'

type TimeMetric = 'pnl' | 'rr' | 'profitPct' | 'winRate'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const compactMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })

const metricLabels: Record<TimeMetric, string> = {
  pnl: 'Total Profit/Loss',
  rr: 'Risk-Reward',
  profitPct: '% Profit',
  winRate: 'Win Rate',
}
interface ViewsProps { tab: 'overview' | 'performance' | 'time' | 'calendar'; data: AnalyticsPerformance; account: SavedEvalAccount | null; timeZone: string }
interface DetailProps { data: AnalyticsPerformance; report: AnalyticsReportView }

export function PerformanceViews({ tab, data, account, timeZone }: ViewsProps) {
  const standard = useAppearance().interfaceMode === 'standard'
  const report = useMemo(() => 'view' in data ? data.view as AnalyticsReportView : toAnalyticsReportView(data, timeZone), [data, timeZone])
  const open = useOpenTrades()
  return <div className="space-y-5">
    {tab === 'overview' && <>
      <EquityOverview performance={data} account={account} />
      {data.source.type === 'evaluation' && <EvaluationObjectives account={account} />}
    </>}
    {tab === 'performance' && <>
      <Expectancy data={data} />
      <Outcomes data={data} report={report} />
      <RrSummary data={data} report={report} />
    </>}
    {tab !== 'performance' && <>
      {tab === 'time' && <>
        <AnalyticsInsightStrip report={report} />
        <PerformanceByTime report={report} source={data} />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PerformanceByDay report={report} source={data} />
          <SessionTable data={data} />
        </div>
        <Monthly data={data} />
      </>}
      {(standard || tab === 'calendar') && <PerformanceCalendar entries={report.calendarEntries} initialDate={report.calendarInitialDate}
        onSelectDate={date => open?.({ date, label: 'Closed on ' + date, expected: data.calendar.find(row => row.date === date)?.trades })} />}
      {tab === 'time' && <TradeFrequency report={report} />}
    </>}
  </div>
}

function Expectancy({ data }: Pick<DetailProps, 'data'>) {
  const { expectancy: e, overview: o } = data
  const all = { expected: o.totalTrades }
  return <section>
    <SectionTitle>Expectancy &amp; profit factor</SectionTitle>
    <div className="analytics-stats">
      <Measure label="Total trades" help="Count of recorded closes, including breakeven trades." value={String(o.totalTrades)} detail={o.longTrades + ' ' + 'long' + ' · ' + o.shortTrades + ' ' + 'short'} group={all} />
      <Measure label="Expectancy" group={all} value={signedDollars.format(e.value)} tone={resultTone(e.value)} detail="Per closed trade" help="Net realized USD ÷ all closes, including breakevens. Uses actual amounts, not threshold classifications." />
      <Measure label="Profit factor" group={{ match: p => p.cents !== 0 }} value={e.profitFactor?.toFixed(2) ?? 'N/A'} detail={e.profitFactor === null ? 'No gross losses' : 'Gross profit / gross loss'} help="Sum of positive P&L ÷ absolute sum of negative P&L. Unitless; undefined when losses are zero." />
      <Measure label="Average win" group={{ match: p => p.cents > 0 }} value={e.averageWin ? signedDollars.format(e.averageWin) : '—'} tone="text-profit-bright" help="Gross profit in USD ÷ number of positive closes, regardless of threshold." />
      <Measure label="Average loss" group={{ match: p => p.cents < 0 }} value={e.averageLoss ? money.format(e.averageLoss) : '—'} tone="text-loss-bright" help="Sum of negative USD results ÷ number of negative closes, regardless of threshold." />
    </div>
  </section>
}

function Outcomes({ data, report }: DetailProps) {
  const labels = ['Trades', 'Best win / worst loss', 'Average return', 'Mean holding time', 'Longest run', 'Average run']
  const groups: TradeGroup[] = [
    { expected: data.winners.total, match: (row, limit) => row.cents > limit },
    { expected: data.losers.total, match: (row, limit) => row.cents < -limit },
  ]
  return <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
    <section><SectionTitle info="Returns are measured against initial balance. Runs count consecutive closes of the same outcome. A breakeven interrupts either run.">Winners and losers</SectionTitle>
      <ReportPanel className="overflow-x-auto"><table className="analytics-table" aria-label="Winners and losers"><thead><tr><th>Measure</th><th>Winners</th><th>Losers</th></tr></thead>
        <tbody>{labels.map((label, i) => <tr key={label}><th scope="row">{label}</th>
          {[report.winnerRows, report.loserRows].map((rows, side) => {
            const value = i && !groups[side].expected ? '—' : (i === 1 || i === 2) && !data.source.initialBalance ? 'N/A' : rows[i].value
            return <td key={side}><EvidenceButton label={(side ? 'Losers · ' : 'Winners · ') + label} group={groups[side]}>{value}</EvidenceButton></td>
          })}
        </tr>)}</tbody>
      </table></ReportPanel>
    </section>
    <section><SectionTitle info="Share = side closes ÷ all closes. Win rate = wins above the threshold ÷ closes on that side.">Performance by side</SectionTitle>
      <ReportPanel className="overflow-x-auto"><table className="analytics-table" aria-label="Performance by side"><thead><tr><th>Side</th><th>Trades</th><th>Share</th><th>Wins</th><th>Win rate</th></tr></thead>
        <tbody>{(['buy', 'sell'] as const).map(key => {
          const row = data.bySide[key]
          const side = key === 'buy' ? 'long' : 'short'
          const group: TradeGroup = { expected: row.trades, journal: t => t.side === side }
          return <tr key={key}><th scope="row" className="capitalize">{side}</th><td><EvidenceButton label={side} group={group}>{row.trades}</EvidenceButton></td>
            <td>{row.tradePercent.toFixed(1)}%</td><td><EvidenceButton label={side + ' winners'} group={{ ...group, expected: row.wins, match: (p, limit) => p.cents > limit }}>{row.wins}</EvidenceButton></td>
            <td>{row.trades ? row.winRate.toFixed(2) + '%' : '—'}</td></tr>
        })}</tbody></table>
        <div className="analytics-stats border-t border-line">
          <Measure label="Win rate" value={report.winRate} group={groups[0]} help="Winning closes ÷ all closed trades × 100. Breakevens remain in the denominator." />
          <Measure label="Breakeven trades" value={String(report.breakevenTrades)} group={{ expected: report.breakevenTrades, match: (p, limit) => Math.abs(p.cents) <= limit }} help="Closes within the applied USD threshold, including both endpoints." />
        </div>
      </ReportPanel>
    </section>
  </div>
}

function RrSummary({ data, report }: DetailProps) {
  const { series, excludedTrades, missingMarketDataTrades } = data.riskReward
  const rows = [
    { label: 'Average RR', value: report.averageRr + 'R', max: report.maxRr, points: series.actual, values: report.rrCurves.rr, help: 'Arithmetic mean of recorded realized R. One R equals the initial risk of that trade.' },
    { label: 'Ideal average RR', value: report.idealAverageRr + 'R', max: report.maxIdealRr, points: series.ideal, values: report.rrCurves.ideal, help: 'Mean maximum potential return in R across eligible closes. Hindsight only.' },
    { label: 'Missed opportunities', value: String(report.couldHaveProfitOrBe), max: report.couldHaveMaxIdealRr, points: series.missed, values: report.rrCurves.missed, help: 'Count of losing trades whose ideal R or favorable excursion exceeded 1.2R. The series uses ideal R when available and MFE otherwise.' },
  ]
  return <section><SectionTitle>Risk and reward</SectionTitle>
    <p className="mb-3 text-ui-table text-muted">Hindsight only · Up to seven days through the recorded cursor. {excludedTrades} without realized R · {missingMarketDataTrades} missing market data.</p>
    <div className="grid gap-4 lg:grid-cols-3">{rows.map(({ label, points, values, value, max, help }, i) => {
      const evidence = new Map(points.map(p => [p.tradeId, p.rr]))
      const hasMax = i !== 2 || series.ideal.some(p => evidence.has(p.tradeId))
      return <ReportPanel key={label} className="overflow-hidden">
        <Measure label={label} value={points.length || i === 2 ? value : '—'} help={help} group={{ expected: points.length, match: p => evidence.has(p.id), evidence: i ? evidence : undefined, unit: i === 1 ? 'Ideal R' : 'Potential R' }}
          detail={points.length + ' observations · ' + (i ? 'Max ideal ' : 'Max ') + (points.length && hasMax ? max + 'R' : '—')} />
        {values.length > 0 && <LineChart compact values={values} valueLabel={label} valueFormatter={value => value.toFixed(2) + 'R'} ariaLabel={label + ' in closing order'} />}
      </ReportPanel>
    })}</div>
  </section>
}

function SessionTable({ data }: Pick<DetailProps, 'data'>) {
  const session = (hour: number) => hour < 7 ? 'asia' : hour < 12 ? 'london' : hour < 21 ? 'new york' : 'out of session'
  return <section><SectionTitle info="Entry in UTC: Asia 00–07, London 07–12, New York 12–21, otherwise out of session. Average R excludes trades without risk.">Performance by session</SectionTitle>
    <ReportPanel className="overflow-x-auto"><table className="analytics-table" aria-label="Performance by session"><thead><tr><th>Session</th><th>Trades</th><th>Win rate</th><th>Avg R</th><th>Net P&amp;L</th></tr></thead>
      <tbody>{data.bySession.map(row => {
        const group: TradeGroup = { expected: row.totalTrades, journal: (_t, _hour, utc) => session(utc) === row.session.toLowerCase() }
        return <tr key={row.session}><th scope="row">{row.session}</th><td><EvidenceButton label={row.session} group={group}>{row.totalTrades}</EvidenceButton></td>
          <td>{row.totalTrades ? row.winRate.toFixed(1) + '%' : '—'}</td><td>{row.totalTrades && data.riskReward.series.actual.length ? row.averageRr.toFixed(2) + 'R' : '—'}</td>
          <td><EvidenceButton label={row.session + ' net P&L'} group={group} className={resultTone(row.totalPnl)}>{row.totalTrades ? signedDollars.format(row.totalPnl) : '—'}</EvidenceButton></td></tr>
      })}</tbody>
    </table></ReportPanel>
  </section>
}

function Monthly({ data }: Pick<DetailProps, 'data'>) {
  return <section><SectionTitle info="Monthly gain = net P&L ÷ starting balance for the month × 100. Undefined without a positive starting balance.">Performance by month</SectionTitle>
    <ReportPanel className="max-h-80 overflow-auto"><table className="analytics-table" aria-label="Performance by month"><thead><tr><th>Month</th><th>Trades</th><th>Net P&amp;L</th><th>Return</th><th>Ending balance</th></tr></thead>
      <tbody>{data.byMonth.map(row => <tr key={row.month}><th scope="row">{row.month}</th><td><EvidenceButton label={row.month} group={{ date: row.month, expected: row.totalTrades }}>{row.totalTrades}</EvidenceButton></td>
        <td><EvidenceButton label={row.month + ' net P&L'} group={{ date: row.month }} className={resultTone(row.monthlyPnl)}>{signedDollars.format(row.monthlyPnl)}</EvidenceButton></td>
        <td>{row.monthlyGainPercent === null ? 'N/A' : row.monthlyGainPercent.toFixed(2) + '%'}</td><td>{money.format(row.endingBalance)}</td></tr>)}</tbody>
    </table></ReportPanel>
  </section>
}

function PerformanceByTime({ report, source }: { report: AnalyticsReportView; source: AnalyticsPerformance }) {
  const [metric, setMetric] = useState<TimeMetric>('pnl')
  const data = report.performanceByTime[metric]
  const split = metric === 'pnl' || metric === 'profitPct'
  const splitFormatter = metric === 'profitPct'
    ? (value: number): string => `${value.toFixed(2)}%`
    : (value: number): string => money.format(value)
  return (
    <section>
      <SectionTitle info="Entry hour in the report timezone. Net profit is shown in USD or as a percentage of starting balance. R is mean realized risk multiple." action={
        <label className="relative">
          <span className="sr-only">Performance by time metric</span>
          <select value={metric} onChange={(event) => setMetric(event.target.value as TimeMetric)} className="field-input">
            {(Object.keys(metricLabels) as TimeMetric[]).map((key) => <option key={key} value={key}>{metricLabels[key]}</option>)}
          </select>

        </label>
      }>Performance by time</SectionTitle>
      <ReportPanel className="overflow-x-auto p-3 sm:p-5">
        <div>{metric === 'profitPct' && !source.source.initialBalance ? <p>Return undefined without starting capital.</p> : metric === 'rr' && !source.riskReward.series.actual.length ? <p>No recorded risk multiples.</p> : split
          ? <SplitBars data={data as SplitPointDatum[]} valueFormatter={splitFormatter} axisFormatter={metric === 'pnl' ? (value) => compactMoney.format(value) : undefined} ariaLabel={`${metricLabels[metric]} by entry hour`} />
          : <VerticalBars data={data as PointDatum[]} valueSuffix={metric === 'winRate' ? '%' : 'R'} tone={metric === 'winRate' ? 'green' : 'blue'} ariaLabel={`${metricLabels[metric]} by entry hour`} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2"><span className="shrink-0 text-ui-table text-muted">Trade groups</span>
          {source.byTime.pnl.filter(row => row.totalTrades).map(row => <EvidenceButton key={row.hour} label={row.hour + ':00 entries'} group={{ expected: row.totalTrades, journal: (_trade, hour) => row.hour === hour }} className="shrink-0 px-2 py-1 font-mono text-ui-table text-active-bright">{row.hour}:00 · {row.totalTrades}</EvidenceButton>)}
        </div>
      </ReportPanel>
    </section>
  )
}

function PerformanceByDay({ report, source }: { report: AnalyticsReportView; source: AnalyticsPerformance }) {
  return (
    <section>
      <SectionTitle info="By closing weekday in the selected timezone. Bars show gross profit and loss in USD. Rate = winning closes ÷ all closes.">Performance by day</SectionTitle>
      <ReportPanel className="overflow-x-auto px-4 py-5"><div><HorizontalDayBars data={report.dayData} /><div className="flex flex-wrap gap-x-4 gap-y-2 pt-2">{source.byDay.filter(day => day.totalTrades > 0).map(day => <EvidenceButton key={day.day} group={{ weekday: day.day, expected: day.totalTrades }} label={day.day + ' closes'} className="text-ui-table text-active-bright">{day.day} · {day.totalTrades}</EvidenceButton>)}</div></div></ReportPanel>
    </section>
  )
}

function TradeFrequency({ report }: { report: AnalyticsReportView }) {
  return (
    <section>
      <SectionTitle info="Trades per week shows how many trades you take each week so you can track consistency and spot when momentum drops.">Average trade frequency</SectionTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        {report.frequencyData.map((datum) => <ReportPanel key={datum.title} className="p-4">
          <div className="flex items-baseline justify-between gap-3"><h3 className="text-ui-title font-semibold text-ink">{datum.title}</h3><p className="text-ui-body text-muted">Avg <span className="font-mono font-semibold text-ink">{datum.average}</span></p></div>
          <FrequencyChart labels={datum.labels} values={datum.values} ariaLabel={`${datum.title}, average ${datum.average}`} />
        </ReportPanel>)}
      </div>
    </section>
  )
}
