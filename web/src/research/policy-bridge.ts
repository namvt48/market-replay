import type { Row } from './metrics'
import type { Decision } from './policy-shadow'

export const components = ['Strategy gross', 'Selection', 'Entry execution', 'Exit execution', 'Sizing', 'Commissions', 'Slippage'] as const
export interface Bridge { decision: Decision; effects: number[]; actual: number; residual: number }
const sum = (rows: Row[], value: (r: Row) => number): number => rows.reduce((n, r) => n + value(r), 0)
export const net = (rows: Row[]): number => sum(rows, r => r.realizedCents)

// Prices in the journal are rounded to ticks; use notional cents instead.
// Reconstruct a pre-friction quote using the documented order-type model.
// The model splits price from friction, never charges the ledger twice.
function bridge(d: Decision, t: Row): Bridge {
  const { actual, signal: { cost } } = d
  const sign = t.side === 'long' ? 1 : -1
  const v = cost.tickValueCents
  const friction = (qty: number): number => Math.round(cost.slippageTicks * v * qty)
  const baseline = t.realizedCents + t.feesCents + (d.slip ?? 0)
  if (!actual.length) return { decision: d, effects: [baseline, -baseline, 0, 0, 0, 0, 0], actual: 0, residual: 0 }
  const actualQty = sum(actual, r => r.qty)
  const entrySlip = d.type === 'limit' ? 0 : friction(actualQty)
  const exitSlip = sum(actual, r => r.exitReason === 'takeProfit' ? 0 : r.exitReason === 'stopLoss'
    ? r.stopSlippageCents ?? friction(r.qty) : friction(r.qty))
  const fees = sum(actual, r => r.feesCents)
  const ledger = net(actual)
  const gross = ledger + fees + entrySlip + exitSlip
  const quote = (r: Row): number => r.entryCostCents ?? r.entryPriceTicks * v * r.qty
  const plannedEntry = sign * quote(t) - (d.type === 'limit' ? 0 : friction(t.qty))
  const actualEntry = sign * sum(actual, quote) - entrySlip
  const scale = (amount: number): number => Math.trunc(amount / actualQty) * t.qty + Math.round((amount % actualQty) * t.qty / actualQty)
  const entry = plannedEntry - scale(actualEntry)
  const atPlannedSize = scale(gross)
  const effects = [baseline, 0, entry, atPlannedSize - baseline - entry, gross - atPlannedSize, -fees, -entrySlip - exitSlip]
  return { decision: d, effects, actual: ledger, residual: ledger - effects.reduce((n, x) => n + x, 0) }
}

export function reconcile(decisions: Decision[], rows: Row[]) {
  const parts: Bridge[] = []
  const linked = new Set<Row>()
  const totals = components.map(() => 0)
  for (const d of decisions) {
    if (!d.trade || d.group === 'Unmatched take' || d.actual.some(r => linked.has(r))) continue
    const part = bridge(d, d.trade)
    if (!part.effects.every(Number.isSafeInteger) || part.residual !== 0) continue
    for (const r of d.actual) linked.add(r)
    part.effects.forEach((effect, i) => { totals[i] += effect })
    parts.push(part)
  }
  const matched = rows.filter(r => linked.has(r))
  const unmatched = rows.filter(r => !linked.has(r))
  const actual = net(matched)
  const residual = actual - totals.reduce((a, b) => a + b, 0)
  const valid = totals.every(Number.isSafeInteger) && Number.isSafeInteger(actual) && residual === 0 &&
    matched.length === linked.size && actual + net(unmatched) === net(rows)
  return { totals, parts, matched, unmatched, actual, residual, valid }
}
