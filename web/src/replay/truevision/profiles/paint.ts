import type { TVCanvas } from '../canvas'
import { createPainter } from './graphics.js'

// Reuse projection and regrouping caches on pan or zoom, never across replay results.
const painters = new WeakMap<object, (canvas: TVCanvas) => void>()
export function paintProfileOverlay(canvas: TVCanvas, payload: unknown): void {
  if (!payload || typeof payload !== 'object' || !('prepared' in payload)) return
  let draw = painters.get(payload)
  if (!draw) { draw = createPainter(payload); painters.set(payload, draw) }
  canvas.ctx.save()
  try { draw(canvas) } finally { canvas.ctx.restore() }
}
