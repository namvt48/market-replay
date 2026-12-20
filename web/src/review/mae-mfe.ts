import type { ReviewTrade } from './types'

// Only the execution ledger knows what happened before the fill and after
// the exit. Never infer these excursions from overlapping display candles.
export function excursionLabel(trade: Pick<ReviewTrade, 'maeTicks' | 'mfeTicks'>): string {
  return 'MAE ' + Math.abs(trade.maeTicks) + ' · MFE ' + Math.abs(trade.mfeTicks) + ' ticks'
}
