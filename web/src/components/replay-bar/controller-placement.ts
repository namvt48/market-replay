import type { DrawingToolbarPosition as Point } from '../../replay/drawing-toolbar-position'

const inset = 8
const candleMargin = 56

// The grip can move in two disjoint intervals: [inset, left], [right, x].
export interface Bounds extends Point { left: number; right: number }

export function controllerBounds(width: number, height: number, barWidth: number, barHeight: number, candle: number): Bounds | null {
  const x = width - barWidth - 88
  const y = height - barHeight - 36
  const left = Math.min(x, Math.floor(candle - candleMargin - barWidth))
  const right = Math.max(inset, Math.ceil(candle + candleMargin))
  if (!Number.isFinite(candle) || x < inset || y < 60 || (left < inset && right > x)) return null
  return { x, y, left, right }
}

// Never persist an automatic displacement. The saved point becomes available
// again after a pan, resize or order edit. Arrows can cross the reserved band.
export function placeController(saved: Point | null, bounds: Bounds, direction = 0): Point {
  const { left, right } = bounds
  const y = Math.max(inset, Math.min(saved?.y ?? bounds.y, bounds.y))
  const x = Math.max(inset, Math.min(saved?.x ?? Math.round(bounds.x / 3), bounds.x))
  if (x <= left || x >= right) return { x, y }
  const preferLeft = direction ? direction < 0 : x - left <= right - x
  return { x: right > bounds.x || (left >= inset && preferLeft) ? left : right, y }
}
