import type { TVCanvas } from './canvas'

/** Tọa độ CSS. Chỉ dời theo giá, không đưa nhãn ngoài khung về sát mép. */
export function drawStudyLabel(
  canvas: TVCanvas, text: string, x: number, y: number, size: number,
  anchorX: number, anchorY: number, priority = 1,
): void {
  const { ctx, labelSlots, width, height } = canvas
  if (!labelSlots) {
    ctx.fillText(text, x, y)
    return
  }
  const half = size / 2
  const baseline = ctx.textBaseline
  const center = baseline === 'middle' ? y : baseline === 'top' || baseline === 'hanging' ? y + half : y - half
  if (!Number.isFinite(x) || !Number.isFinite(center) || center + half <= 0 || center - half >= height) return
  const align = ctx.textAlign
  const rightAligned = align === 'right' || align === 'end'
  if (align !== 'center' && (rightAligned ? x <= 0 : x >= width)) return
  const measured = ctx.measureText(text).width
  const left = x - (rightAligned ? measured : align === 'center' ? measured / 2 : 0)
  const right = left + measured
  if (right <= 0 || left >= width) return
  if (center < half || center > height - half) {
    ctx.fillText(text, x, y)
    return
  }
  labelSlots.addLevel({ text, font: ctx.font, colour: ctx.fillStyle, size, left, right,
    y: center, center: NaN, anchorX, anchorY, priority })
}
