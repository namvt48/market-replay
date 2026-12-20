import { dailyRisk } from '../../research/metrics'
import { defaultSeed, generator, quantile } from '../../research/risk-paths'
import type { Close, Sample } from './dashboard-data'
import type { Unit } from './dashboard-layout'

export type Range = readonly [number, number]
export interface Observation { trade: Close; value: number; sum: number; dd: number }
export interface Point { x: number; y: number }
export interface Curve { name: string; points: Point[]; color: string }
export const colors = ['active-bright', 'caution-bright', 'evaluation', 'profit-bright']
export const ink = (name: string) => 'var(--color-' + name + ')'
export const sign = (v: number) => ink(v < 0 ? 'loss-bright' : v > 0 ? 'profit-bright' : 'muted')
const formats = [1, 2, 4].map(maximumFractionDigits => new Intl.NumberFormat('en-US', { maximumFractionDigits }))
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fixed = (v: number, digits = 2) => formats[digits === 1 ? 0 : digits === 2 ? 1 : 2].format(v)
export function amount(n: number | null, unit: Unit) {
  if (n === null) return '—'
  const value = unit === 'USD' ? n / 100 : n
  const digits = unit === 'USD' ? 2 : 4
  const abs = Math.abs(value)
  const body = abs > 0 && abs < 10 ** -digits ? abs.toExponential(2) : unit === 'USD' ? money.format(abs) : fixed(abs, digits)
  const suffix = unit === 'USD' ? '' : unit === 'ticks' ? 't' : unit
  return (value < 0 ? '−' : value > 0 ? '+' : '') + (unit === 'USD' ? '$' : '') + body + suffix
}

function denominated(t: Close, unit: Unit, capital: number) {
  switch (unit) {
    case 'USD': return t.cents
    case 'R': return t.r
    case 'ticks': return t.ticks
    case '%': return capital > 0 ? 100 * t.cents / capital : null
  }
}

export function summarize(sample: Sample, unit: Unit, threshold: number, range: Range | null, index: number) {
  const rows = range ? sample.rows.filter(t => t.at >= range[0] && t.at <= range[1]) : sample.rows
  const observations: Observation[] = [], days = new Map<string, number>()
  let sum = 0, peak = 0, drawdown = 0, wins = 0, bound = 0
  const mixed = unit === 'ticks' && new Set(rows.map(t => t.symbol).filter(Boolean)).size > 1
  for (const trade of rows) {
    const value = mixed ? null : denominated(trade, unit, sample.capital)
    if (value == null || !Number.isFinite(value)) continue
    bound += Math.abs(value)
    if (unit === 'USD' && !Number.isSafeInteger(bound)) throw new RangeError('Unsafe cents precision.')
    sum += value
    peak = Math.max(peak, sum)
    drawdown = Math.min(drawdown, sum - peak)
    if (trade.cents > threshold) wins++
    observations.push({ trade, value, sum, dd: sum - peak })
    days.set(trade.date, (days.get(trade.date) ?? 0) + value)
  }
  const count = observations.length, risk = dailyRisk([...days.values()])
  const stats = { ...risk, count, win: count ? wins * 100 / count : null, net: count ? sum : null,
    expectancy: count ? sum / count : null, dd: count ? drawdown : null }
  return { name: sample.name, rows, observations, days, stats, mixed, color: colors[index] }
}
export type Series = ReturnType<typeof summarize>

export function lines(series: Series[], id: 'rolling' | 'equity' | 'underwater', window: number): Curve[] {
  return series.map(({ observations, name, color }) => {
    const points: Point[] = []
    for (let i = 0; i < observations.length; i++) {
      const { trade, sum, dd } = observations[i]
      if (id === 'rolling' && i < window - 1) continue
      const y = id === 'equity' ? sum : id === 'underwater' ? dd : (sum - (observations[i - window]?.sum ?? 0)) / window
      points.push({ x: trade.at, y })
    }
    return { name, points, color }
  }).filter(c => c.points.length)
}

export function regimeLines(series: Series): Curve[] {
  const levels = ['Low', 'Normal', 'High', 'Extreme']
  return levels.map((name, i) => {
    const points: Point[] = []
    let sum = 0
    for (const { trade, value } of series.observations) {
      if (trade.regime !== name) continue
      sum += value
      points.push({ x: trade.at, y: sum })
    }
    return { name, points, color: colors[i] }
  }).filter(c => c.points.length)
}

// Circular moving blocks retain consecutive active days and all scale-outs
// inside each date. Quantiles are pointwise, not simultaneous path bounds.
export function fan(days: Map<string, number>, unit: Unit) {
  const values = [...days.values()], n = values.length
  if (n < 5) return null
  const horizon = Math.min(n, 252), block = Math.max(2, Math.round(Math.cbrt(n)))
  if (unit === 'USD' && values.some(v => !Number.isSafeInteger(Math.abs(v) * horizon))) return null
  const paths = new Float64Array(1000), sort = new Float64Array(paths.length)
  const starts = new Uint32Array(paths.length), random = generator(defaultSeed)
  const lower: Point[] = [{ x: 0, y: 0 }], median: Point[] = [{ x: 0, y: 0 }], upper: Point[] = [{ x: 0, y: 0 }]
  for (let d = 0; d < horizon; d++) {
    for (let p = 0; p < paths.length; p++) {
      if (d % block === 0) starts[p] = Math.floor(random() * n)
      paths[p] += values[(starts[p] + d % block) % n]
    }
    sort.set(paths)
    sort.sort()
    lower.push({ x: d + 1, y: quantile(sort, .05) })
    median.push({ x: d + 1, y: quantile(sort, .5) })
    upper.push({ x: d + 1, y: quantile(sort, .95) })
  }
  return { block, curves: [{ name: 'P05', points: lower, color: 'loss-bright' },
    { name: 'P50', points: median, color: 'active-bright' }, { name: 'P95', points: upper, color: 'profit-bright' }] }
}

export function grouped(rows: Observation[], key: (t: Close) => string | undefined) {
  const groups = new Map<string, { value: number; count: number }>()
  let included = 0
  for (const { trade, value } of rows) {
    const label = key(trade)
    if (!label) continue
    const group = groups.get(label) ?? { count: 0, value: 0 }
    group.value += value
    group.count++
    groups.set(label, group)
    included++
  }
  return { groups, included }
}

export function histogram(rows: Close[]) {
  const data = rows.flatMap(t => t.r == null ? [] : [t.r])
  let min = 0, max = 0
  for (const r of data) { min = Math.min(min, r); max = Math.max(max, r) }
  const step = Math.max(.25, Math.ceil((max - min) * 4 / 20) / 4)
  const start = Math.floor(min / step)
  const bins = Array.from({ length: Math.floor(max / step) - start + 1 }, (_, i) => ({ lo: (start + i) * step, count: 0 }))
  for (const r of data) bins[Math.floor(r / step) - start].count++
  return { step, bins, count: data.length }
}
