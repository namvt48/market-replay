import type { ChartBarTicks, IndicatorDescriptor, IndicatorPlotPoint, IndicatorRunResult } from '../api/types'
import type { TVContext } from './truevision/contract'
import { studies } from './truevision/technical'
import { local } from './truevision/technical/local.js'
import { vendor } from './truevision/technical/vendor.js'
import { options, parameters } from './truevision/technical/settings'
import { priceBars, result, type Row } from './truevision/technical/series'

// Only forward-causal studies of the supplied OHLCV. Feeds, drawings that can repaint
// earlier candles, and session-dependent legends must use runCaptured instead.
const rolling = ['WMA', 'HMA', 'VWMA', 'DONCHIAN', 'DC_AROON', 'DC_MOM', 'DC_STDEV', 'DC_LINREG', 'WR', 'MA', 'BOLL', 'RSI']
const recursive = ['EMA', 'TV_EMA5', 'SCR_EMA_ribbon', 'ATR', 'DC_CHAIKIN']
const calculators = new Map(studies.map(study => [study.id, study.run]))
const defaults = new Map([...local, ...vendor].map(kernel => [kernel.id, kernel.params]))

type Bars = ChartBarTicks[]
type Plots = IndicatorPlotPoint[]
interface Entry { bars: Bars; value: IndicatorRunResult }
interface Match { old: number; start: number; end: number }
interface Calculation { value: IndicatorRunResult; reused: number }

// The worker owns the structured-cloned inputs. Retain neither supplemental
// histories nor unbounded series when workspaces switch instruments or inputs.
const cache = new Map<string, Entry>()
const MAX_ITEMS = 120_000
let retained = 0

function remember(key: string, bars: Bars, value: IndicatorRunResult): void {
  const previous = cache.get(key)
  if (previous) {
    retained -= previous.bars.length + previous.value.plots.length
    cache.delete(key)
  }
  const size = bars.length + value.plots.length
  if (!size || size > MAX_ITEMS) return
  while (cache.size >= 16 || retained + size > MAX_ITEMS) {
    const oldest = cache.keys().next().value!
    const entry = cache.get(oldest)!
    retained -= entry.bars.length + entry.value.plots.length
    cache.delete(oldest)
  }
  cache.set(key, { bars, value })
  retained += size
}

function lowerBound(rows: { time: number }[], time: number): number {
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rows[mid].time < time) lo = mid + 1
    else hi = mid
  }
  return lo
}

// Time alone cannot identify a completed candle. A fine cursor may replace
// OHLCV in the last bucket or correct an earlier candle on a seek.
function overlap(previous: Bars, bars: Bars): Match {
  const old = lowerBound(previous, bars[0].time)
  const start = lowerBound(bars, previous[0].time)
  let end = start
  while (end < bars.length) {
    const a = previous[old + end - start], b = bars[end]
    if (!a || a.time !== b.time || a.openTicks !== b.openTicks || a.highTicks !== b.highTicks ||
      a.lowTicks !== b.lowTicks || a.closeTicks !== b.closeTicks || a.volume !== b.volume) break
    end++
  }
  return { old, start, end }
}

// Rolling sums from the native kernels are translation invariant only on an
// exact grid. Reordering operations on decimal ticks can change the last bit.
function safeWindow(id: string, ctx: TVContext, periods: number[]): boolean {
  const n = Math.max(1, ...periods)
  if (id === 'RSI') {
    // Vendor gains start undefined. If the shortest line can skip a point
    // before its first gain, let the original renderer decide line breaks.
    const gain = ctx.bars.findIndex((bar, i) => i > 0 && bar.closeTicks > ctx.bars[i - 1].closeTicks)
    if (gain < 0 || gain >= Math.min(...periods)) return false
  }
  const exact = ['MA', 'BOLL', 'RSI', 'DC_LINREG'].includes(id)
  const limit = Number.MAX_SAFE_INTEGER / Math.max(2, n) / (id === 'DC_LINREG' ? n : 2)
  if (!(ctx.tickSize > 0) || !Number.isFinite(ctx.tickSize)) return false
  for (let i = 0; i < ctx.bars.length; i++) {
    const bar = ctx.bars[i]
    if (i && bar.time <= ctx.bars[i - 1].time) return false
    if (id === 'VWMA' && !(bar.volume > 0)) return false
    if (exact) {
      const price = bar.closeTicks * ctx.tickSize * 1024
      if (!Number.isSafeInteger(price) || Math.abs(price) >= limit) return false
    }
  }
  return true
}

function warmup(id: string, periods: number[]): number {
  const n = Math.max(1, ...periods)
  if (id === 'HMA') return n + Math.round(Math.sqrt(n)) - 2
  if (id === 'DC_AROON' || id === 'DC_MOM' || id === 'RSI') return n
  if (id === 'BOLL') return periods[0] - 1
  return n - 1
}

function rollingRange(id: string, ctx: TVContext, prior: Entry, match: Match, n: number): Calculation | undefined {
  const { bars } = ctx, { start, old, end } = match
  const from = start || old ? start + n : 0
  // Always calculate the last row to refresh the native legend on rewind.
  const tail = Math.min(end, bars.length - 1)
  let seed = Math.max(0, tail - n)
  if (id === 'RSI') {
    // The vendor's gain accumulator stays undefined until the first uptick.
    // A local restart must also have seen one, even on a long losing streak.
    while (seed && bars[seed + 1].closeTicks <= bars[seed].closeTicks) seed--
  }
  if (from >= tail || !seed) return
  const run = calculators.get(id)!
  const next = run({ ...ctx, bars: bars.slice(seed) })
  const previous = prior.value.plots
  const stop = lowerBound(previous, prior.bars[old + tail - start]?.time ?? Infinity)
  const plots = from ? run({ ...ctx, bars: bars.slice(0, from) }).plots : previous.slice(old ? lowerBound(previous, bars[0].time) : 0, stop)
  if (from) for (let i = lowerBound(previous, bars[from].time); i < stop; i++) plots.push(previous[i])
  for (let i = lowerBound(next.plots, bars[tail].time); i < next.plots.length; i++) plots.push(next.plots[i])
  return { value: { ...next, plots }, reused: tail - from }
}

interface Recurrence {
  ready: number
  step: (i: number, previous: Row) => Row
}

function recurrence(id: string, ctx: TVContext, periods: number[]): Recurrence | undefined {
  const { bars, tickSize: tick } = ctx
  if (id === 'ATR' || id === 'DC_CHAIKIN') {
    const n = periods[0]
    return { ready: id === 'ATR' ? n : 1, step(i, previous): Row {
      const b = bars[i], h = b.highTicks * tick, l = b.lowTicks * tick, c = b.closeTicks * tick
      if (id === 'DC_CHAIKIN') return { v: previous.v! + (h !== l ? ((c - l) - (h - c)) / (h - l) * b.volume : 0) }
      const last = bars[i - 1].closeTicks * tick
      const tr = Math.max(h - l, Math.abs(h - last), Math.abs(l - last))
      return { atr: (previous.atr! * (n - 1) + tr) / n }
    } }
  }
  const o = options(id, ctx)
  const lines = id === 'SCR_EMA_ribbon' ? [{ key: 'fast', n: 9 }, { key: 'slow', n: 21 }]
    : id === 'TV_EMA5' ? [1, 2, 3, 4, 5].filter(i => o['on' + i]).map(i => ({ key: 'ema' + i, n: Number(o['len' + i]) }))
    : periods.map((n, i) => ({ key: 'ema' + (i + 1), n }))
  if (!lines.length || lines.some(({ n }) => !Number.isSafeInteger(n) || n < 1)) return
  return { ready: id === 'SCR_EMA_ribbon' ? 1 : Math.max(...lines.map(line => line.n)), step(i, previous) {
    const c = bars[i].closeTicks * tick, row: Row = {}
    for (const { key, n } of lines) {
      const a = 2 / (n + 1)
      // Keep both native operation orders: similar EMA formulas are not bit-equivalent.
      row[key] = id === 'EMA' ? (2 * c + (n - 1) * previous[key]!) / (n + 1) : c * a + previous[key]! * (1 - a)
    }
    return row
  } }
}

function lastRow(plots: Plots, end: number): Row {
  const row: Row = {}
  for (let i = end - 1; i >= 0 && plots[i].time === plots[end - 1].time; i--) row[plots[i].key] = plots[i].value
  return row
}

// A sliding 1,500-bar window changes the seed of recursive averages. Start
// from the new head and reuse only after every state matches *exactly*.
function converge(ctx: TVContext, prior: Entry, match: Match, model: Recurrence, head: Plots, tail: number): Row[] | undefined {
  const rows: Row[] = [], previous = prior.value.plots
  let row = lastRow(head, head.length)
  const width = Object.keys(row).length
  let p = lowerBound(previous, ctx.bars[model.ready].time)
  for (let i = model.ready; i < tail - 1; i++) {
    row = model.step(i, row)
    rows.push(row)
    let equal = i >= match.start + model.ready
    let count = 0
    while (p < previous.length && previous[p].time === ctx.bars[i].time) {
      if (!Object.is(previous[p].value, row[previous[p].key])) equal = false
      p++
      count++
    }
    if (equal && count === width) return rows
  }
}

function recursiveRange(study: IndicatorDescriptor, ctx: TVContext, prior: Entry, match: Match, periods: number[]): Calculation | undefined {
  const { bars } = ctx, { id } = study, model = recurrence(id, ctx, periods)
  const tail = Math.min(match.end, bars.length - 1)
  if (!model || tail < model.ready || tail - match.start + match.old < model.ready) return
  const o = options(id, ctx), main = study.meta.onMainPanel
  const native = defaults.get(id) ?? []
  const dynamic = id === 'EMA' && (periods.length !== native.length || periods.some((n, i) => n !== native[i]))
  const pack = (start: number, rows: Row[]) => result(id, priceBars({ ...ctx, bars: bars.slice(start, start + rows.length) }),
    rows, o, main, ctx.inputs, dynamic ? periods : undefined)
  const previous = prior.value.plots
  let from = 0
  let plots: Plots = []
  if (match.start || match.old) {
    // A displaced cumulative total has no decaying term to converge.
    if (id === 'DC_CHAIKIN') return
    plots = calculators.get(id)!({ ...ctx, bars: bars.slice(0, model.ready) }).plots
    const prefix = converge(ctx, prior, match, model, plots, tail)
    if (!prefix) return
    from = model.ready + prefix.length
    for (const point of pack(model.ready, prefix).plots) plots.push(point)
  }
  const stop = lowerBound(previous, prior.bars[match.old + tail - match.start]?.time ?? Infinity)
  if (!from) plots = previous.slice(0, stop)
  else for (let i = lowerBound(previous, bars[from].time); i < stop; i++) plots.push(previous[i])
  let row = lastRow(previous, stop)
  const rows: Row[] = []
  for (let i = tail; i < bars.length; i++) {
    row = model.step(i, row)
    rows.push(row)
  }
  const next = pack(tail, rows)
  for (const point of next.plots) plots.push(point)
  return { value: { ...next, plots }, reused: tail - from }
}

export function incrementalStudy(study: IndicatorDescriptor, ctx: TVContext): Calculation | undefined {
  const { id } = study, { bars } = ctx
  const bounded = rolling.includes(id)
  if ((!bounded && !recursive.includes(id)) || !bars.length || ctx.supplemental?.feedNote) return
  const standard = defaults.get(id) ?? []
  const periods = parameters(id, standard, ctx, study.inputs)
  if (!safeWindow(id, ctx, periods)) return
  const key = JSON.stringify([id, ctx.symbol, ctx.timeframe, ctx.tickSize, ctx.supplemental?.session, ctx.inputs])
  const prior = cache.get(key)
  let calc: Calculation | undefined
  if (prior) {
    const match = overlap(prior.bars, bars)
    if (!match.old && !match.start && match.end === bars.length && bars.length === prior.bars.length) {
      calc = { value: prior.value, reused: bars.length }
    } else if (match.end > match.start) {
      calc = bounded ? rollingRange(id, ctx, prior, match, warmup(id, periods))
        : recursiveRange(study, ctx, prior, match, periods)
    }
  }
  calc ??= { value: calculators.get(id)!(ctx), reused: 0 }
  remember(key, bars, calc.value)
  return calc
}
