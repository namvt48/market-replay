import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'
import { sessionFromMinutes } from '../profiles/history'
import { timeframeSeconds } from '../../timeframe'
import { isRTH } from '../technical/clock.js'
import { futuresSessionOpen } from '../feed-clock'
import { closedMinute, flowHistoryDays, footprintIds, profileIds } from './index'

const daySeconds = 86400
const cacheDays = 7
const dayOf = (time: number) => Math.floor(time / daySeconds) * daySeconds
type Cell = [number, number, number]
type Minute = { low: number; high: number; volume: number; delta: number; levels: Cell[] }
type Day = Map<number, Minute>
const days = new Map<string, Promise<Day>>()

function invalid(): never { throw new Error('Invalid FXReplay daily footprint') }

function minute(cells: unknown, tick: number): Minute {
  if (!Array.isArray(cells) || !cells.length) invalid()
  let volume = 0, delta = 0, high = -Infinity
  const low = cells[0]?.[0]
  for (const cell of cells) {
    if (!Array.isArray(cell) || cell.length !== 3) invalid()
    const [price, bid, ask] = cell
    if (!Number.isSafeInteger(price) || price <= high || !Number.isSafeInteger(bid) || !Number.isSafeInteger(ask) ||
        bid < 0 || ask < 0 || bid + ask === 0) invalid()
    volume += bid + ask
    delta += ask - bid
    high = price
    // Chỉ chuyển đổi một lần trên JSON riêng vừa giải mã, giữ biên theo tick nguyên để đối chiếu.
    cell[0] = price * tick
  }
  if (!Number.isSafeInteger(volume)) invalid()
  return { low, high, volume, delta, levels: cells }
}

async function readDay(symbol: string, day: number, tick: number): Promise<Day> {
  const date = new Date(day * 1000).toISOString().slice(0, 10)
  const response = await fetch('/api/v1/flow?symbol=' + encodeURIComponent(symbol) + '&day=' + date, {
    mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(9_000),
  })
  const result: Day = new Map()
  if (response.status === 404) return result
  if (!response.ok) throw new Error('FXReplay ' + symbol + ' ' + date + ': HTTP ' + response.status)
  const rows: unknown = await response.json()
  if (!Array.isArray(rows) || !rows.length || rows.length > 1440) invalid()
  let previous = day - 60
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2) invalid()
    const [time, cells] = row
    if (!Number.isSafeInteger(time) || time % 60 || time <= previous || time >= day + daySeconds) invalid()
    result.set(time, minute(cells, tick))
    previous = time
  }
  return result
}

// Cache cả kết quả 404 trong worker. Đổi bộ dữ liệu cần nạp lại ứng dụng như khi đổi RBR1.
function loadDay(symbol: string, day: number, tick: number) {
  const key = symbol + ':' + day + ':' + tick
  const cached = days.get(key)
  if (cached) days.delete(key)
  else if (days.size >= cacheDays) days.delete(days.keys().next().value!)
  const pending = cached ?? readDay(symbol, day, tick).catch(error => {
    if (days.get(key) === pending) days.delete(key)
    throw error
  })
  days.set(key, pending)
  return pending
}

// Dùng cùng Promise với lần tính thật. Không chờ ngày cũ nếu chuỗi khớp đã dừng ở ngày mới.
export function warmFlowDay(symbol: string, tick: number, time: number): void {
  const day = dayOf(time)
  if (days.has(symbol + ':' + day + ':' + tick)) return
  void loadDay(symbol, day, tick).catch(error => console.warn('Footprint prefetch:', error))
}

function warmAdjacentDay(ctx: TVContext, bars: ChartBarTicks[], last: number, from: number): void {
  if (ctx.supplemental?.marketSource !== 'unified' || last <= 0) return
  const day = dayOf(bars[last].time)
  if (day <= from || bars[0].time >= day) return
  let lo = 0, hi = last
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (bars[mid].time < day) lo = mid + 1
    else hi = mid
  }
  const previous = bars[lo - 1].time
  if (previous >= from) warmFlowDay(ctx.symbol, ctx.tickSize, previous)
}

function traded(row: Minute, price: number, tick: number) {
  if (price === row.low || price === row.high) return true
  const target = price * tick
  let lo = 0, hi = row.levels.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (row.levels[mid][0] < target) lo = mid + 1
    else hi = mid
  }
  return row.levels[lo]?.[0] === target
}

function matched(bar: ChartBarTicks, tick: number, row?: Minute): row is Minute {
  return !!row && row.low === bar.lowTicks && row.high === bar.highTicks && row.volume === bar.volume &&
    traded(row, bar.openTicks, tick) && traded(row, bar.closeTicks, tick)
}

type Local = { context: TVContext; data: Record<string, unknown> }

// Khoảng nghỉ định kỳ không phải mất dữ liệu. Không đoán giờ đóng sớm của một ngày lễ.
function tradingGap(from: number, end: number, rth: boolean) {
  for (let t = from; t < end; t += 60) {
    if (rth ? isRTH(t) : futuresSessionOpen(t) !== undefined) return true
  }
  return false
}

async function frameFlow(id: string, ctx: TVContext, minutes: ChartBarTicks[], cut: number, from: number): Promise<Local | undefined> {
  const span = timeframeSeconds(ctx.timeframe), rth = ctx.supplemental?.session === 'rth'
  const last = ctx.bars.findLastIndex(b => b.time <= cut)
  let j = minutes.findLastIndex(b => b.time <= cut)
  if (last < 0 || j < 0 || minutes[j].time !== cut || cut >= ctx.bars[last].time + span) return
  warmAdjacentDay(ctx, minutes, j, from)
  const deltaByTime: Record<number, number> = Object.create(null)
  const footprintByTime: Record<number, Cell[]> | undefined = id === 'DC_STATS' && ctx.inputs.ratio === true ? Object.create(null) : undefined
  let first = last + 1, count = 0, day = -1, rows: Day | undefined, next = cut + 60
  frames: for (let i = last; i >= 0; --i) {
    const bar = ctx.bars[i], end = Math.min(cut + 60, bar.time + span)
    if (bar.time < from || end > next || tradingGap(end, next, rth)) break
    while (j >= 0 && minutes[j].time >= end) --j
    let delta = 0, expected = end, n = 0, volume = 0, high = -Infinity, low = Infinity, open: number | undefined
    while (j >= 0 && minutes[j].time >= bar.time) {
      const m = minutes[j--]
      if (rth && !isRTH(m.time)) continue
      if (!n && bar.closeTicks !== m.closeTicks) break frames
      if (m.time >= expected || tradingGap(m.time + 60, expected, rth)) break frames
      if (day !== dayOf(m.time)) {
        day = dayOf(m.time)
        rows = await loadDay(ctx.symbol, day, ctx.tickSize)
      }
      const row = rows?.get(m.time)
      if (!matched(m, ctx.tickSize, row)) break frames
      expected = m.time
      n++
      volume += m.volume
      high = Math.max(high, m.highTicks)
      low = Math.min(low, m.lowTicks)
      open = m.openTicks
      delta += row.delta
      if (footprintByTime) footprintByTime[m.time] = row.levels
    }
    // Chỉ công bố delta nếu cả chuỗi M1 đã khớp và tổng hợp lại đúng OHLCV của nến chart.
    if (!n || tradingGap(bar.time, expected, rth) || bar.openTicks !== open || bar.volume !== volume ||
        bar.highTicks !== high || bar.lowTicks !== low) break
    deltaByTime[bar.time] = delta
    count += n
    first = i
    next = bar.time
  }
  if (!count) return
  const bars = first || last + 1 < ctx.bars.length ? ctx.bars.slice(first, last + 1) : ctx.bars
  // Có thể gặp gap giữa nến cũ khi quét ngược. Không chuyển cả phần ladder dở sang canvas.
  if (footprintByTime && first > 0) {
    for (let t = ctx.bars[first - 1].time; t < Math.min(bars[0].time, ctx.bars[first - 1].time + span); t += 60) {
      delete footprintByTime[t]
    }
  }
  const data = { deltaByTime, footprintByTime, flowMinute: cut, feedNote: historyNote(ctx, count) }
  return { context: { ...ctx, bars }, data }
}

function historyNote(ctx: TVContext, count: number) {
  const source = ctx.supplemental?.marketSource
  const provider = source === 'trtrade' ? 'trtrade' : source === 'unified' ? 'Unified' : 'FXReplay'
  return provider + ' · local M1 · partial history (' + count + ' matched)'
}

export async function localFlow(id: string, ctx: TVContext, at: number): Promise<Local | undefined> {
  const cut = closedMinute(at)
  const plan = id === 'TV_OFPLAN' || id === 'TV_PLAN' || id === 'DC_CONFL'
  const mixed = plan || profileIds.has(id)
  const minutes = ctx.supplemental?.minuteBars as ChartBarTicks[] | undefined
  const from = dayOf(cut) - (flowHistoryDays(id, ctx.inputs.reset) - 1) * daySeconds
  if (ctx.timeframe !== '1m') return minutes?.length ? frameFlow(id, ctx, minutes, cut, from) : undefined
  const bars = plan && minutes?.length ? minutes : ctx.bars
  const last = bars.findLastIndex(b => b.time <= cut)
  if (last < 0 || !ctx.bars.length) return
  warmAdjacentDay(ctx, bars, last, from)
  const levels = mixed || footprintIds.has(id) || (id === 'DC_STATS' && ctx.inputs.ratio === true)
  const footprintByTime: Record<number, Cell[]> = Object.create(null)
  const deltaByTime: Record<number, number> = Object.create(null)
  let first = last + 1, count = 0, day = -1, rows: Day | undefined
  for (let i = last; i >= 0 && bars[i].time >= from; i--) {
    const bar = bars[i]
    if (!mixed && tradingGap(bar.time + 60, i === last ? cut + 60 : bars[i + 1].time, ctx.supplemental?.session === 'rth')) break
    if (day !== dayOf(bar.time)) {
      day = dayOf(bar.time)
      rows = await loadDay(ctx.symbol, day, ctx.tickSize)
    }
    const row = rows?.get(bar.time)
    if (!matched(bar, ctx.tickSize, row)) {
      // Không nối CVD qua khoảng thiếu; VP và Plan có thể dùng OHLCV nếu ghi rõ nguồn.
      if (!mixed) break
      continue
    }
    first = i
    count++
    deltaByTime[bar.time] = row.delta
    if (levels) footprintByTime[bar.time] = row.levels
  }
  if (!count) return
  const context = mixed ? ctx : { ...ctx, bars: first || last + 1 < bars.length ? bars.slice(first, last + 1) : bars }
  const note = historyNote(ctx, count)
  const data: Record<string, unknown> = { feedNote: id === 'TV_OFPLAN' && count < bars.length ? note + ' + OHLCV estimate' : note }
  if (levels) data.footprintByTime = footprintByTime
  if (!plan) data.deltaByTime = deltaByTime
  if (!mixed || id === 'TV_PLAN') data.flowMinute = bars[last].time
  if (plan) data.localProfileFrom = bars[first].time
  if (id === 'TV_MAXLV' && ctx.inputs.mode === 'session') {
    const session = sessionFromMinutes(context, footprintByTime, cut, ctx.supplemental?.session === 'rth')
    if (session) data.sessionProfile = session.profile
  }
  return { context, data }
}
