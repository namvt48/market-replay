interface Range { from: number; to: number }

/** Logical ranges include BOTH endpoints. Anchoring the span rather than
 * span + 1 loses up to one candle every time the zoom direction changes. */
export function anchoredRange(range: Range, width: number, x: number, factor: number, dx: number, maxSpan: number): Range {
  const count = range.to - range.from + 1
  const next = Math.max(5, Math.min(maxSpan + 1, 2 * width, count * factor))
  const fraction = Math.max(0, Math.min(1, (width - 1 - x) / width))
  const to = range.to + (next - count) * fraction + dx * count / width
  return { from: to - next + 1, to }
}

function shifted(range: Range, shift: number): Range {
  return { from: range.from + shift, to: range.to + shift }
}

/** Keep a fractional target separate from the last frame submitted to LWC.
 * A page may arrive between input and paint; rebase both endpoints together. */
export class CameraMotion {
  private frame = 0
  private current?: Range
  private target?: Range
  private lastTime = 0
  private drag?: { pointer: number; x: number; moved: boolean; range: Range; width: number }
  private readonly render: (range: Range) => Range

  constructor(render: (range: Range) => Range) { this.render = render }

  get active() { return Boolean(this.drag || this.frame) }
  get submitted() { return this.current }

  cancel(): void {
    if (this.frame) window.cancelAnimationFrame(this.frame)
    this.frame = 0
    this.target = this.current = this.drag = undefined
    this.lastTime = 0
  }

  rebase(delta: number): void {
    if (!delta) return
    if (this.current) this.current = shifted(this.current, delta)
    if (this.target) this.target = shifted(this.target, delta)
    if (this.drag) this.drag.range = shifted(this.drag.range, delta)
  }

  start(pointer: number, x: number, range: Range, width: number): void {
    this.cancel()
    this.drag = { pointer, x, range, width, moved: false }
  }

  move(pointer: number, x: number): boolean {
    const drag = this.drag
    if (!drag || drag.pointer !== pointer) return false
    const dx = drag.x - x
    if (!drag.moved && Math.abs(dx) < 3) return false
    drag.moved = true
    this.target = shifted(drag.range, dx * (drag.range.to - drag.range.from + 1) / drag.width)
    if (!this.frame) this.frame = window.requestAnimationFrame(this.animate)
    return true
  }

  end(pointer: number): boolean {
    if (this.drag?.pointer !== pointer) return false
    const moved = this.drag.moved
    if (this.target) this.render(this.target)
    this.cancel()
    return moved
  }

  wheel(event: WheelEvent, range: Range, width: number, x: number, maxSpan: number): void {
    if (this.drag) return
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? width : 1
    const horizontal = event.shiftKey && !event.deltaX
    const dx = (horizontal ? event.deltaY : event.deltaX) * unit
    const zoom = horizontal ? 0 : event.deltaY * unit * (event.ctrlKey ? 0.009 : 0.00145)
    const factor = Math.exp(Math.max(-0.65, Math.min(0.65, zoom)))
    this.current ??= range
    this.target = anchoredRange(this.target ?? range, width, x, factor, dx, maxSpan)
    if (!this.frame) this.frame = window.requestAnimationFrame(this.animate)
  }

  private animate = (time: number): void => {
    this.frame = 0
    const target = this.target
    if (!target) return
    if (this.drag) {
      this.current = this.render(target)
      return
    }
    const current = this.current
    const dt = this.lastTime ? time - this.lastTime : 16
    this.lastTime = time
    const amount = 1 - Math.exp(-dt / 32)
    if (!current || Math.max(Math.abs(current.from - target.from), Math.abs(current.to - target.to)) < 0.005 ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.render(target)
      this.cancel()
      return
    }
    const next = {
      from: current.from + (target.from - current.from) * amount,
      to: current.to + (target.to - current.to) * amount,
    }
    this.render(next)
    this.current = next
    this.frame = window.requestAnimationFrame(this.animate)
  }
}
