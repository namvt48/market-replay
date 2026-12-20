import { cancelAllOrders, createFillEngine, flattenPosition, placeEntryBracket, stepFillEngine } from '../fill-engine/engine'
import type { Bar1m, EngineTrade } from '../fill-engine/types'
import { measure, type Row, type WindowStats } from './metrics'
import type { Assignment, Batch, Phase } from './records'
import type { Costs } from './policy-data'

export interface Grid {
  stop: number
  stride: number
  target: number
  increment: number
  size: number
  minutes: number
  extra: number
  minDays: number
}
export interface GridInput { grid: Grid; rows: Row[]; batches: Batch[]; pins: Assignment[]; phase: Phase }
export interface Levels { sl: number; rr: number; tp: number }
export interface Outcome {
  ts: number; exit: number; reason: EngineTrade['exitReason']; ambiguous: boolean
  cents: number; fees: number; slip: number; risk: number
}
export interface Path { index: number; at: number; entry: number; outcomes: Outcome[] }
export interface Cell extends Levels {
  stats: WindowStats; recordedCostMean: number; slip: number
  neighbors: number; positive: number; floor: number; range: number; stable: boolean
}
export interface GridResult { cells: Cell[]; paths: Path[]; issues: string[]; omitted: number; feeds: string[] }

export function levels(g: Grid): Levels[] {
  if (![g.stop,g.stride,g.size,g.minutes,g.extra,g.minDays].every(Number.isSafeInteger) ||
      g.stop < 1 || g.stride < 1 || g.size < 3 || g.size > 11 || g.stop + (g.size-1)*g.stride > 100000 ||
      g.minutes < 1 || g.minutes > 1440 || g.extra < 0 || g.extra > 1000000 || g.minDays < 2 || g.minDays > 10000 ||
      !Number.isSafeInteger(g.target*4) || !Number.isSafeInteger(g.increment*4) ||
      g.target <= 0 || g.increment <= 0 || g.target + (g.size-1)*g.increment > 100) {
    throw Error('Invalid grid. Use positive tick steps and quarter-R increments, up to 100R and 100,000 ticks.')
  }
  return Array.from({ length: g.size ** 2 }, (_, i) => {
    const sl = g.stop + Math.floor(i/g.size)*g.stride, rr = g.target + (i%g.size)*g.increment
    const tp = Math.round(sl*rr)
    if (!tp || (i%g.size && tp === Math.round(sl*(rr-g.increment)))) {
      throw Error('Targets collapse on the tick grid. Increase the stop or target spacing.')
    }
    return { sl, rr, tp }
  })
}

// A recorded position is a direction signal, not a source of hindsight size,
// average basis, excursions or exit timing. Re-enter at the next native open.
export function replayCell(bars: Bar1m[], start: number, end: number, due: number, side: Row['side'],
  cost: Costs, level: Levels): Outcome | undefined {
  const sign = side === 'long' ? 1 : -1, open = bars[start].openTicks
  const slippage = Math.round(cost.tickValueCents * cost.slippageTicks)
  const anchor = Math.round((open * cost.tickValueCents + sign * slippage) / cost.tickValueCents)
  const stop = anchor - sign * level.sl, target = anchor + sign * level.tp
  if (cost.executionModel || sign*(open-stop) <= 0) throw Error('Dynamic execution or stop inside entry friction.')
  let state = placeEntryBracket(createFillEngine({ ...cost, maxContracts: 1, startingEquityCents: 0 }), {
    type:'market', side: sign > 0 ? 'buy' : 'sell', qty:1, priceTicks:open, stopLossTicks:stop, takeProfitTicks:target,
  })
  for (let i = start; i < end; i++) {
    const bar = bars[i]
    if (bar.ts >= due) state = flattenPosition(cancelAllOrders(state))
    else if (i !== start && bar.lowTicks > Math.min(stop,target) && bar.highTicks < Math.max(stop,target)) continue
    state = stepFillEngine(state,bar)
    const t = state.trades[0]
    if (!t) continue
    const risk = sign * (t.entryCostCents! - stop*cost.tickValueCents)
    const slip = slippage * (t.exitReason === 'takeProfit' ? 1 : 2)
    if (risk <= 0 || ![risk,slip,t.feesCents,t.realizedCents].every(Number.isSafeInteger)) throw Error('Invalid simulated ledger cents.')
    return { ts:t.exitTs, exit:t.exitPriceTicks, reason:t.exitReason, ambiguous:!!t.ambiguous,
      cents:t.realizedCents, fees:t.feesCents, slip, risk }
  }
}

export function pairedPath(bars: Bar1m[], index: number, through: number, step: number, row: Row, cost: Costs,
  grid: Grid, axes: Levels[], source: number): Path | string {
  if (bars[index]?.ts !== row.entryTs || row.entryTs > through) return 'Entry missing'
  const at = row.entryTs + step, due = at + grid.minutes * 60
  let end = index + 1, next = at
  while (next <= Math.min(due,through) && bars[end]?.ts === next) { end++; next += step }
  const missing = next <= through ? 'Path gap' : 'Open at cursor'
  if (end === index + 1) return missing
  const outcomes: Outcome[] = []
  for (const level of axes) {
    const outcome = replayCell(bars,index+1,end,due,row.side,cost,level)
    if (!outcome) return missing
    outcomes.push(outcome)
  }
  return { index:source, at, entry:bars[index+1].openTicks, outcomes }
}

function summarize(paths: Path[], column: number, extra: number, rows: Row[]) {
  let slip = 0, bound = 0, recorded = 0
  const sample = paths.map(path => {
    const o = path.outcomes[column]
    const realizedCents = o.cents - extra*2, feesCents = o.fees + extra*2
    slip += o.slip
    bound += Math.abs(o.cents) + feesCents + o.slip
    if (!Number.isSafeInteger(bound)) throw Error('Sample exceeds safe accounting precision.')
    recorded += o.cents / o.risk
    return { ...rows[path.index], qty:1, exitTs:o.ts, realizedCents, feesCents, ambiguous:o.ambiguous,
      initialRiskCents:o.risk, rMultiple:realizedCents/o.risk }
  }).sort((a,b) => a.exitTs - b.exitTs)
  const stats = measure(sample)
  // Simultaneous closes move equity atomically, never in array order.
  let equity = 0, peak = 0, drawdown = 0
  sample.forEach((r,i) => {
    equity += r.realizedCents
    if (r.exitTs !== sample[i+1]?.exitTs) {
      peak = Math.max(peak,equity)
      drawdown = Math.max(drawdown,peak-equity)
    }
  })
  return { stats:{ ...stats, drawdown }, slip, recordedCostMean:recorded/paths.length }
}

export function neighborhoods(paths: Path[], axes: Levels[], grid: Grid, rows: Row[]): Cell[] {
  if (!paths.length) return []
  const n = grid.size
  const cells = axes.map((level,i) => ({ ...level, ...summarize(paths,i,grid.extra,rows) }))
  return cells.map((cell,i) => {
    const row = Math.floor(i/n), col = i%n
    let neighbors = 0, positive = 0, floor = Infinity, high = -Infinity, supported = true
    for (let y = Math.max(0,row-1); y <= Math.min(n-1,row+1); y++) {
      for (let x = Math.max(0,col-1); x <= Math.min(n-1,col+1); x++) {
        const s = cells[y*n+x].stats
        neighbors++
        floor = Math.min(floor,s.mean!)
        high = Math.max(high,s.mean!)
        if (s.mean! > 0) positive++
        if (s.rDays < grid.minDays || !s.interval || s.interval[0] <= 0 || s.ambiguous) supported = false
      }
    }
    return { ...cell, neighbors, positive, floor, range:high-floor, stable:neighbors === 9 && supported }
  })
}
