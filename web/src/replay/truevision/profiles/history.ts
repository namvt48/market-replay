import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'
import { replaySessionStart, sessStart } from './kernel.js'

type Triples = [number, number, number][]
export interface HistoricalState {
  eth?: { start: number; profile: Triples }
  rth?: { start: number; profile: Triples }
  days?: { t: number; prof: Record<string, number> }[]
  ohlc?: number[][]
}
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
function levels(data: unknown): Triples {
  if (!Array.isArray(data) || !data.every(r => Array.isArray(r) && r.length === 3 && r.every(Number.isFinite) && r[1] >= 0 && r[2] >= 0)) throw new Error('Invalid historical [price, bid, ask] profile rows')
  return data as Triples
}

export function footprints(value: unknown, cut: number): Record<string, Triples> | undefined {
  if (value === undefined) return undefined
  if (!record(value)) throw new Error('Expected footprintByTime keyed by Unix minute')
  const result: Record<string, Triples> = Object.create(null)
  for (const [t, rows] of Object.entries(value)) {
    if (!Number.isSafeInteger(+t) || +t % 60 !== 0) throw new Error('Invalid footprint minute')
    if (+t <= cut) result[t] = levels(rows)
  }
  return result
}

export function snapshot(value: unknown, cutoff: number, anchor: number): HistoricalState {
  if (!record(value) || typeof value.asOf !== 'number' || !Number.isFinite(value.asOf) || value.asOf > cutoff) return {}
  const result: HistoricalState = {}
  for (const kind of ['eth', 'rth'] as const) {
    // A closed day's history remains usable, but an older active-session prefix is not current.
    if (Math.floor(value.asOf / 60) !== Math.floor(cutoff / 60)) continue
    const part = value[kind]
    if (record(part) && typeof part.start === 'number' && part.start <= value.asOf && part.start === replaySessionStart(anchor, kind === 'rth')) {
      result[kind] = { start: part.start, profile: levels(part.profile) }
    }
  }
  if (Array.isArray(value.days)) result.days = value.days.flatMap((d: unknown) => {
    if (!record(d) || typeof d.t !== 'number' || d.t >= sessStart(anchor, false) || !record(d.prof)) return []
    if (Object.entries(d.prof).some(([price, vol]) => !Number.isFinite(+price) || typeof vol !== 'number' || !Number.isFinite(vol) || vol < 0)) throw new Error('Invalid historical daily profile')
    return [{ t: d.t, prof: d.prof as Record<string, number> }]
  })
  return result
}

// replay2.sessionStats uses raw bid/ask levels, or the whole missing minute at rounded HLC3.
// This differs from the chart-group fallback, which distributes a displayed candle across its range.
export function sessionFromMinutes(ctx: TVContext, fp: Record<string, Triples> | undefined, cut: number, rth: boolean) {
  const bars = (ctx.supplemental?.minuteBars ?? (ctx.timeframe === '1m' ? ctx.bars : undefined)) as readonly ChartBarTicks[] | undefined
  const start = replaySessionStart(cut, rth), end = Math.min(cut, start + (rth ? 390 : 1380) * 60 - 1)
  if (!bars?.length || bars[0].time > start) return
  const rows = new Map<number, [number, number]>()
  const add = (p: number, b: number, a: number) => {
    const pair = rows.get(p)
    if (pair) { pair[0] += b; pair[1] += a } else rows.set(p, [b, a])
  }
  let expected = start, measured = false, estimated = false
  for (const bar of bars) {
    if (bar.time < start) continue
    if (bar.time > end) break
    if (bar.time !== expected) return // Incomplete tape: retain the explicitly labelled chart-group fallback.
    expected += 60
    const lv = fp?.[bar.time]
    if (lv?.length) { for (const [p,b,a] of lv) add(p,b,a); measured = true }
    else { add(Math.round((bar.highTicks + bar.lowTicks + bar.closeTicks) / 3) * ctx.tickSize, bar.volume / 2, bar.volume / 2); estimated = true }
  }
  if (expected <= end || !rows.size) return
  const raw: Triples = Array.from(rows, ([p,[b,a]]) => [p,b,a])
  const profile: Triples = estimated ? raw.map(([p,b,a]) => [p,Math.round(b),Math.round(a)]) : raw
  const source = [measured && 'bid/ask footprint', estimated && 'HLC3 OHLCV estimate (unmeasured bid/ask split 50:50)'].filter(Boolean).join(' + ')
  return { start, profile, raw, source }
}

export function priceBars(ctx: TVContext) {
  const deltas = ctx.supplemental?.deltaByTime
  const t = ctx.tickSize
  return ctx.bars.map(b => {
    const value = record(deltas) ? deltas[b.time] : undefined
    const delta = typeof value === 'number' && Number.isFinite(value) ? value : undefined
    return { timestamp: b.time * 1000, open: b.openTicks * t, high: b.highTicks * t,
      low: b.lowTicks * t, close: b.closeTicks * t, volume: b.volume, delta }
  })
}

export function minutes(ctx: TVContext, cut: number): number[][] {
  const raw = ctx.supplemental?.minuteBars ?? (ctx.timeframe === '1m' ? ctx.bars : undefined)
  if (!Array.isArray(raw)) return []
  const out: number[][] = [], tick = ctx.tickSize
  for (const b of raw as ChartBarTicks[]) {
    if (b.time > cut) break
    out.push([b.time, b.openTicks * tick, b.highTicks * tick, b.lowTicks * tick, b.closeTicks * tick])
  }
  return out
}
