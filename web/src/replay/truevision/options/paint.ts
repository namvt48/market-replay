import type { TVCanvas } from '../canvas'
import type { PaintInput, Tag } from './model'
import { asOf, nyDay, nyEpoch, nyOffset, previousWeekday, type IVSnapshot } from './archive'
import type { OptionPayload } from './payload'
import { boardPainters } from './boardPainters.js'
import { ivPainters } from './ivPainters.js'
import { surfacePainters } from './surfacePainters.js'
import { wallLegend } from './legend'
import { FONT } from './drawing-math.js'

interface OptionView { light: boolean; draw: (plot: PaintInput) => void | string | boolean; tags: Tag[] }
function prepare(p: OptionPayload, light: boolean): OptionView {
  const S = { symbol: p.symbol, tv: p.quote ? { ...p.quote, ticker: p.ticker } : undefined,
    ohlc: p.ohlc, last: p.list.at(-1)?.close, opt: { strikes: p.strikes }, optx: p.pack }
  const TOP_TAGS: Tag[] = []
  const g = { slices: p.slices, date: p.date, ticker: p.ticker, spot: p.spot }
  const ratioIV = (d: Pick<IVSnapshot, 'ticker' | 'date' | 'ts' | 'spot'>) => {
    if (p.symbol.toUpperCase().replace(/^#/, '').startsWith(p.ticker)) return 1
    const at = nyEpoch(d.date, d.ts), bar = asOf(p.ohlc, r => r[0], at)
    // Unlike the live terminal, never substitute a later settlement when the
    // capture cannot be matched to a historical futures quote.
    return bar && at - bar[0] <= 900 ? bar[4] / d.spot : null
  }
  const env = { S, TOP_TAGS, light, replay: { on: true, t: p.until }, optsOf: () => p.opts, tickOf: () => p.tick,
    barSec: () => p.span, gexOf: () => g, gexSlices: () => p.slices, etfRatio: () => p.ratio, optTimeline: () => p.timeline ?? [],
    gexSpotAt: (_:unknown, at: number) => asOf(p.spot ?? [], r => r[0], at)?.[1], ivwRatio: ratioIV,
    ivwEtf: () => p.ticker, ivwOf: () => p.iv, smileOf: () => p.smile, smileRefOf: () => p.reference,
    eodOf: (_:string, day: string) => {
      for (let i = 0; i < 4; i++, day = previousWeekday(day)) if (p.closes?.[day]) return p.closes[day]
      return null
    }, dpDay: (_:string, day: string) => p.dark?.[day], nyDay, nyOffset,
    stripW: () => p.strip, stripBar: () => p.strip * .4,
    wallLegend,
    noteFor: (ctx: CanvasRenderingContext2D, box: PaintInput['bounding'], _id: string, text?: string) => {
      if (!text) return
      ctx.fillStyle = light ? 'rgba(90,90,90,.85)' : 'rgba(150,150,160,.85)'; ctx.font = `${11 * box.scale}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(text, 8, box.height - 6)
    } }
  const painters = p.id === 'TV_ATRAIN' || p.id === 'TV_IVWALL' || p.id.startsWith('TV_SMILE') ? ivPainters(env) :
    ['TV_GEXHEAT', 'TV_GREEKS', 'TV_PXGAMMA'].includes(p.id) ? surfacePainters(env) : boardPainters(env)
  return { light, draw: painters[p.id], tags: TOP_TAGS }
}
const cache = new WeakMap<object, OptionView>()
export function paintOptionOverlay(canvas: TVCanvas, payload: unknown) {
  if (!payload || typeof payload !== 'object' || !('kind' in payload) || payload.kind !== 'tv-options-v1') return
  const p = payload as OptionPayload, list = p.list
  if (!list?.length || canvas.width < 2 || canvas.height < 2) return
  let view = cache.get(p)
  if (!view || view.light !== !!canvas.light) { view = prepare(p, !!canvas.light); cache.set(p, view) }
  if (!view.draw) return
  const index = (t: number) => {
    let lo = 0, hi = list.length
    while (lo < hi) { const m = (lo + hi) >>> 1; if (list[m].timestamp < t * 1000) lo = m + 1; else hi = m }
    return lo
  }
  const { ctx, height } = canvas
  const width = canvas.width - (p.strip && p.id !== 'TV_OPTLV' ? canvas.reserveGutter('right', p.strip) : 0)
  if (width < 2) return
  // Chỉ giữ dữ liệu trong cache; vị trí và cỡ chữ thuộc lần vẽ hiện tại.
  const bounding = { width, height, canvas, scale: canvas.textScale ?? 1,
    endX: canvas.latestX === undefined ? undefined : canvas.latestX + canvas.barSpacing / 2 }
  ctx.save()
  try {
    const note = view.draw({ ctx, pointer: canvas.pointer, bounding, kLineDataList: list, barSpace: { bar: canvas.barSpacing },
      xAxis: {convertToPixel: (i: number) => canvas.x(list[i].timestamp / 1000) ?? -1e9},
      yAxis: {convertToPixel: (v: number) => canvas.y(v) ?? -1e9, convertFromPixel: (y: number) => canvas.priceAtY(y) ?? NaN},
      visibleRange: {from: index(canvas.visibleFrom), to: index(canvas.visibleTo) + 1} })
    if (typeof note === 'string') canvas.viewportNote?.(p, note)
    for (const tag of view.tags) tag(ctx, bounding)
  } finally { view.tags.length = 0; ctx.restore() }
}
