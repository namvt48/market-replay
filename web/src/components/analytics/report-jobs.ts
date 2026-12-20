import {
  fetchAnalyticsDrawdown, fetchAnalyticsEdge, fetchAnalyticsExecution, fetchAnalyticsPerformance,
  runStopLossSimulation, runRrSimulation, type AnalyticsPerformance, type AnalyticsSourceType,
} from '../../api/analytics'
import { fetchTrades } from '../../api/client'
import type { ChartTimezone } from '../../replay/chart-timezone'
import type { Catalog } from '../../research/records'
import { toAnalyticsReportView } from './analytics-view-model'
import { readSample, reportSample, type Sample, type Scope } from './dashboard-data'
import { summarize, fan, type Range } from './dashboard-math'
import type { Unit } from './dashboard-layout'
import type { EvalChartPeriod } from './eval-analytics-period'
import { equityCurve, reportRisk } from './report-model'
import { summarizeTags, type TagInput } from './report-tags'

interface Source { type: AnalyticsSourceType; id: string }
interface Dashboard { samples: Sample[]; unit: Unit; threshold: number; range: Range | null; simulate: boolean }
interface Read { scope?: Scope; current: AnalyticsPerformance; plans: Catalog['plans']; zone: ChartTimezone }
interface Curve { points: AnalyticsPerformance['equityCurve']; initial: number; period: EvalChartPeriod; timeZone: string }

const jobs = {
  async performance(input: Source & { threshold: number; zone: string }, signal: AbortSignal) {
    const data = await fetchAnalyticsPerformance(input.type, input.id, input.threshold, input.zone, signal)
    return { ...data, view: toAnalyticsReportView(data, input.zone), risk: reportRisk(data) }
  },
  drawdown: (s: Source, signal: AbortSignal) => fetchAnalyticsDrawdown(s.type, s.id, signal),
  edge: (s: Source, signal: AbortSignal) => fetchAnalyticsEdge(s.type, s.id, signal),
  execution: (s: Source, signal: AbortSignal) => fetchAnalyticsExecution(s.type, s.id, signal),
  stop: (s: Source & { reductions: number[] }, signal: AbortSignal) => runStopLossSimulation(s.type, s.id, s.reductions, signal),
  rr: (s: Source & { targets: number[] }, signal: AbortSignal) => runRrSimulation(s.type, s.id, s.targets, signal),
  trades: ({ id }: { id: string }) => fetchTrades(id),
  async tags(input: TagInput) {
    return summarizeTags(input, input.sourceId && input.documents.length ? await fetchTrades(input.sourceId) : undefined)
  },
  equity: ({ points, initial, period, timeZone }: Curve) => equityCurve(points, initial, period, timeZone),
  sample: ({ scope, current, plans, zone }: Read, signal: AbortSignal) => scope
    ? readSample(scope, current, plans, zone, signal) : reportSample(current, zone),
  dashboard({ samples, unit, threshold, range, simulate }: Dashboard) {
    const series = samples.map((sample, i) => summarize(sample, unit, threshold, range, i))
    const simulation = simulate ? fan(series[0].days, unit) : null
    return { series, simulation }
  },
}
export type Job = keyof typeof jobs
export type Input<K extends Job> = Parameters<typeof jobs[K]>[0]
export type Output<K extends Job> = Awaited<ReturnType<typeof jobs[K]>>

export function calculate<K extends Job>(job: K, input: Input<K>, signal: AbortSignal) {
  // TypeScript loses the correlation of an indexed key and its argument here.
  const run = jobs[job] as (input: Input<K>, signal: AbortSignal) => Output<K> | Promise<Output<K>>
  return run(input, signal)
}
