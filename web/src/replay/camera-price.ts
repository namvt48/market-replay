import type { AutoscaleInfo } from 'lightweight-charts'
import type { OrderLine } from './chart-adapter'

/** Reserve CSS pixels for overlays without taking more than a quarter pane. */
export function cameraReserve(span: number, width: number, gutter: number, smart: boolean, trading: boolean): number {
  const capacity = Math.max(1, Math.floor(span * 0.25))
  const base = Math.max(2, Math.min(12, Math.floor(span * 0.15)))
  const lead = smart ? Math.min(trading ? 290 : 165, width * (trading ? 0.23 : 0.14)) : 0
  // Sai số khi trừ hai chỉ số lẻ không được đẩy lề sang nến kế tiếp.
  const desired = Math.ceil(Math.max(gutter, lead) * (span + 1) / Math.max(1, width) - 1e-9)
  return Math.min(capacity, Math.max(base, desired))
}

/** The original candle/line extent is authoritative. A nearby bracket may
 * enlarge it but never becomes the basis for admitting another remote order. */
export function cameraPriceRange(base: AutoscaleInfo | null, tick: number, orders: readonly OrderLine[], close?: number): AutoscaleInfo | null {
  if (!base?.priceRange) return base
  const { minValue: low, maxValue: high } = base.priceRange
  const span = Math.max(high - low, tick * 8)
  let minValue = low - (span - (high - low)) / 2
  let maxValue = high + (span - (high - low)) / 2
  const limit = span * 0.18
  for (const { price } of orders) {
    if (price < low - limit || price > high + limit) continue
    minValue = Math.min(minValue, price)
    maxValue = Math.max(maxValue, price)
  }
  if (close !== undefined && close >= low && close <= high) {
    minValue = Math.min(minValue, close - span * 0.13)
    maxValue = Math.max(maxValue, close + span * 0.13)
  }
  if (minValue === low && maxValue === high) return base
  return { ...base, priceRange: { minValue, maxValue } }
}
