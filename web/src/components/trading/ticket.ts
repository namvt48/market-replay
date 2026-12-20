import type { SymbolMeta } from '../../api/types'
import type { FillEngineState, OrderSide, OrderType, TradingConfig } from '../../fill-engine/types'
import { validateOrderTicket, type OrderTicketDraft } from '../../replay/order-ticket'

export const orderTypes = { market: 'Market', limit: 'Limit', stop: 'Stop' } as const
export const orderSides = { buy: 'Buy', sell: 'Sell' } as const
export const roles = { entry: 'Entry', stopLoss: 'Stop loss', takeProfit: 'Take profit' } as const

const amount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function money(cents: number | null, signed = false): string {
  if (cents === null) return '—'
  const sign = cents < 0 ? '−' : signed && cents > 0 ? '+' : ''
  return sign + amount.format(Math.abs(cents) / 100)
}

export function price(symbol: SymbolMeta, ticks: number): string {
  return (ticks * symbol.tickSize).toFixed(symbol.priceDecimals)
}

// Convert decimal text to integer price units first. Never silently round a typed level to a tick.
export function priceTicks(symbol: SymbolMeta, text: string): number | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text)
  if (!match) return null
  const fraction = (match[2] ?? '').replace(/0+$/, '')
  if (fraction.length > symbol.priceDecimals) return null
  const units = Number(match[1] + fraction.padEnd(symbol.priceDecimals, '0'))
  const tick = Math.round(symbol.tickSize * 10 ** symbol.priceDecimals)
  return units > 0 && Number.isSafeInteger(units) && units % tick === 0 ? units / tick : null
}

export function contracts(text: string, max: number): number | null {
  const qty = Number(text)
  return /^\d+$/.test(text) && Number.isSafeInteger(qty) && qty >= 1 && qty <= max ? qty : null
}

export interface Estimate {
  risk: number | null
  reward: number | null
  commission: number
  entrySlip: number
  stopSlip: number
  netRisk: number | null
  netReward: number | null
}

export function estimate(config: TradingConfig, type: OrderType, qty: number, stop: number | null, target: number | null): Estimate {
  const tickValue = qty * config.tickValueCents
  // A limit never pays slippage. The ledger rounds fractional slippage once per fill.
  const stopSlip = Math.round(config.slippageTicks * tickValue)
  const entrySlip = type === 'limit' ? 0 : stopSlip
  const commission = 2 * qty * config.commissionPerSideCents
  const risk = stop === null ? null : stop * tickValue
  const reward = target === null ? null : target * tickValue
  return {
    risk, reward, commission, entrySlip, stopSlip,
    netRisk: risk === null ? null : risk + commission + entrySlip + stopSlip,
    netReward: reward === null ? null : reward - commission - entrySlip,
  }
}

export function sideError(fill: FillEngineState, side: OrderSide, qty: number, sourceId: string | null): string | null {
  let exposure = (fill.position?.qty ?? 0) * (side === 'buy' ? 1 : -1)
  for (const order of fill.orders) {
    if (order.id !== sourceId && order.active && order.role === 'entry' && order.side === side) exposure += order.qty
  }
  return exposure + qty > fill.config.maxContracts
    ? `${orderSides[side]} exceeds the ${fill.config.maxContracts} contract limit including working orders.` : null
}

export function draftError(fill: FillEngineState, draft: Readonly<OrderTicketDraft>, last: number): string | null {
  if (draft.mode === 'edit' && !draft.sourceOrderIds.every(id => fill.orders.some(order => order.id === id))) {
    return 'The working order changed. Discard this draft and check Orders.'
  }
  if (draft.type === 'market' && draft.entryPriceTicks !== last) {
    return 'The chart price changed. Discard and review a new market order.'
  }
  const value = fill.config.tickValueCents * draft.qty
  if ([draft.entryPriceTicks, draft.stopLossTicks, draft.takeProfitTicks].some(ticks =>
    ticks !== null && (ticks <= 0 || !Number.isSafeInteger(ticks * value + Math.round(fill.config.slippageTicks * value))))) {
    return 'Use positive prices within the supported accounting range.'
  }
  return validateOrderTicket(draft) ?? sideError(fill, draft.side, draft.qty, draft.sourceOrderId)
}

export function entryNotice(draft: Readonly<OrderTicketDraft>, last: number, position: number): string {
  if (position && (position > 0) !== (draft.side === 'buy')) {
    return draft.qty <= Math.abs(position) ? 'Reduces or closes the position. Attached exits won’t open on a reduction.'
      : 'Reverses the position. Attached exits cover only the new exposure.'
  }
  if (draft.type === 'market') return 'Market fills at the next bar open, not the displayed close.'
  const triggersAbove = (draft.type === 'stop') === (draft.side === 'buy')
  if (triggersAbove ? last >= draft.entryPriceTicks : last <= draft.entryPriceTicks) {
    return 'Already at or through the trigger. May fill at the next open.'
  }
  return draft.mode === 'edit' ? 'Confirm to replace the working order and its attached exits.' : 'Order starts working on the next replay bar.'
}
