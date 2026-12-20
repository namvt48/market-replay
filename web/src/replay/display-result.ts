import type { SymbolMeta } from '../api/types'
import type { EngineTrade, FillEngineState } from '../fill-engine/types'

type Privacy = 'full' | 'r' | 'ticks' | 'points' | 'hidden'
const amounts = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function signed(value: number, unit: string, formatted: string): string {
  return (value < 0 ? '−' : value > 0 ? '+' : '') + formatted + ' ' + unit
}

// Display net P&L in equivalent ticks/points per contract, not the difference
// between the rounded chart prices. This preserves fees and fractional slips.
function display(cents: number, valuePerTick: number, r: number | null, symbol: SymbolMeta, privacy: Privacy): string {
  if (privacy === 'hidden') return 'Hidden'
  if (privacy === 'full') return signed(cents, symbol.currency, amounts.format(Math.abs(cents) / 100))
  if (privacy === 'r') return r == null ? '—' : signed(r, 'R', Math.abs(r).toFixed(2))
  if (valuePerTick <= 0) return '—'
  const ticks = cents / valuePerTick
  const value = privacy === 'ticks' ? ticks : ticks * symbol.tickSize
  const digits = privacy === 'ticks' ? 2 : Math.max(2, symbol.priceDecimals)
  return signed(value, privacy === 'ticks' ? 'ticks' : 'pts', String(Number(Math.abs(value).toFixed(digits))))
}

export function openResult(fill: FillEngineState, symbol: SymbolMeta, privacy: Privacy): string {
  if (!fill.position || fill.config.symbol !== symbol.symbol) return '—'
  const tick = Math.abs(fill.position.qty) * fill.config.tickValueCents
  const risk = (fill.position.initialRiskTicks ?? 0) * tick
  return display(fill.unrealizedCents, tick, risk > 0 ? fill.unrealizedCents / risk : null, symbol, privacy)
}

export function closedResult(trade: EngineTrade, symbol: SymbolMeta, privacy: Privacy): string {
  if (trade.symbol !== symbol.symbol) return '—'
  const tick = trade.fillTickValueCents ?? Math.round(symbol.tickSize * symbol.pointValue * 100)
  return display(trade.realizedCents, trade.qty * tick, trade.rMultiple, symbol, privacy)
}
