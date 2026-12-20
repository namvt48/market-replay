import type { ReviewTrade } from '../../review/types'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

export function pnlLabel(cents: number): string {
  const formatted = money.format(Math.abs(cents) / 100)
  if (cents > 0) return `+${formatted}`
  if (cents < 0) return `−${formatted}`
  return formatted
}

export function pnlTone(cents: number): string {
  return cents > 0 ? 'text-profit-bright' : cents < 0 ? 'text-loss-bright' : 'text-muted'
}

export function rLabel({ rMultiple }: ReviewTrade): string {
  return rMultiple === null ? 'R —' : (rMultiple > 0 ? '+' : '') + rMultiple.toFixed(2) + 'R'
}
