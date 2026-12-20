import type { DrawingAppearance } from './drawing-appearance'

export function isPosition(type: string): boolean {
  return type === 'long-position' || type === 'short-position'
}

export function validCoordinates({ coordinates, lastBarIndex }: DrawingAppearance): boolean {
  return !coordinates || coordinates.every(({ price, bar }) => Number.isFinite(price) &&
    Number.isSafeInteger(bar) && bar >= 0 && (lastBarIndex === undefined || bar <= lastBarIndex))
}

export function priceTicks(price: number, tick: number): number | null {
  const ticks = price / tick
  const rounded = Math.round(ticks)
  return Number.isSafeInteger(rounded) && Math.abs(ticks - rounded) <= Math.max(1, Math.abs(ticks)) * Number.EPSILON * 4
    ? rounded : null
}

export function validPosition(type: string, points: readonly { price: number }[], tick: number): boolean {
  if (!isPosition(type) || points.length !== 3 || !(tick > 0)) return false
  const [entry, stop, target] = points
  const side = type === 'long-position' ? 1 : -1
  if ((entry.price - stop.price) * side <= 0 || (target.price - entry.price) * side <= 0) return false
  return points.every(({ price }) => priceTicks(price, tick) !== null)
}
