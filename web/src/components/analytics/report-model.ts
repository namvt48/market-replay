import type { AnalyticsPerformance } from '../../api/analytics'
import { dailyRisk } from '../../research/metrics'
import { groupEvalEquityCurve, type EvalChartPeriod } from './eval-analytics-period'

export interface TradePoint {
  id: string
  closed: number | null
  cents: number
  rr: number | null
}

export function closedPoints(performance: AnalyticsPerformance): TradePoint[] {
  const multiples = new Map<string, number>()
  for (const point of performance.riskReward.series.actual) multiples.set(point.tradeId, point.rr)
  const result: TradePoint[] = []
  let previous = 0
  for (const point of performance.equityCurve) {
    const net = Math.round(point.cumulativePnl * 100)
    if (point.tradeId !== null) {
      result.push({ id: point.tradeId, closed: point.closedAt ? Math.trunc(Date.parse(point.closedAt) / 1000) : null,
        cents: net - previous, rr: multiples.get(point.tradeId) ?? null })
    }
    previous = net
  }
  return result
}

export function reportRisk(performance: AnalyticsPerformance) {
  const daily = new Map<number, number>()
  const points = closedPoints(performance)
  if (points.length !== performance.overview.totalTrades) return null
  for (const point of points) {
    if (point.closed === null || !Number.isFinite(point.closed)) return null
    const day = Math.floor(point.closed / 86400)
    daily.set(day, (daily.get(day) ?? 0) + point.cents)
  }
  const results = dailyRisk(Array.from(daily.values()))
  const worst = new Set(Array.from(daily.keys()).sort((a, b) => daily.get(a)! - daily.get(b)!).slice(0, Math.ceil(daily.size * 0.05)))
  return { ...results, days: daily.size, worst }
}

export function equityCurve(input: AnalyticsPerformance['equityCurve'], initial: number, period: EvalChartPeriod, timeZone: string) {
  const points = groupEvalEquityCurve(input, period, timeZone)
  // Sample the full-resolution running peak, not the peak of bucket closes.
  const drawdown: number[] = []
  let maxDrawdown = 0
  let peak = Math.round(initial * 100)
  for (const point of input) {
    const balance = Math.round(point.balance * 100)
    peak = Math.max(peak, balance)
    const drop = (balance - peak) / 100
    maxDrawdown = Math.min(maxDrawdown, drop)
    if (point === points[drawdown.length]) drawdown.push(drop)
  }
  return {
    drawdown, maxDrawdown: input.length ? maxDrawdown : null,
    times: points.map(p => p.closedAt ? Date.parse(p.closedAt) : null),
    values: points.map(p => p.cumulativePnl),
    balances: points.map(p => p.balance),
  }
}
