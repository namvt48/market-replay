import { createHash } from 'node:crypto'

// A deterministic viewport: absolute OHLC in, CSS pixels out; no browser or font dependency.
export function camera(bars, narrow = false) {
  const index = new Map(bars.map(([time], i) => [time, i]))
  const barSpacing = 4, from = narrow ? Math.max(0, bars.length - 160) : 0
  const width = (bars.length - from + 24) * barSpacing, height = 2400
  const events = [], ctx = { save() {}, restore() {}, measureText: t => ({width: String(t).length * 6}) }
  for (const key of ['beginPath', 'moveTo', 'lineTo', 'stroke', 'fillRect', 'strokeRect', 'arc', 'fill', 'setLineDash', 'fillText']) {
    ctx[key] = (...args) => events.push([key, ...args,
      ...(key === 'fillText' ? [ctx.fillStyle, ctx.textAlign, ctx.textBaseline, ctx.font] : []),
      ...(['fillRect', 'fill'].includes(key) ? [ctx.fillStyle] : []),
      ...(['stroke', 'strokeRect'].includes(key) ? [ctx.lineWidth ?? 1, ctx.strokeStyle] : [])])
  }
  const pixel = i => (i - from) * barSpacing
  const y = p => 1200 - (p - 27100) * 0.8
  // This test-only recorder implements the exact Canvas method subset used by the eight pinned branches.
  return { events, ctx: /** @type {CanvasRenderingContext2D} */ (ctx), width, height, pixel, y, barSpacing, from,
    x: t => index.has(t) ? pixel(index.get(t)) : null,
    visibleFrom: bars[from][0], visibleTo: bars.at(-1)[0], priceAtY: v => 27100 + (1200-v)/0.8,
    reserveGutter: () => narrow ? 220 : 0,
    summarize() {return { commands: events.length, labels: events.filter(e => e[0] === 'fillText').length,
      digest: createHash('sha256').update(JSON.stringify(events)).digest('hex') }} }
}
