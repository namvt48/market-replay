import type { Row } from './metrics'

export const defaultSeed = 20250816
export const dayOf = (row: Row): number => Math.floor(row.exitTs / 86400)

// Mulberry32, using midpoints so inverse exponential draws never see 0 or 1.
export function generator(seed: number): () => number {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Use an unsigned 32-bit seed.')
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let x = Math.imul(state ^ state >>> 15, state | 1)
    x ^= x + Math.imul(x ^ x >>> 7, x | 61)
    return ((x ^ x >>> 14) >>> 0) / 4294967296 + 0.5 / 4294967296
  }
}

export function shuffle(order: Uint32Array, random: () => number): void {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const temp = order[i]
    order[i] = order[j]
    order[j] = temp
  }
}

export function quantile(sorted: Float64Array, p: number): number {
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]
}

export function dayStarts(rows: Row[]): number[] {
  const starts: number[] = []
  for (let i = 0; i < rows.length; i++) {
    if (!i || dayOf(rows[i]) !== dayOf(rows[i - 1])) starts.push(i)
  }
  return starts
}

export type Method = 'Trade shuffle' | 'Day bootstrap' | 'Block bootstrap'
export interface Scenario {
  seed: number
  paths: number
  capital: number
  floorPct: number
  sizePct: number
  extra: number
  block: number
}

// Cash states are integral cents. The same sampled sequence is replayed
// with and without additional friction, not independently randomized.
function cashflows(rows: Row[], cfg: Scenario, days: number) {
  const stressed = new Float64Array(rows.length)
  const reference = new Float64Array(rows.length)
  let bound = 0, dayBound = 0, maxDay = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (i && dayOf(row) !== dayOf(rows[i - 1])) dayBound = 0
    const scaled = row.realizedCents * cfg.sizePct
    const after = (row.realizedCents - 2 * row.qty * cfg.extra) * cfg.sizePct
    if (!Number.isSafeInteger(scaled) || !Number.isSafeInteger(after) || !Number.isSafeInteger(row.qty) || row.qty < 1) {
      throw new RangeError('Invalid quantity or unsafe exposure. Check trade data and sizing.')
    }
    reference[i] = Math.round(scaled / 100)
    stressed[i] = Math.round(after / 100)
    const magnitude = Math.max(Math.abs(stressed[i]), Math.abs(reference[i]))
    dayBound += magnitude
    bound += magnitude
    maxDay = Math.max(maxDay, dayBound)
  }
  if (!Number.isSafeInteger(cfg.capital + Math.max(bound, maxDay * days))) throw new RangeError('Path exceeds safe cents precision.')
  return { reference, stressed }
}

function pathState() {
  return { net: 0, peak: 0, min: 0, dd: 0, loss: 0, streak: 0, under: 0, duration: 0 }
}

function update(path: ReturnType<typeof pathState>, pnl: number): void {
  path.net += pnl
  path.peak = Math.max(path.peak, path.net)
  path.min = Math.min(path.min, path.net)
  path.dd = Math.max(path.dd, path.peak - path.net)
  path.loss = pnl < 0 ? path.loss + 1 : 0
  path.streak = Math.max(path.streak, path.loss)
  path.under = path.net < path.peak ? path.under + 1 : 0
  path.duration = Math.max(path.duration, path.under)
}

function distribution(paths: number) {
  return { net: new Float64Array(paths), dd: new Float64Array(paths), streak: new Float64Array(paths),
    duration: new Float64Array(paths), breaches: 0, losses: 0, worst: -1, worstIndex: 0 }
}

function record(d: ReturnType<typeof distribution>, path: ReturnType<typeof pathState>, i: number, floor: number): void {
  d.net[i] = path.net
  d.dd[i] = path.dd
  d.streak[i] = path.streak
  d.duration[i] = path.duration
  if (path.min <= floor) d.breaches++
  if (path.net < 0) d.losses++
  if (path.dd > d.worst) { d.worst = path.dd; d.worstIndex = i }
}

function summary(d: ReturnType<typeof distribution>) {
  const net = d.net.sort(), dd = d.dd.sort(), n = net.length
  const tailCount = Math.ceil(n * 0.05)
  let tail = 0
  for (let i = 0; i < tailCount; i++) tail += net[i] / tailCount
  return { low: quantile(net, 0.05), median: quantile(net, 0.5), high: quantile(net, 0.95),
    tail, dd50: quantile(dd, 0.5), dd95: quantile(dd, 0.95), dd99: quantile(dd, 0.99),
    streak95: quantile(d.streak.sort(), 0.95), duration95: quantile(d.duration.sort(), 0.95),
    ruin: d.breaches / n, loss: d.losses / n, worst: d.worst, worstIndex: d.worstIndex }
}

function validate(cfg: Scenario) {
  const { paths, capital, sizePct, floorPct, extra, block } = cfg
  if (![paths, capital, sizePct, floorPct, extra, block].every(Number.isSafeInteger)
    || paths < 100 || paths > 10000 || capital < 100 || capital > 100000000000 || sizePct < 1 || sizePct > 500
    || floorPct < 0 || floorPct > 99 || extra < 0 || extra > 1000000 || block < 1 || block > 100) {
    throw new RangeError('Check integer path count, starting equity, floor, exposure, costs and block length.')
  }
}

export function simulatePaths(rows: Row[], cfg: Scenario, method: Method, horizon?: number) {
  validate(cfg)
  const starts = dayStarts(rows), days = horizon ?? starts.length
  const permute = method === 'Trade shuffle', block = method === 'Block bootstrap' ? cfg.block : 1
  if (!Number.isInteger(days) || days < 1 || !rows.length || (permute && days !== starts.length)
      || (!permute && block >= starts.length)) throw new RangeError('Use more source days than the block length.')
  if (cfg.paths * (permute ? rows.length : days) > 30000000) throw new RangeError('Reduce paths or narrow the date range.')
  const random = generator(cfg.seed), floor = Math.floor(cfg.capital * cfg.floorPct / 100) - cfg.capital
  const { reference, stressed } = cashflows(rows, cfg, days)
  const base = distribution(cfg.paths), stress = cfg.extra ? distribution(cfg.paths) : null
  const order = new Uint32Array(permute ? rows.length : days), worstOrder = new Uint32Array(order.length)
  starts.push(rows.length)
  let visits = 0
  for (let i = 0; i < cfg.paths; i++) {
    if (permute) {
      for (let j = 0; j < order.length; j++) order[j] = j
      shuffle(order, random)
    } else {
      for (let j = 0; j < days; j++) order[j] = j % block === 0 ? Math.floor(random() * (starts.length - 1))
        : (order[j - 1] + 1) % (starts.length - 1)
    }
    const a = pathState(), b = pathState()
    for (const index of order) {
      const from = permute ? index : starts[index], until = permute ? index + 1 : starts[index + 1]
      visits += until - from
      if (visits > 30000000) throw new RangeError('Over 30 million simulated closes. Reduce path count or narrow the date range.')
      for (let j = from; j < until; j++) {
        update(a, reference[j])
        if (stress) update(b, stressed[j])
      }
    }
    record(base, a, i, floor)
    if (stress) record(stress, b, i, floor)
    if ((stress ?? base).worstIndex === i) worstOrder.set(order)
  }
  return { method, days, visits, base: summary(base), stress: stress && summary(stress), worstOrder }
}

export type Simulation = ReturnType<typeof simulatePaths>

export function tracePath(rows: Row[], cfg: Scenario, simulation: Simulation) {
  const starts = dayStarts(rows), permute = simulation.method === 'Trade shuffle'
  const { stressed } = cashflows(rows, cfg, simulation.days)
  starts.push(rows.length)
  const state = pathState(), trace: { row: Row; pnl: number; equity: number; dd: number }[] = []
  for (const index of simulation.worstOrder) {
    const from = permute ? index : starts[index], until = permute ? index + 1 : starts[index + 1]
    for (let j = from; j < until; j++) {
      update(state, stressed[j])
      trace.push({ row: rows[j], pnl: stressed[j], equity: cfg.capital + state.net, dd: state.peak - state.net })
    }
  }
  return trace
}
