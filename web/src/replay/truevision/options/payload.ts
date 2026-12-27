import type { ChartBarTicks } from '../../../api/types'
import { timeframeSeconds } from '../../timeframe'
import type { TVContext } from '../contract'
import { asOf, nyDay, nyEpoch, previousWeekday, type IVSnapshot, type OptionArchive, type OptionDay, type SmileSnapshot } from './archive'
import type { Settings } from './settings'
import { datedSlices, minutes, type Minute, type Slice } from './timelines'

type Snapshot = NonNullable<OptionDay['snapshots']>[number]
type Dark = NonNullable<OptionDay['darkpool']>
export interface OptionPayload {
  kind: 'tv-options-v1'; id: string; opts: Settings; symbol: string; ticker: string; date: string; until: number
  tick: number; span: number; ratio: number | null; strip: number
  list: { timestamp: number; high: number; low: number; close: number }[]; ohlc: number[][]
  quote?: Snapshot; pack?: Snapshot['optionPack']; strikes?: Snapshot['strikes']
  slices?: Slice[]; spot?: [number, number][]; timeline?: Minute[]; iv?: IVSnapshot; closes?: Record<string, IVSnapshot>
  smile?: SmileSnapshot; reference?: SmileSnapshot; dark?: Record<string, { rows: Dark['prints']; px: Dark['px'] }>
}
const isMinute = (b: unknown): b is ChartBarTicks => !!b && typeof b === 'object' && 'time' in b && Number.isFinite(b.time) && 'closeTicks' in b && Number.isFinite(b.closeTicks)
function clipPackets(day: OptionDay | undefined, ticker: string, cutoff: number) {
  return day?.snapshots?.filter(p => p.at <= cutoff && nyDay(p.at) === day.date && (!p.optionPack || (p.optionPack.date === day.date && p.optionPack.ticker === ticker)))
    .sort((a, b) => a.at - b.at) ?? []
}
function ratioOf(p: OptionPayload) {
  if (p.symbol.toUpperCase().replace(/^#/, '').startsWith(p.ticker)) return 1
  const quote = p.quote, anchor = quote?.conversion
  if (quote?.spot && anchor?.symbol === p.symbol && anchor.barAt === Math.floor(quote.at / 60) * 60) return anchor.close / quote.spot
  const bars = p.ohlc, spot = p.spot, time = (r: number[]) => r[0]
  if (spot?.length) {
    const bar = asOf(bars, time, Math.min(p.until, nyEpoch(p.date, '16:00')))
    const v = bar && asOf(spot, time, bar[0]); if (v) return bar![4] / v[1]
  }
  if (p.timeline) for (let j = p.timeline.length - 1; j >= 0; j--) {
    const [t, spot] = p.timeline[j], bar = asOf(bars, time, t)
    if (spot > 0 && bar?.[0] === t) return bar[4] / spot
  }
  const q = p.quote, bar = q && asOf(bars, time, q.at)
  return q?.spot && bar ? bar[4] / q.spot : null
}
function allowed(d: IVSnapshot | SmileSnapshot, day: string, ticker: string, until: number) {
  const at = nyEpoch(d.date, d.ts)
  return d.ticker === ticker && d.date === day && at <= until && (d.availableAt ?? at) <= until
}
function addIV(p: OptionPayload, archive: OptionArchive, day: OptionDay | undefined, trtrade: boolean) {
  const slot = Math.floor(p.until / 300) * 300
  if (p.id === 'TV_SMILE' || p.id === 'TV_SMILEBOX') {
    for (const d of day?.smiles ?? []) if (allowed(d, p.date, p.ticker, p.until)) {
      const at = nyEpoch(d.date, d.ts)
      // Bản ghi lẻ (ví dụ 13:14) không được làm tròn về đầu slot 5 phút.
      if (at === Math.floor(p.until / 60) * 60 || (at === slot && !p.smile)) p.smile = d
      if (d.ts === '09:31') p.reference = d
    }
    if (p.reference === p.smile) p.reference = undefined
    return !!p.smile
  }
  if (p.id !== 'TV_ATRAIN' && p.opts.mode !== 'eod') {
    // trtrade có thể trả 09:34 khi hỏi slot 09:35; không đổi nhãn phút nguồn.
    p.iv = day?.iv?.find(d => allowed(d, p.date, p.ticker, p.until) &&
      (trtrade ? p.until - nyEpoch(d.date, d.ts) < 300 : nyEpoch(d.date, d.ts) === slot))
    return !!p.iv
  }
  p.closes = Object.create(null)
  for (const session of archive.days) for (const d of session.iv ?? []) {
    if (d.ts === '16:00' && allowed(d, session.date, p.ticker, p.until)) p.closes![d.date] = d
  }
  return Object.keys(p.closes!).length > 0
}
function levelSlot(until: number) {
  const slot = Math.floor(until / 300) * 300, day = nyDay(slot)
  if (new Date(day + 'T12:00Z').getUTCDay() % 6 === 0 || slot < nyEpoch(day, '04:00')) return nyEpoch(previousWeekday(day), '16:00')
  return Math.min(slot, nyEpoch(day, '16:00'))
}
export function makePayload(id: string, ctx: TVContext, opts: Settings, archive: OptionArchive, until: number): OptionPayload | null {
  const slot = id === 'TV_LEVELS' ? levelSlot(until) : until
  const date = nyDay(slot), day = archive.days.find(d => d.date === date), ticker = archive.ticker
  if (id === 'TV_LEVELS' && ticker === 'GLD') return null
  const iv = ['TV_ATRAIN', 'TV_IVWALL', 'TV_SMILE', 'TV_SMILEBOX'].includes(id), dark = id === 'TV_DARKPOOL'
  if (!day && !iv && !dark) return null
  const m = ctx.supplemental?.minuteBars, tick = ctx.tickSize
  const bars = ctx.bars.at(-1)!.time <= until ? ctx.bars : ctx.bars.filter(b => b.time <= until)
  if (!bars.length) return null
  const native = archive.conversionCloses
  const minuteBars = native ? [] : Array.isArray(m) && m.length && m.every(isMinute) ? m as ChartBarTicks[] : ctx.timeframe === '1m' ? bars : []
  const ohlc = native?.symbol === ctx.symbol ? native.rows.filter(([t]) => t <= until).map(([t, c]) => [t, 0, 0, 0, c])
    : minuteBars.filter(b => b.time <= until).map(b => [b.time, 0, 0, 0, b.closeTicks * tick])
  const snapshotOnly = ['TV_HAU','TV_LEVELS','TV_OPTLV','TV_PREMSTRIKE','TV_GREEKS','TV_SMILE','TV_SMILEBOX'].includes(id)
  const stripWidth = ctx.supplemental?.optionStripWidth
  // Chỉ cột cố định chiếm gutter. Nhãn ở cuối đường phải đi theo dữ liệu.
  const strip = ((id === 'TV_LEVELS' && opts.place === 'edge') || ['TV_OPTLV','TV_GEXHEAT','TV_PREMSTRIKE','TV_HAU'].includes(id))
    ? typeof stripWidth === 'number' && Number.isFinite(stripWidth) ? stripWidth <= 0 ? 0 : Math.max(140, stripWidth) : 220 : 0
  const p: OptionPayload = { kind: 'tv-options-v1', id, opts, symbol: ctx.symbol, ticker, date, until, tick,
    list: (snapshotOnly ? bars.slice(-1) : bars).map(b => ({timestamp: b.time * 1000, high: b.highTicks * tick, low: b.lowTicks * tick, close: b.closeTicks * tick})),
    ohlc, span: timeframeSeconds(ctx.timeframe), ratio: null, strip }
  if (iv) return addIV(p, archive, day, ctx.supplemental?.marketSource === 'trtrade') ? p : null
  if (dark) {
    if (ticker === 'GLD') return null
    p.dark = Object.create(null)
    for (const d of archive.days) if (d.darkpool) {
      const rows = d.darkpool.prints.filter(r => !r[10] && r[0] <= until && nyDay(r[0]) === d.date)
      const px = d.darkpool.px.filter(r => r[0] <= until && nyDay(r[0]) === d.date).sort((a, b) => a[0] - b[0])
      if (rows.length) p.dark![d.date] = { rows, px }
    }
    return Object.keys(p.dark!).length ? p : null
  }
  const packets = clipPackets(day, ticker, until)
  const quote = packets.findLast(v => !!v.spot && (id !== 'TV_LEVELS' || (!!v.qo1 && Math.floor(v.at / 300) * 300 === slot)))
    ?? packets.findLast(v => v.estimated && v.spot && Math.floor(v.at / 300) * 300 === slot)
  if (quote) p.quote = { at:quote.at, spot:quote.spot, qo1:quote.qo1, estimated:quote.estimated, conversion:quote.conversion }
  const sl = datedSlices(day!, until)
  p.spot = day?.surface?.spot?.map(([hm, v]): [number, number] => [nyEpoch(date, hm), v]).filter(([t]) => t <= until).sort((a, b) => a[0] - b[0])
  p.timeline = minutes(day!, until, sl)
  p.ratio = ratioOf(p)
  if (!p.ratio || !Number.isFinite(p.ratio)) return null
  if (id === 'TV_LEVELS') {
    const anchor = p.quote?.conversion
    const matched = p.quote?.spot && anchor?.symbol === p.symbol && anchor.barAt === Math.floor(p.quote.at / 60) * 60
      ? [anchor.barAt, 0, 0, 0, anchor.close] : p.quote && asOf(p.ohlc, row => row[0], p.quote.at)
    if (!matched || (!p.quote?.qo1 && !p.quote?.estimated)) return null
    p.ohlc = [matched]
  } else p.ohlc = []
  if (id !== 'TV_GEXLV') p.timeline = undefined
  if (id === 'TV_LEVELS') return p
  if (id === 'TV_HAU' || id === 'TV_OPTLV' || id === 'TV_PREMSTRIKE') {
    p.pack = packets.findLast(v => !!v.optionPack)?.optionPack
    p.strikes = packets.findLast(v => !!v.strikes)?.strikes
    return (id === 'TV_HAU' ? p.pack?.hau?.rows.length : id === 'TV_OPTLV' ? p.pack?.levels : p.strikes?.length || p.pack?.premium?.rows.length) ? p : null
  }
  p.slices = sl
  return sl.length ? p : null
}
