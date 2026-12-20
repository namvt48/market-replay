import type { Row } from './metrics'
import { summarize } from './discovery-stats'
import { dayOf, defaultSeed, generator, quantile, shuffle, simulatePaths } from './risk-paths'

export interface Prior {
  center: number
  spread: number
  pairs: number
  threshold: number
  seed: number
  draws: number
}

function posteriorStats(values: Float64Array, threshold: number) {
  let above = 0, zero = 0, sum = 0
  for (const v of values) {
    if (v > threshold) above++
    if (v > 0) zero++
    sum += v
  }
  values.sort()
  const p = above / values.length
  return { mean: sum / values.length, low: quantile(values, 0.025), median: quantile(values, 0.5),
    high: quantile(values, 0.975), p, positive: zero / values.length, se: Math.sqrt(p * (1 - p) / values.length) }
}

// Bayesian bootstrap over (daily R sum, eligible count) pairs. Normalizing
// the exponential weights cancels in this ratio. Each prior pair contributes
// one pseudo-day on either side of the center at observed mean activity.
export function posterior(rows: Row[], prior: Prior) {
  const { center, spread, pairs, threshold, draws, seed } = prior
  if (![center, spread, threshold].every(v => Number.isFinite(v) && Math.abs(v) <= 10000) || spread < 0
    || !Number.isInteger(pairs) || pairs < 0 || pairs > 50 || !Number.isInteger(draws) || draws < 100 || draws > 10000) {
    throw new RangeError('Use finite R values, 0–50 prior pairs and 100–10,000 draws.')
  }
  const { blocks, eligible } = summarize(rows, 0)
  if (blocks.size < 2) throw new RangeError('Add trades with known R on at least two different UTC exit dates.')
  if ((blocks.size + 2 * pairs) * draws > 30000000) throw new RangeError('Reduce draws or narrow the date range.')
  const days = [...blocks.values()], activity = eligible / days.length
  const random = generator(seed), pseudo = generator((seed ^ 0xb51fbd35) >>> 0)
  const empirical = new Float64Array(draws), adjusted = pairs ? new Float64Array(draws) : null
  const anchor = days[0].sum / days[0].n
  for (let i = 0; i < draws; i++) {
    let total = 0, count = 0
    for (const day of days) {
      const weight = -Math.log(random())
      total += weight * (day.sum - anchor * day.n)
      count += weight * day.n
    }
    empirical[i] = anchor + total / count
    if (!adjusted) continue
    for (let k = 0; k < pairs; k++) {
      const a = -Math.log(pseudo()) * activity, b = -Math.log(pseudo()) * activity
      total += (a + b) * (center - anchor) + (a - b) * spread
      count += a + b
    }
    adjusted[i] = anchor + total / count
  }
  return { eligible, days: days.length, empirical: posteriorStats(empirical, threshold),
    adjusted: adjusted && posteriorStats(adjusted, threshold) }
}

// Max absolute cumulative excess R, with the split constrained to whole
// active days. Re-scan every permuted path so the null includes split search.
export function changePoint(rows: Row[]) {
  const { blocks, mean } = summarize(rows, 0)
  if (blocks.size < 10 || mean === null) return null
  const dates = [...blocks.keys()]
  const excess = Float64Array.from(blocks.values(), day => day.sum - mean * day.n)
  const order = Uint32Array.from(excess.keys())
  function scan() {
    let sum = 0, max = 0, split = 0
    for (let i = 0; i < order.length - 5; i++) {
      sum += excess[order[i]]
      if (i >= 4 && Math.abs(sum) > max) { max = Math.abs(sum); split = i + 1 }
    }
    return { max, split }
  }
  const { max, split } = scan()
  if (max < 1e-10) return null
  const random = generator(defaultSeed), draws = 999
  let extreme = 0
  for (let i = 0; i < draws; i++) {
    shuffle(order, random)
    if (scan().max >= max - 1e-10) extreme++
  }
  return { day: dates[split], score: max, p: (extreme + 1) / (draws + 1), candidates: dates.length - 9 }
}

export function monitor(rows: Row[], window: number) {
  if (rows.length <= window) return null
  let split = rows.length - window
  while (split > 0 && dayOf(rows[split - 1]) === dayOf(rows[split])) split--
  if (!split) return null
  const early = rows.slice(0, split), recent = rows.slice(split)
  const days = new Set(recent.map(dayOf)).size
  let net = 0, peak = 0
  for (const trade of recent) {
    net += trade.realizedCents
    peak = Math.max(net, peak)
  }
  const current = peak - net
  if (dayOf(early[0]) === dayOf(early[early.length - 1])) return { early, recent, current, limit: null }
  const cfg = { seed: defaultSeed, paths: 2000, block: 1, capital: 100, floorPct: 0, sizePct: 100, extra: 0 }
  const simulation = simulatePaths(early, cfg, 'Day bootstrap', days)
  return { early, recent, current, limit: simulation.base.dd95 }
}
