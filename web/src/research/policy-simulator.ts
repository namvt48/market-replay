import { amendOrder, createFillEngine, flattenPosition, placeOrder, stepFillEngine } from '../fill-engine/engine'
import type { FillEngineState } from '../fill-engine/types'
import { addSessionCalendarDays, sessionDateValue, sessionTimeTimestamp } from '../replay/session-date'
import type { Row } from './metrics'
import type { Phase } from './records'
import { savedFill, tapeKey, type Sources, type Tape } from './policy-data'
import { after } from './policy-shadow'
import { net } from './policy-bridge'

export interface Settings { rr: number; be: number; minutes: number; daily: number; losses: number; atr: number; swing: number }
export const defaults: Settings = { rr: 2, be: 1, minutes: 30, daily: 3, losses: 2, atr: 2, swing: 5 }
export const policies = ['Fixed RR', 'Fixed 3R', 'Partial 1 / 2 / 3R', 'Breakeven', 'ATR trail', 'Swing trail',
  'Time exit', 'Session close', 'Before news', 'Loss streak', 'Daily limit'] as const
export type Policy = typeof policies[number]
export interface PositionCase { fills: Row[]; actual: Row; tape?: Tape; issue?: string }
export interface Result { position: PositionCase; status: string; trade?: Row; blocked?: boolean; legs?: string }

function aggregate(fills: Row[], tape?: Tape): PositionCase {
  const first = fills[0]
  const qty = fills.reduce((n, r) => n + r.qty, 0)
  const realizedCents = net(fills)
  const feesCents = fills.reduce((n, r) => n + r.feesCents, 0)
  const value = first.fillTickValueCents ?? tape?.cost.tickValueCents ?? 0
  const basis = fills.reduce((n, r) => n + (r.entryCostCents ?? r.entryPriceTicks * r.qty * value), 0)
  const stop = first.initialStopTicks
  const risk = stop == null ? 0 : (first.side === 'long' ? 1 : -1) * (basis - stop * qty * value)
  const actual = { ...first, qty, realizedCents, feesCents, entryCostCents: basis,
    initialRiskCents: risk, rMultiple: risk > 0 ? realizedCents / risk : null,
    exitTs: fills[fills.length - 1].exitTs, ambiguous: fills.some(r => r.ambiguous) }
  let issue: string | undefined
  if (!tape) issue = 'Missing tape'
  else if (savedFill(tape.batch, first.symbol)?.position?.entryTs === first.entryTs) issue = 'Still open'
  else if (fills.some(r => r.qty < 1 || r.initialStopTicks !== stop || r.entryPriceTicks !== first.entryPriceTicks ||
    r.fillTickValueCents != null && r.fillTickValueCents !== tape.cost.tickValueCents ||
    r.feesCents !== r.qty * 2 * tape.cost.commissionPerSideCents ||
    r.stopSlippageCents != null && r.stopSlippageCents !== Math.round(tape.cost.slippageTicks * r.qty * value))) issue = 'Mixed basis or costs'
  else if (!(risk > 0) || ![qty, basis, risk, feesCents, realizedCents].every(Number.isSafeInteger)) issue = 'Missing risk or invalid basis'
  return { actual, fills, tape, issue }
}

export function positions(rows: Row[], sources: Sources, phase: Phase): PositionCase[] {
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    if (r.phase !== phase || r.rewoundAt) continue
    const tape = sources.tapes.get(tapeKey(r.sessionId, r.symbol))
    if (tape && (r.entryTs < tape.batch.session.startTs || r.exitTs > tape.batch.session.cursorTs)) continue
    const key = JSON.stringify([r.sessionId, r.symbol, r.side, r.entryTs])
    const group = groups.get(key)
    if (group) group.push(r)
    else groups.set(key, [r])
  }
  return [...groups.values()].map(fills => aggregate(fills, sources.tapes.get(tapeKey(fills[0].sessionId, fills[0].symbol))))
    .sort((a, b) => a.actual.entryTs - b.actual.entryTs)
}

function seed(tape: Tape, r: Row, policy: Policy, cfg: Settings): FillEngineState {
  const { qty, entryTs, entryPriceTicks, entryCostCents, initialStopTicks: stop } = r
  const sign = r.side === 'long' ? 1 : -1
  const side = sign > 0 ? 'sell' : 'buy'
  const tick = tape.cost.tickValueCents * qty
  const price = (rr: number): number => Math.round((entryCostCents! + sign * r.initialRiskCents! * rr) / tick)
  const state = createFillEngine({ ...tape.cost, maxContracts: qty, startingEquityCents: 0 })
  let next = placeOrder({ ...state, lastTs: entryTs, position: {
    entryTs, qty: sign * qty, avgPriceTicks: entryPriceTicks, costBasisCents: entryCostCents,
    entryFeesCents: qty * tape.cost.commissionPerSideCents, maeTicks: 0, mfeTicks: 0,
    initialRiskTicks: r.initialRiskCents! / tick, initialStopTicks: stop, initialTakeProfitTicks: null, protectionAdjustments: [],
  } }, { type: 'stop', role: 'stopLoss', side, qty, priceTicks: stop! })
  const partial = policy === 'Partial 1 / 2 / 3R'
  const levels = partial ? (qty === 2 ? [1, 3] : [1, 2, 3])
    : policy === 'Fixed 3R' ? [3] : policy === 'Fixed RR' || policy === 'Breakeven' ? [cfg.rr] : []
  let left = qty
  for (let i = 0; i < levels.length; i++) {
    const count = Math.ceil(left / (levels.length - i))
    const target = price(levels[i])
    if ((target * tick - entryCostCents!) * sign <= 0) throw new Error('Target smaller than price grid')
    next = placeOrder(next, { type: 'limit', role: 'takeProfit', side, qty: count, priceTicks: target })
    left -= count
  }
  return next
}

// This runs only AFTER the bar was matched. The adjusted stop first
// participates at the next open, including adverse jumps through the level.
function trail(state: FillEngineState, tape: Tape, i: number, policy: Policy, cfg: Settings): FillEngineState {
  const p = state.position!
  const sign = Math.sign(p.qty)
  const stop = state.orders.find(order => order.role === 'stopLoss')!
  const { bars, step } = tape
  const bar = bars[i]
  let price: number
  if (policy === 'Breakeven') {
    const tick = tape.cost.tickValueCents * Math.abs(p.qty)
    const best = sign > 0 ? bar.highTicks : bar.lowTicks
    if (sign * (best * tick - p.costBasisCents!) < cfg.be * Math.round(p.initialRiskTicks! * tick)) return state
    price = sign * Math.ceil(sign * p.costBasisCents! / tick)
  } else if (policy === 'ATR trail') {
    if (i < 14 || bar.ts - bars[i - 14].ts !== step * 14) return state
    let total = 0
    for (let n = i - 13; n <= i; n++) {
      const prev = bars[n - 1].closeTicks
      total += Math.max(prev, bars[n].highTicks) - Math.min(prev, bars[n].lowTicks)
    }
    price = bar.closeTicks - sign * Math.max(1, Math.ceil(total * cfg.atr / 14))
  } else if (policy === 'Swing trail') {
    const start = i - cfg.swing + 1
    if (start < 0 || bar.ts - bars[start].ts !== step * (cfg.swing - 1)) return state
    let edge = sign > 0 ? bar.lowTicks : bar.highTicks
    for (let n = start; n < i; n++) edge = sign > 0 ? Math.min(edge, bars[n].lowTicks) : Math.max(edge, bars[n].highTicks)
    price = edge - sign
  } else return state
  return sign * (price - stop.priceTicks!) > 0 ? amendOrder(state, stop.id, price) : state
}

function deadline(r: Row, tape: Tape, policy: Policy, cfg: Settings): number {
  if (policy === 'Time exit') return r.entryTs + cfg.minutes * 60
  if (policy === 'Session close') {
    const date = sessionDateValue(r.entryTs, tape.zone)
    const close = sessionTimeTimestamp(date, 16, 0, tape.zone)!
    const day = close > r.entryTs && new Date(date).getUTCDay() % 6 !== 0 ? date : addSessionCalendarDays(date, 1)!
    return sessionTimeTimestamp(day, 16, 0, tape.zone)! - tape.step
  }
  if (policy === 'Before news') {
    if (tape.newsError) throw new Error(tape.newsError)
    const event = tape.news.find(t => t > r.entryTs)
    if (event) {
      if (event <= r.entryTs + tape.step) throw new Error('No pre-news exit bar')
      return Math.floor((event - 300) / tape.step) * tape.step
    }
  }
  return Infinity
}

function run(position: PositionCase, policy: Policy, cfg: Settings): Result {
  const { actual: r, tape, issue } = position
  if (issue || !tape) return { position, status: issue ?? 'Missing tape' }
  if (policy === 'Partial 1 / 2 / 3R' && r.qty < 2) return { position, status: 'Needs ≥2 contracts' }
  const index = after(tape, r.entryTs)
  if (tape.bars[index - 1]?.ts !== r.entryTs) return { position, status: 'Entry missing' }
  const due = deadline(r, tape, policy, cfg)
  if (policy === 'Session close' && due <= r.entryTs) return { position, status: 'No pre-close exit bar' }
  let state = seed(tape, r, policy, cfg)
  for (let i = index; i < tape.bars.length; i++) {
    const bar = tape.bars[i]
    if (bar.ts > tape.batch.session.cursorTs) break
    if (bar.ts !== state.lastTs + tape.step) return { position, status: 'Path gap' }
    if (bar.ts >= due) state = flattenPosition(state)
    state = stepFillEngine(state, bar)
    if (!state.position) {
      const realizedCents = state.realizedCents
      const last = state.trades.at(-1)!
      const trade = { ...r, exitTs: bar.ts, exitReason: last.exitReason, exitPriceTicks: last.exitPriceTicks,
        realizedCents, rMultiple: realizedCents / r.initialRiskCents!, ambiguous: state.trades.some(t => t.ambiguous) }
      const legs = state.trades.map(t => t.qty + ' × ' + t.exitPriceTicks + 't').join(' · ')
      return { position, trade, status: bar.ts >= due ? policy : last.exitReason, legs }
    }
    state = trail(state, tape, i, policy, cfg)
  }
  return { position, status: state.lastTs + tape.step <= tape.batch.session.cursorTs ? 'Path gap' : 'Open at cursor' }
}

// Gates replay the actual ledger. Only admitted positions whose final
// close strictly precedes this entry may contribute to a loss streak.
function gate(items: PositionCase[], policy: Policy, cfg: Settings): Result[] {
  const state = new Map<string, { count: number; streak: number; paused: boolean }>()
  const admitted = new Set<PositionCase>()
  const completed = items.toSorted((a, b) => a.actual.exitTs - b.actual.exitTs)
  let i = 0
  const lookup = (session: string, ts: number) => {
    const key = session + ':' + Math.floor(ts / 86400)
    let day = state.get(key)
    if (!day) { day = { count: 0, streak: 0, paused: false }; state.set(key, day) }
    return day
  }
  return items.map(position => {
    const r = position.actual
    while (i < completed.length && completed[i].actual.exitTs < r.entryTs) {
      const closed = completed[i++]
      if (!admitted.has(closed)) continue
      const day = lookup(closed.actual.sessionId, closed.actual.exitTs)
      day.streak = closed.actual.realizedCents < 0 ? day.streak + 1 : 0
      if (day.streak >= cfg.losses) day.paused = true
    }
    if (!position.tape || position.issue === 'Still open') return { position, status: position.issue ?? 'Missing tape' }
    const day = lookup(r.sessionId, r.entryTs)
    if (policy === 'Daily limit' ? day.count >= cfg.daily : day.paused) return { position, status: 'Blocked', blocked: true }
    day.count++
    admitted.add(position)
    return { position, status: 'Admitted', trade: r }
  })
}

export function simulate(items: PositionCase[], policy: Policy, cfg: Settings): Result[] {
  if (policy === 'Loss streak' || policy === 'Daily limit') return gate(items, policy, cfg)
  return items.map(position => {
    try { return run(position, policy, cfg) }
    catch (error) { return { position, status: String(error) } }
  })
}
