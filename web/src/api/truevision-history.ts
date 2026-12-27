import { aggregateRange } from '../replay/aggregate'
import { feedCutoff, referenceSymbol } from '../replay/truevision/feed-clock'
import { bigIds, closedMinute, feedStatus, flowHistoryDays, higherIntraday, supportsLocalFlow } from '../replay/truevision/feed-flow'
import type { MarketSession } from '../replay/market-session'
import { timeframeSeconds } from '../replay/timeframe'
import type { ChartBarTicks, IndicatorInputValue, SymbolMeta, Timeframe } from './types'

const DAY = 86400
const WEEK = 7 * DAY
const MINUTES_PER_SESSION = 1440 // Upper bound, including a 24-hour non-futures feed.
const MAX_CHART_BARS = 32000
const MAX_MINUTE_DAYS = 96
const DEFAULT_CHART = 1500

type Inputs = Record<string, IndicatorInputValue>
type Bars = ChartBarTicks[]
type ChartRead = (symbol: string, tf: Timeframe, at: number, count: number, session: MarketSession, completed?: boolean) => Promise<Bars>
type MinuteRead = (symbol: string, from: number, to: number, completed: boolean) => Promise<Bars>

function integer(value: unknown, fallback: number, max: number): number {
  const n = Number(value ?? fallback)
  return Number.isFinite(n) ? Math.min(max, Math.max(1, Math.trunc(n))) : fallback
}

function calendarDays(sessions: number): number {
  return Math.min(MAX_MINUTE_DAYS, Math.ceil(sessions * 7 / 5) + 4)
}

function periods(id: string, o: Inputs): number {
  const period = o.range ?? o.period ?? (id === 'TV_PROFILE2' ? 'sessions' : id === 'TV_FE_RANGE' || id.endsWith('2') ? 'week' : 'session')
  const groups = id === 'TV_PROFILE' || id === 'TV_PROFILE2' ? integer(o.sessionsMax, 10, 60) : 1
  if (period === 'month') return 24 * groups
  if (period === 'week') return 6 * groups
  if (period === 'ndays') return integer(o.nDays, 5, 60) + 1
  if (period === 'sessions' || period === 'custom') return integer(o.sessionsMax, 10, 60) + 1
  return 1
}

function chartCount(id: string, o: Inputs, tf: Timeframe, symbol: string): number {
  // The separate minute-only reference instrument starts at the captured chart's first
  // bar. Recursive/cumulative studies must see that prefix rather than restart at 1500.
  if (symbol === referenceSymbol && tf === '1m') return MAX_CHART_BARS
  let sessions = 0
  if (/^(TV_PROFILE2?|TV_PANEL_(VP|DP)2?|TV_FE_RANGE|TV_DYN)$/.test(id)) sessions = periods(id, o)
  else if (id === 'TV_CVD') sessions = o.reset === 'week' ? 6 : 1
  else if (id === 'TV_VWAP') sessions = periods(id, o) * integer(o.days, 1, 60)
  else if (['TV_SSMT', 'TV_ASIA', 'IXR_TIMEWIN', 'IXR_GBT'].includes(id) || (id === 'TV_DTT' && tf === '1m')) sessions = 10
  else if (id === 'TV_CSTAT' || id === 'DC_CDCANDLE') sessions = 1
  // A still-open swing/gap or developing profile can start before the last session.
  // On the ordinary contract keep one full trading week, not its entire local database.
  if (symbol === 'NQ' && tf === '1m' && ['DC_SWING', 'DC_FVG', 'TV_FE_SWING', 'TV_DYN'].includes(id)) sessions = Math.max(sessions, 5)
  return Math.min(MAX_CHART_BARS, Math.max(DEFAULT_CHART, Math.ceil(sessions * DAY / timeframeSeconds(tf))))
}

function irwp(o: Inputs) {
  const defaults = [5, 15, 60, 240, 1440, 10080]
  let minutes = 2000, daily = 0, weekly = 0, sets = 0
  for (const [i, defaultTf] of defaults.entries()) {
    const k = `htf${i + 1}`
    if (o[k] === false || ++sets > integer(o.maxSets, 6, 6)) continue
    const tf = integer(o[`${k}tf`], defaultTf, 10080), n = integer(o[`${k}n`], 10, 40)
    if (tf >= 10080) weekly = Math.max(weekly, n)
    else if (tf >= 1440 && (o.dailyOpen ?? '18:00') === '18:00') daily = Math.max(daily, n + 1)
    else minutes = Math.max(minutes, (n + 1) * tf)
  }
  return { minutes: calendarDays(Math.ceil(minutes / 1380)), daily, weekly }
}

function minuteDays(id: string, o: Inputs): number {
  switch (id) {
    case 'IXR_CBMOR': return calendarDays(o.todayOnly ? 1 : integer(o.days, 10, 60))
    case 'IXR_GBR69': case 'IXR_SDR69': return calendarDays(3)
    case 'TV_IB': case 'TV_VWAP': return 6
    case 'TV_TPO': return calendarDays(integer(o.days, 3, 60))
    case 'TV_OFPLAN': return calendarDays(21)
    case 'TV_PLAN': return calendarDays(Math.max(10, integer(o.days, 20, 60)) + 1)
    case 'TV_DAILY': return calendarDays(o.prevWeek === false ? 2 : 10)
    case 'DC_IMPORTANT': return calendarDays(Math.max(o.week === false ? 0 : 10, integer(o.days, 1, 20) + 1))
    case 'DC_CONFL': return calendarDays(integer(o.days, 5, 20) + 1)
    case 'DC_PML': case 'DC_PIVOT': case 'TV_REACT': return calendarDays(3)
    default: return 0
  }
}

function dailyCount(id: string, o: Inputs, at: number): number {
  if (id === 'DC_ADR') return integer(o.len, 10, 1000) + 2
  if (id !== 'IXR_NWOG') return 0
  const custom = o.custom && typeof o.customDate === 'string' ? Date.parse(o.customDate) / 1000 : NaN
  return Math.min(2000, Math.max((integer(o.count, 5, 20) + 1) * 5 + 2,
    Number.isFinite(custom) ? Math.ceil((at - custom) / DAY) + 8 : 0))
}

// Một tuần tối đa 10.080 nến. Chỉ trang của ngày đang phát thay đổi theo cursor.
async function minutesBetween(meta: SymbolMeta, from: number, to: number, read: MinuteRead): Promise<Bars> {
  const range = meta.ranges['1m']
  from = Math.max(0, from, range?.from ?? 0, to - MAX_MINUTE_DAYS * DAY)
  to = Math.min(to, range?.to ?? to)
  if (from > to) return []
  const day = Math.floor(to / DAY) * DAY
  const week = Math.floor(day / WEEK) * WEEK
  const pages: Promise<Bars>[] = []
  // Căn đầu trang để các study dùng chung; lọc phần dư sau khi ghép.
  const alignment = from < week ? WEEK : DAY
  let start = Math.floor(from / alignment) * alignment
  while (start < week) {
    pages.push(read(meta.symbol, start, start + WEEK - 1, true))
    start += WEEK
  }
  if (start < day) pages.push(read(meta.symbol, start, day - 1, true))
  pages.push(read(meta.symbol, day, to, false))
  const chunks = await Promise.all(pages)
  const output: Bars = []
  for (const chunk of chunks) for (const b of chunk) if (b.time >= from && b.time <= to) output.push(b)
  return output
}

// chart-bars/at has a 2,000-candle limit. Page backwards without overlap;
// never widen `to` to obtain a previously forming candle on a rewind.
async function chartWindow(meta: SymbolMeta, tf: Timeframe, at: number, n: number, session: MarketSession, read: ChartRead): Promise<Bars> {
  if (n <= 2000) return read(meta.symbol, tf, at, n, session)
  // Split the moving tail at a fixed 256-bucket boundary: the large older
  // pages then have stable URLs while the cursor advances inside this block.
  const step = timeframeSeconds(tf), block = 256 * step, split = Math.floor(at / block) * block
  const tail = (await read(meta.symbol, tf, at, 257, session)).filter(b => b.time + step > split)
  const pages = [tail]
  at = (tail[0]?.time ?? split) - 1
  let remaining = n - tail.length
  while (remaining > 0) {
    const page = await read(meta.symbol, tf, at, 2000, session, true)
    pages.push(page.length > remaining ? page.slice(-remaining) : page)
    if (page.length < 2000) break
    at = page[0].time - 1
    remaining -= page.length
  }
  return pages.reverse().flat()
}

function unavailableDataset(error: unknown): Bars {
  // Registry metadata can still name a dataset whose local file is absent.
  // A missing auxiliary stream is not a failed primary chart; other protocol,
  // network, cancellation and decode errors must still propagate.
  if (error instanceof Error && 'status' in error && error.status === 404) return []
  throw error
}

// The replay cursor identifies the latest *base* bar already displayed. On a
// 5s replay the current canonical 1m bar may contain up to 55s of future data.
// Read its 5s prefix instead; minute-only peers lag until their minute closes.
function tail(meta: SymbolMeta, at: number, fineCursor: boolean, read: ChartRead) {
  const start = Math.floor(at / 60) * 60, secondsRange = meta.ranges['5s']
  const partial = fineCursor && at - start < 55
  const end = partial ? start - 1 : at
  const rows = partial && secondsRange && at >= secondsRange.from && start <= secondsRange.to
    ? read(meta.symbol, '5s', at, 12, 'eth').then(bars => bars.filter(b => b.time >= start)).catch(unavailableDataset) : Promise.resolve([])
  return { end, rows }
}

function appendTail(prefix: Bars, rows: Bars, tf: Timeframe, meta: SymbolMeta, session: MarketSession, count?: number): Bars {
  if (!rows.length) return prefix
  const [bar] = aggregateRange(rows.map(b => ({ ...b, ts: b.time })), tf, meta, 1, session)
  if (!bar) return prefix
  const last = prefix.at(-1), merge = last?.time === bar.time
  const closed = prefix.slice(!merge && prefix.length === count ? 1 : 0, merge ? -1 : undefined)
  closed.push({ time: bar.time, openTicks: merge ? last.openTicks : bar.open,
    highTicks: merge ? Math.max(last.highTicks, bar.high) : bar.high, lowTicks: merge ? Math.min(last.lowTicks, bar.low) : bar.low,
    closeTicks: bar.close, volume: bar.volume + (merge ? last.volume : 0) })
  return closed
}

export async function trueVisionHistory(meta: SymbolMeta, symbols: SymbolMeta[], tf: Timeframe, id: string, at: number,
  inputs: Inputs, session: MarketSession, read: ChartRead, minuteRead: MinuteRead, fineCursor: boolean) {
  const archive = meta.marketSource === 'trtrade' || meta.marketSource === 'unified'
  const cursorTs = feedCutoff(meta.symbol, at, fineCursor, archive && !meta.ranges['5s'])
  const frameFlow = tf !== '1m' && meta.localFootprint && inputs.useFootprint !== false && supportsLocalFlow(id, meta.symbol, tf)
  const frameOrders = archive && bigIds.has(id) && (meta.symbol === 'NQ' || meta.symbol === 'ES') && higherIntraday(tf) &&
    !(meta.marketSource === 'unified' && feedStatus(id, meta.symbol, tf, cursorTs))
  const flowDays = frameFlow ? flowHistoryDays(id, inputs.reset) : frameOrders ? 1 : 0
  const multiDay = archive && tf === '1m' && ['TV_DARKPOOL', 'TV_UWDRIFT', 'TV_UWFLOW'].includes(id)
  const count = flowDays ? 1 + Math.ceil(flowDays * DAY / timeframeSeconds(tf))
    : multiDay ? MINUTES_PER_SESSION * (integer(inputs.days, 2, 5) + 1)
    : chartCount(id, inputs, tf, meta.symbol)
  const htf = id === 'TV_IRWP' ? irwp(inputs) : undefined
  // EOD cần close 16:00 ETH thật, kể cả khi chart RTH không có nến 16:00.
  const walls = archive && tf === '1m' && meta.symbol === 'NQ' &&
    (id === 'TV_ATRAIN' || (id === 'TV_IVWALL' && inputs.mode !== 'live'))
  const days = flowDays || (walls ? 10 : htf?.minutes ?? minuteDays(id, inputs)), daily = htf?.daily ?? dailyCount(id, inputs, at)
  // Delta và mẫu số volume luôn dừng ở cùng phút M1. Grouped trades có clock riêng theo event.
  const current = frameFlow ? { end: closedMinute(cursorTs), rows: Promise.resolve([]) }
    : tf.endsWith('s') && !days && !htf?.weekly ? { end: at, rows: Promise.resolve([]) } : tail(meta, at, fineCursor, read)
  const minuteChart = tf === '1m' && session === 'eth' && (days > 0 || count > 2000)
  const rawDays = Math.max(days, minuteChart ? calendarDays(Math.ceil(count / MINUTES_PER_SESSION)) : 0)
  const rawFrom = frameFlow ? Math.floor(current.end / DAY) * DAY - (flowDays - 1) * DAY : at - rawDays * DAY
  const raw = rawDays ? minutesBetween(meta, rawFrom, current.end, minuteRead) : Promise.resolve([])
  const display = minuteChart ? raw.then(rows => rows.slice(-count))
    : chartWindow(meta, tf, tf.endsWith('s') ? at : current.end, count, session, read)
  const peerName = /^M?NQ/i.test(meta.symbol) ? 'ES' : /^M?ES/i.test(meta.symbol) ? 'NQ' : undefined
  const peer = id === 'TV_SSMT' && meta.symbol !== referenceSymbol ? symbols.find(s => s.symbol === peerName && s.ranges['1m']) : undefined
  const vix = id === 'TV_ER' && meta.symbol !== referenceSymbol ? symbols.find(s => s.symbol === 'VIX' && s.ranges['1m']) : undefined
  const auxiliary = peer ?? vix
  const other = auxiliary ? display.then(async bars => {
    const t = tail(auxiliary, at, fineCursor, read)
    const from = peer ? (bars[0]?.time ?? at - 60) : at - 14 * DAY
    const [past, seconds] = await Promise.all([minutesBetween(auxiliary, from, t.end, minuteRead), t.rows])
    return appendTail(past, seconds, '1m', auxiliary, 'eth')
  }).catch(unavailableDataset) : []
  const [history, minutes, dailyBars, weeks, seconds, otherBars] = await Promise.all([display, raw,
    daily ? read(meta.symbol, '1d', current.end, daily, 'eth') : [],
    htf?.weekly ? read(meta.symbol, '1w', current.end, htf.weekly, 'eth') : [], current.rows, other])
  const bars = tf.endsWith('s') ? history : appendTail(history, seconds, tf, meta, session, count)
  const supplemental: Record<string, unknown> = { cursorTs, session }
  if (meta.localFootprint && (tf === '1m' || frameFlow)) supplemental.localFootprint = true
  if (archive) supplemental.marketSource = meta.marketSource
  supplemental.historyBounds = { chartFrom: bars[0]?.time ?? null, chartLimit: count,
    ...(days ? { minuteFrom: minutes[0]?.time ?? null, minuteCalendarDays: rawDays } : {}),
    ...(peer ? { peerFrom: otherBars[0]?.time ?? null, peerCalendarDayLimit: MAX_MINUTE_DAYS } : {}) }
  if (days) supplemental.minuteBars = appendTail(minutes, seconds, '1m', meta, 'eth')
  if (htf?.weekly) { supplemental.weeklyBars = appendTail(weeks, seconds, '1w', meta, 'eth', htf.weekly); supplemental.weeklySource = 'causal' }
  if (peer) supplemental.peerBars = otherBars
  if (vix) supplemental.vixRows = otherBars.map(b => [b.time, b.openTicks * vix.tickSize, b.highTicks * vix.tickSize, b.lowTicks * vix.tickSize, b.closeTicks * vix.tickSize, b.volume])
  return { bars, dailyBars: dailyBars.filter(b => b.time + 23 * 3600 <= at), supplemental }
}
