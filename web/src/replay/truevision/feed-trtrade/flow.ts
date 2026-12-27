import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'
import { timeframeSeconds } from '../../timeframe'
import { closedMinute, higherIntraday } from '../feed-flow'
import { sessStart } from '../flow/format.js'
import { nyDay } from '../options/archive'
import { isRTH } from '../technical/clock.js'
import { futuresSessionOpen } from '../feed-clock'
import { archiveKey } from './coverage'
import { readArchive, type Snapshot } from './read'

type Kind = 'big' | 'ticks' | 'heat'
type Event = [number, ...unknown[]]
const normalized = new WeakMap<Snapshot[], Event[][]>()
const quantity = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

function validBook(levels: unknown, tick: number, direction: number): levels is [number, number][] {
  if (!Array.isArray(levels) || levels.length > 256) return false
  let previous = -Infinity
  for (const level of levels) {
    if (!Array.isArray(level) || level.length !== 2 || !Number.isFinite(level[0]) ||
        !quantity(level[0] / tick) || !quantity(level[1]) || level[0] * direction <= previous) return false
    previous = level[0] * direction
  }
  return true
}

function validEvent(row: unknown, kind: Kind, tick: number): row is Event {
  if (!Array.isArray(row) || !Number.isFinite(row[0])) return false
  if (kind === 'heat') {
    const [, bids, asks] = row
    return row.length === 3 && validBook(bids, tick, -1) && validBook(asks, tick, 1) &&
      (bids.length || asks.length) > 0 && (!bids.length || !asks.length || bids[0][0] < asks[0][0])
  }
  if (!Number.isFinite(row[1]) || !quantity(row[1] / tick) || !quantity(row[2]) || (row[3] !== 0 && row[3] !== 1)) return false
  if (kind === 'ticks') return row.length === 4
  // Nhóm đã hoàn tất: [5] là slippage theo tick, không phải thời lượng để cộng vào [0].
  return row.length === 8 && quantity(row[4]) && row[4] <= row[2] && Number.isSafeInteger(row[5]) && row[5] >= 0 &&
    Number.isFinite(row[6]) && quantity(row[6] / tick) && Number.isFinite(row[7]) && quantity(row[7] / tick)
}

// Một timestamp có thể chứa nhiều lần khớp giống hệt nhau. Ưu tiên thứ tự của
// buffer đầy đủ hơn tại timestamp đó; chỉ bổ sung số lần vượt trội từ buffer kia.
function mergeFills(a: Event[], b: Event[]) {
  const full = a.length >= b.length ? a : b, rest = full === a ? b : a
  const counts = new Map<string, number>()
  for (const row of full) {
    const key = JSON.stringify(row)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const row of rest) {
    const key = JSON.stringify(row), left = counts.get(key) ?? 0
    if (left) counts.set(key, left - 1)
    else full.push(row)
  }
  return full
}

async function dayEvents(ctx: TVContext, kind: Kind, day: string) {
  const snapshots = await readArchive(ctx.symbol, kind, day)
  const cached = normalized.get(snapshots)
  if (cached) return cached
  const batches: Event[][] = []
  for (const { data } of snapshots) {
    if (!Array.isArray(data)) throw Error('Invalid trtrade ' + kind + ' archive')
    let sorted = true, last = -Infinity
    for (const row of data) {
      if (!validEvent(row, kind, ctx.tickSize)) throw Error('Invalid trtrade ' + kind + ' row')
      if (row[0] < last) sorted = false
      last = row[0]
    }
    if (!data.length) continue
    const rows: Event[] = sorted ? data : data.slice().sort((a, b) => a[0] - b[0])
    if (nyDay(rows[0][0]) !== day || nyDay(rows.at(-1)![0]) !== day) throw Error('Invalid trtrade ' + kind + ' day')
    batches.push(rows)
  }
  // Export chuẩn đã ghép toàn bộ nhóm cùng timestamp trước khi chia file.
  // Giữ nguyên từng mảng để không dựng Map cho hàng trăm nghìn tick độc lập.
  const overlapping = batches.some((batch,i) => i > 0 && batches[i-1].at(-1)![0] >= batch[0][0])
  const rows = overlapping ? [mergeBuffers(batches)] : batches
  normalized.set(snapshots, rows)
  return rows
}

function mergeBuffers(batches: Event[][]) {
  const groups = new Map<number, Event[]>()
  for (const rows of batches) {
    for (let i = 0; i < rows.length;) {
      const time = rows[i][0], start = i++
      while (i < rows.length && rows[i][0] === time) i++
      const prior = groups.get(time), batch = rows.slice(start, i)
      groups.set(time, prior ? mergeFills(prior, batch) : batch)
    }
  }
  const result: Event[] = []
  for (const t of [...groups.keys()].sort((a, b) => a - b)) {
    for (const row of groups.get(t)!) result.push(row)
  }
  return result
}

// Không đưa phút cắt dở hoặc sai side vào cực trị của cumulative delta hay COT.
function reconciled(bar: ChartBarTicks, rows: Event[], start: number, end: number, tick: number, delta: unknown) {
  if (!Number.isSafeInteger(delta) || rows[start][1] !== bar.openTicks * tick || rows[end - 1][1] !== bar.closeTicks * tick) return false
  let volume = 0, net = 0, low = Infinity, high = -Infinity
  for (let i = start; i < end; i++) {
    const [, price, size, buy] = rows[i] as [number, number, number, number]
    volume += size
    net += buy ? size : -size
    low = Math.min(low, price)
    high = Math.max(high, price)
  }
  return volume === bar.volume && net === delta && low === bar.lowTicks * tick && high === bar.highTicks * tick
}

function project(batches: Event[][], bars: ChartBarTicks[], from: number, through: number, tick: number,
  deltas: Record<number, unknown> | undefined, result: Event[]) {
  let part = 0
  while (part < batches.length && batches[part].at(-1)![0] < from) part++
  if (part === batches.length) return
  let i = 0, hi = batches[part].length
  while (i < hi) {
    const m = (i + hi) >>> 1
    if (batches[part][m][0] < from) i = m + 1
    else hi = m
  }
  // Một phút có thể trải qua nhiều phần. Chỉ kiểm tra OHLCV sau khi ghép xong.
  for (const bar of bars) {
    if (part === batches.length || bar.time > through) break
    if (bar.time < from) continue
    const start = result.length
    while (part < batches.length) {
      const rows = batches[part]
      while (i < rows.length && rows[i][0] < bar.time) i++
      while (i < rows.length && rows[i][0] < bar.time + 60 && rows[i][0] <= through) result.push(rows[i++])
      if (i < rows.length) break
      part++
      i = 0
    }
    if (deltas && start !== result.length && !reconciled(bar,result,start,result.length,tick,deltas[bar.time])) result.length = start
  }
}

// Chỉ giữ phút có cả OHLC và nến đích. idxOf trên canvas sẽ gán lệnh trong gap cho nến trước.
function chartMinutes(ctx: TVContext, from: number, through: number) {
  const minutes = ctx.supplemental?.minuteBars as ChartBarTicks[] | undefined
  if (!minutes?.length) return []
  const span = timeframeSeconds(ctx.timeframe), bars = ctx.bars
  let i = 0
  const result: ChartBarTicks[] = []
  for (const minute of minutes) {
    if (minute.time > through) break
    if (minute.time < from) continue
    while (i + 1 < bars.length && bars[i + 1].time <= minute.time) ++i
    if (minute.time < bars[i].time + span) result.push(minute)
  }
  return result
}

export async function trtradeFlow(id: string, ctx: TVContext): Promise<Record<string, unknown> | undefined> {
  const s = ctx.supplemental, at = s?.cursorTs
  if (!s || !ctx.bars.length || typeof at !== 'number' || !Number.isFinite(at)) return
  const adjunct = id === 'DC_CDCANDLE' || (id === 'DC_STATS' && ctx.inputs.cot === true)
  const key = archiveKey(adjunct ? 'TV_TAPE' : id, ctx.symbol), kind = key?.kind
  if (!key || (kind !== 'ticks' && kind !== 'big' && kind !== 'heat')) return
  const rth = s.session === 'rth', open = rth ? sessStart(at, true) : futuresSessionOpen(at)
  if (open === undefined || (rth && !isRTH(at))) return
  const minute = adjunct ? closedMinute(at) : Math.floor(at / 60) * 60
  const higher = ctx.timeframe !== '1m'
  if (higher && (kind !== 'big' || !higherIntraday(ctx.timeframe))) return
  const from = Math.max(ctx.bars[0].time, open)
  const bars = higher ? chartMinutes(ctx, from, minute) : ctx.bars
  if (bars.at(-1)?.time !== minute) return
  const deltas = adjunct ? s.deltaByTime as Record<number, unknown> | undefined : undefined
  if (adjunct && (!deltas || s.flowMinute !== minute)) return
  if (from > minute) return
  // M1 trtrade đóng ở :59, còn footprint đã được localFlow chốt tại :55.
  const closed = adjunct || at % 60 === 59
  const through = closed ? minute + 60 - 1e-6 : at
  const first = nyDay(from), last = nyDay(minute)
  const dates = first === last ? [first] : [first, last]
  const days = await Promise.all(dates.map(day => dayEvents(ctx, kind, day)))
  const events: Event[] = []
  for (const batches of days) project(batches, bars, from, through, ctx.tickSize, deltas, events)
  if (!events.length || (!adjunct && kind !== 'big' && events.at(-1)![0] < minute)) return
  const label = adjunct ? 'OHLCV + delta matched prints only' : key.label
  return { [kind === 'ticks' ? 'prints' : kind]: events, ...(closed && { flowMinute: minute }),
    ...(higher && { minuteBars: bars }), feedNote: 'trtrade · ' + label + ' · partial session' }
}
