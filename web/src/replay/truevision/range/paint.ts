import type { TVCanvas } from '../canvas'
import { drawRange } from './drawing.js'
import { lowerBound } from './timeline'

/** Sparse calculated features use logical chart indices; a half-bar edge or future
 * extension is a pixel-space offset, never a guessed post-weekend timestamp. */
export function paintRangeOverlay(canvas: TVCanvas, payload: unknown): void {
  if (typeof payload !== 'object' || !payload || !('times' in payload) || !Array.isArray(payload.times)) return
  const times: number[] = payload.times
  if (!times.length || !(canvas.barSpacing > 0)) return
  const from = lowerBound(times, canvas.visibleFrom)
  const to = lowerBound(times, canvas.visibleTo + 0.000001)
  if (to === 0 || from === times.length) return
  const anchor = from
  const anchorX = canvas.x(times[anchor])
  if (anchorX === null) return
  const x = (i: number): number => {
    const k = Math.max(0, Math.min(times.length - 1, Math.floor(i)))
    const xk = canvas.x(times[k])
    return xk === null ? anchorX + (i - anchor) * canvas.barSpacing : xk + (i - k) * canvas.barSpacing
  }
  // Chỉ khung tĩnh chứa nến cuối cần xếp chữ vừa chiều rộng. Trên chart,
  // để canvas cắt chữ tại mép thay vì đổi điểm neo theo mức zoom.
  const labelRight = canvas.rightOffset === undefined && to === times.length ? canvas.width : Infinity
  canvas.ctx.save()
  try {
    drawRange({ ctx: canvas.ctx, bounding: canvas, labelRight, barSpace: { bar: canvas.barSpacing },
      visibleRange: { from, to }, xAxis: { convertToPixel: x }, yAxis: { convertToPixel: (p: number) => canvas.y(p) ?? NaN },
      light: canvas.light === true, labelScale: canvas.backgroundColor ? 1.25 : 1 }, payload)
  } finally {
    canvas.ctx.restore()
  }
}
