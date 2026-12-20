import { createFillEngine, flattenPosition, placeEntryBracket, stepFillEngine } from '../fill-engine/engine'
import type { EngineTrade, OrderType } from '../fill-engine/types'
import type { Row } from './metrics'
import type { Opportunity, Phase } from './records'
import { savedFill, tapeKey, type Costs, type Sources, type Tape } from './policy-data'

export const rules = ['Decision log', '20m breakout', '20m failed break'] as const
export type Rule = typeof rules[number]
interface Signal {
  id: string
  sessionId: string
  symbol: string
  side: Row['side']
  cursorTs: number
  closeTicks: number
  setup: string
  disposition: string
  policy?: NonNullable<Opportunity['policy']>
  cost: Costs
  captured?: string
}
export interface Outcome {
  status: string
  trade?: Row
  slip?: number
  type?: OrderType
}
export interface Decision extends Outcome { signal: Signal; actual: Row[]; group: string }
export function after(tape: Tape, time: number): number {
  let lo = 0, hi = tape.bars.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (tape.bars[mid].ts <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

function finish(t: EngineTrade, s: Signal, tape: Tape, phase: Phase, type: OrderType): Outcome {
  const { session } = tape.batch
  const slip = Math.round(s.cost.slippageTicks * s.cost.tickValueCents * t.qty) *
    (Number(type !== 'limit') + Number(t.exitReason !== 'takeProfit'))
  if (![t.realizedCents, t.feesCents, slip].every(Number.isSafeInteger)) throw new Error('Unsafe ledger amount')
  return { status: t.exitReason === 'manual' ? 'Expired · flat' : t.exitReason, slip, type,
    trade: { ...t, phase, title: session.name || session.symbol, kind: session.kind, createdAt: t.exitTs,
      sessionId: session.id, id: s.id } }
}

export function shadow(s: Signal, tape: Tape | undefined, phase: Phase): Outcome {
  const p = s.policy
  if (!p) return { status: 'No policy' }
  if (!tape) return { status: 'No tape' }
  if (s.cost.executionModel || tape.cost.executionModel) return { status: 'Dynamic execution cannot be replayed from a static policy.' }
  const { step, bars, batch: { session } } = tape
  if (s.cursorTs < session.startTs || s.cursorTs > session.cursorTs || s.cost.symbol !== s.symbol ||
    ![p.entryTicks, p.targetTicks, p.stopTicks, p.qty, p.expiresTs].every(Number.isSafeInteger) ||
    p.qty < 1 || p.expiresTs <= s.cursorTs) return { status: 'Invalid policy' }
  const buy = s.side === 'long'
  const type = p.entryTicks === s.closeTicks ? 'market' : (p.entryTicks > s.closeTicks) === buy ? 'stop' : 'limit'
  let state = placeEntryBracket(createFillEngine({ ...s.cost, maxContracts: p.qty, startingEquityCents: 0 }), {
    type, side: buy ? 'buy' : 'sell', qty: p.qty, priceTicks: p.entryTicks, stopLossTicks: p.stopTicks, takeProfitTicks: p.targetTicks,
  })
  let next = Math.floor(s.cursorTs / step) * step + step
  for (let i = after(tape, s.cursorTs); i < bars.length; i++, next += step) {
    const bar = bars[i]
    if (bar.ts > session.cursorTs) break
    if (next >= p.expiresTs && !state.position) return { status: 'Unfilled', type }
    if (next !== bar.ts) return { status: 'Path gap', type }
    if (bar.ts >= p.expiresTs) state = flattenPosition(state)
    state = stepFillEngine(state, bar)
    if (state.trades.length) return finish(state.trades[0], s, tape, phase, type)
  }
  if (next <= session.cursorTs && (next < p.expiresTs || state.position)) return { status: 'Path gap', type }
  if (p.expiresTs <= session.cursorTs && !state.position) return { status: 'Unfilled', type }
  return { status: state.position ? 'Open at cursor' : 'Pending', type }
}

// Use only complete, contiguous minutes. The decision timestamp is the
// last processed base bar, so the earliest entry is the next minute's open.
export function scan(tape: Tape, rule: Exclude<Rule, 'Decision log'>): Signal[] {
  const { bars, step, symbol, cost, batch: { session } } = tape
  const window: { high: number; low: number }[] = []
  const signals: Signal[] = []
  let high = -Infinity, low = Infinity, count = 0, previous = 0
  for (const bar of bars) {
    if (bar.ts > session.cursorTs) break
    if (bar.ts !== previous + step) { window.length = count = 0; high = -Infinity; low = Infinity }
    previous = bar.ts
    high = Math.max(high, bar.highTicks); low = Math.min(low, bar.lowTicks); count++
    if ((bar.ts + step) % 60) continue
    if (count * step === 60) {
      if (window.length === 20) {
        const signal = detect(window, high, low, bar.closeTicks, rule)
        if (signal) signals.push({ ...signal, setup: rule, sessionId: session.id, symbol, cost, cursorTs: bar.ts,
          id: JSON.stringify([session.id, symbol, rule, bar.ts]), closeTicks: bar.closeTicks, disposition: 'Detected',
          policy: { ...signal.policy, expiresTs: bar.ts + step + 1800 } })
        window.shift()
      }
      window.push({ high, low })
    }
    high = -Infinity; low = Infinity; count = 0
  }
  return signals
}

function detect(window: { high: number; low: number }[], high: number, low: number, close: number, rule: Rule) {
  let top = -Infinity, bottom = Infinity
  for (const minute of window) { top = Math.max(top, minute.high); bottom = Math.min(bottom, minute.low) }
  let sign = 0
  if (rule === '20m breakout') sign = close > top ? 1 : close < bottom ? -1 : 0
  else if (close < top && close > bottom && (high > top) !== (low < bottom)) sign = high > top ? -1 : 1
  if (!sign) return
  const stopTicks = sign > 0 ? low - 1 : high + 1
  return { side: sign > 0 ? 'long' as const : 'short' as const,
    policy: { entryTicks: close, stopTicks, targetTicks: close + 2 * (close - stopTicks), qty: 1 } }
}

function indexActual(rows: Row[], phase: Phase, manual: boolean): Map<string, Row[]> {
  const linked = new Map<string, Row[]>()
  for (const r of rows) {
    if (r.phase !== phase || r.rewoundAt) continue
    const key = manual ? r.plan?.id : JSON.stringify([r.sessionId, r.symbol, r.side, Math.floor(r.entryTs / 60)])
    if (!key) continue
    const group = linked.get(key)
    if (group) group.push(r)
    else linked.set(key, [r])
  }
  return linked
}

function resolve(signal: Signal, actual: Row[], tape: Tape | undefined, phase: Phase): Decision {
  const { disposition } = signal
  const group = actual.length ? 'Executed' : disposition === 'Detected' ? 'Not taken' : disposition === 'Planned' ? 'Unmatched take' : disposition
  const base = { signal, actual, group }
  if (disposition === 'Invalidated' || disposition === 'Rule violation') return { ...base, status: 'Excluded' }
  if (actual.length && (!tape || actual.some(t => t.sessionId !== signal.sessionId || t.symbol !== signal.symbol ||
    t.entryTs !== actual[0].entryTs || t.entryTs <= signal.cursorTs || t.exitTs > tape.batch.session.cursorTs ||
    signal.policy && t.entryTs >= signal.policy.expiresTs ||
    t.side !== signal.side || t.qty <= 0 || t.fillTickValueCents != null && t.fillTickValueCents !== signal.cost.tickValueCents))) {
    return { ...base, status: 'Inconsistent link' }
  }
  if (actual.length && tape && savedFill(tape.batch, signal.symbol)?.position?.entryTs === actual[0].entryTs) {
    return { ...base, status: 'Partial · still open' }
  }
  try { return { ...base, ...shadow(signal, tape, phase) } }
  catch (error) { return { ...base, status: String(error) } }
}

export function decisions(sources: Sources, plans: Opportunity[], rows: Row[], rule: Rule, phase: Phase): Decision[] {
  const indexed = indexActual(rows, phase, rule === 'Decision log')
  if (rule === 'Decision log') return plans.map(p => resolve(p, indexed.get(p.id) ?? [], sources.tapes.get(tapeKey(p.sessionId, p.symbol)), phase))
  const detected: Decision[] = []
  for (const tape of sources.tapes.values()) {
    for (const s of scan(tape, rule)) {
      const key = JSON.stringify([s.sessionId, s.symbol, s.side, Math.floor(s.cursorTs / 60) + 1])
      const group = indexed.get(key) ?? []
      detected.push(resolve(s, group.filter(r => r.entryTs === group[0].entryTs), tape, phase))
    }
  }
  return detected
}
