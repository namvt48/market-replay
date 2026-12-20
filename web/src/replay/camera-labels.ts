import type { OrderLine } from './chart-adapter'

interface Box { left: number; right: number; top: number; bottom: number }

interface Level {
  text: string; font: string; colour: CanvasRenderingContext2D['fillStyle']; size: number
  left: number; right: number; y: number; center: number
  anchorX: number; anchorY: number; priority: number
}

/** Coordinates are CSS pixels. Reserve current price first, then orders,
 * then study labels. A label is never clamped onto a level off screen. */
export class CameraLabels {
  private readonly boxes: Box[] = []
  private levels?: Level[]
  private readonly height: number
  constructor(width: number, height: number, priceY: number | null) {
    this.height = height
    if (priceY !== null && priceY >= 0 && priceY <= height) {
      this.boxes.push({ left: width - 125, right: width, top: priceY - 11, bottom: priceY + 11 })
    }
  }

  place(y: number, left: number, right: number, above: number, below: number, maxShift = Infinity): number | null {
    if (y < 0 || y > this.height) return null
    const min = Math.max(above + 1, y - maxShift)
    const max = Math.min(this.height - below - 1, y + maxShift)
    if (max < min) return null
    let up = Math.min(max, Math.max(min, y)), down = up
    // Boxes stay sorted so one pass per direction finds the nearest slot,
    // even if an order blocks several otherwise usable study slots.
    for (let i = 0; i < this.boxes.length; i++) {
      const box = this.boxes[i]
      if (box.bottom + 2 <= down - above || box.right < left || box.left > right) continue
      if (box.top >= down + below + 2) break
      down = box.bottom + 2 + above
    }
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const box = this.boxes[i]
      if (box.top >= up + below + 2 || box.right < left || box.left > right) continue
      if (box.bottom + 2 > up - above) up = box.top - 2 - below
    }
    if (up < min && down > max) return null
    const center = up < min || (down <= max && down - y < y - up) ? down : up
    this.reserve(left, right, center - above, center + below)
    return center
  }

  // Nhãn cố định chỉ được cắt theo pane, không dịch chuyển khỏi điểm dữ liệu.
  reserveFixed(left: number, right: number, top: number, bottom: number): boolean {
    if (bottom <= 0 || top >= this.height) return false
    for (const box of this.boxes) {
      if (box.top >= bottom + 2) break
      if (box.bottom + 2 > top && box.left <= right && box.right >= left) return false
    }
    this.reserve(left, right, top, bottom)
    return true
  }

  reserve(left: number, right: number, top: number, bottom: number): void {
    let i = this.boxes.length
    while (i && this.boxes[i - 1].top > top) i--
    this.boxes.splice(i, 0, { left, right, top, bottom })
  }

  addLevel(level: Level): void {
    this.levels ??= []
    this.levels.push(level)
  }

  drawLevels(ctx: CanvasRenderingContext2D): void {
    const levels = this.levels
    if (!levels?.length) return
    // Xét giao nhau theo bề rộng thực của từng nhãn. Một nhãn dài không
    // được gộp các cột độc lập hay đẩy chữ cách giá gốc quá bốn dòng.
    levels.sort((a, b) => a.priority - b.priority || a.y - b.y)
    ctx.lineWidth = 1
    ctx.setLineDash([])
    for (const row of levels) {
      const half = row.size / 2
      const center = this.place(row.y, row.left, row.right, half, half, 4 * (row.size + 2))
      if (center === null) continue
      row.center = center
      if (Math.abs(center - row.y) <= 0.5) continue
      ctx.strokeStyle = row.colour
      ctx.beginPath()
      ctx.moveTo(row.anchorX, row.anchorY)
      const edge = row.anchorX < row.left ? row.left - 1 : row.anchorX > row.right ? row.right + 1 : row.anchorX
      ctx.lineTo(edge, center)
      ctx.stroke()
    }
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    for (const row of levels) {
      if (!Number.isFinite(row.center)) continue
      ctx.font = row.font
      ctx.fillStyle = row.colour
      ctx.fillText(row.text, row.left, row.center)
    }
  }
}

export function orderPriority(line: OrderLine): number {
  if (line.stage === 'draft') return line.role === 'entry' ? 0 : line.role === 'stopLoss' ? 1 : 2
  return line.role === 'position' ? 3 : line.role === 'stopLoss' ? 4 : line.role === 'takeProfit' ? 5 : 6
}

export function orderRows(lines: readonly OrderLine[], coordinate: (price: number) => number | null,
  width: number, height: number, slots?: CameraLabels) {
  const rows: { line: OrderLine; anchor: number; y: number | null }[] = []
  for (const line of lines) {
    const anchor = coordinate(line.price)
    if (anchor !== null && anchor >= 0 && anchor <= height) rows.push({ line, anchor, y: anchor })
  }
  if (!slots) return rows
  rows.sort((a, b) => orderPriority(a.line) - orderPriority(b.line) || a.anchor - b.anchor)
  for (const row of rows) {
    const controls = row.line.showControls && row.line.role === 'entry'
    const left = Math.max(0, width - (controls ? 420 : 292))
    row.y = slots.place(row.anchor, left, width, controls && width < 520 ? 35 : 11, 11)
  }
  return rows
}
