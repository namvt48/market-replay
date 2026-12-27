import type { IndicatorPlotLegend, IndicatorRunResult } from '../../../api/types'
import { plotLegendAt } from '../../plot-legend'
import { timeframeSeconds } from '../../timeframe'
import type { TVContext } from '../contract'
import { nyDay, nyEpoch, type OptionArchive, type OptionDay, type Surface } from './archive'
import type { Settings } from './settings'
import { paneCalcs } from './pane-calcs.js'

export type Minute = [number, number, number | null, number | null, number, number]
export type Slice = [number, Surface]
export function datedSlices(day: OptionDay, cutoff: number): Slice[] {
  return (day.surface?.slices ?? []).map(([hm, rows]): Slice => [nyEpoch(day.date, hm), rows])
    .filter(([t]) => t <= cutoff).sort((a, b) => a[0] - b[0])
}
const totals = new WeakMap<Surface, readonly [number | null, number | null]>()
function exposure(snap: Surface) {
  let cached = totals.get(snap)
  if (!cached) {
    let gamma: number | null = null, delta: number | null = null
    for (const row of Object.values(snap)) {
      if (row[0] != null) gamma = (gamma ?? 0) + row[0]
      if (row[3] != null) delta = (delta ?? 0) + row[3]
    }
    cached = [gamma == null ? null : gamma / 1000, delta == null ? null : delta / 1000]
    totals.set(snap, cached)
  }
  return cached
}
export function minutes(day: OptionDay, cutoff: number, slices: Slice[]): Minute[] {
  const tl = day.timeline
  if (tl?.data.length) {
    const [time, spot, g, d, c, p] = ['ts', 'spot', 'gex', 'dex', 'call_prem', 'put_prem'].map(k => tl.fields.indexOf(k))
    return tl.data.flatMap(r => {
      if (typeof r[time] !== 'string') return []
      const t = nyEpoch(day.date, String(r[time]))
      const value = (i: number, units = 1) => typeof r[i] === 'number' ? Number(r[i]) / units : NaN
      return t <= cutoff ? [[t, value(spot), typeof r[g] === 'number' ? value(g, 1e9) : null,
        typeof r[d] === 'number' ? value(d, 1e9) : null, value(c, 1e6), value(p, 1e6)] as Minute] : []
    }).sort((a, b) => a[0] - b[0])
  }
  if (!day.tape?.length) return []
  let j = -1
  return [...(day.tape ?? [])].sort(([a], [b]) => a.localeCompare(b)).flatMap(([hm, spot, c, p]) => {
    const t = nyEpoch(day.date, hm)
    if (t > cutoff) return []
    while (j + 1 < slices.length && slices[j + 1][0] <= t) j++
    const sums = j < 0 ? undefined : exposure(slices[j][1])
    return [[t, spot, sums?.[0] ?? null, sums?.[1] ?? null, c / 1e6, p / 1e6] as Minute]
  })
}
export const paneIDs = new Set(['TV_NETGEX', 'TV_PREMFLOW', 'TV_NETDRIFT', 'TV_UWFLOW', 'TV_UWDRIFT'])
type Bar = { timestamp: number }
function calculateDay(id: string, day: OptionDay, bars: Bar[], opts: Settings, until: number, span: number, ticker: string, nextOpen: number | undefined, trtrade: boolean) {
  let rows: (number | null)[][]
  const surfaceOnly = id === 'TV_NETGEX' && !day.timeline?.data.length && !day.tape?.length
  if (id.startsWith('TV_UW')) {
    if (ticker === 'GLD') return []
    let calls = 0, puts = 0, delta = 0
    rows = (day.signed ?? []).filter(([t]) => t <= until && nyDay(t) === day.date).sort((a, b) => a[0] - b[0]).map(([t, c, p, d]) => {
      calls += c; puts += p; delta += d
      return [t, calls / 1e6, puts / 1e6, delta, (c - p) / 1e6]
    })
  } else {
    const slices = datedSlices(day, until)
    // Net GEX chỉ cần surface. Không tạo spot hay premium giả khi thiếu tape.
    if (surfaceOnly) {
      // Không kéo snapshot qua khoảng trống chỉ vì đã có một lát cắt mới ở phía sau.
      const byTime = new Map(slices)
      rows = bars.map(b => {
        const t = b.timestamp / 1000, snap = byTime.get(t)
        return snap ? [t, null, ...exposure(snap)] : [t, null, null, null]
      })
    } else rows = minutes(day, until, slices)
  }
  if (!rows.length) return []
  const exactTape = trtrade && day.tape && (id === 'TV_PREMFLOW' || id === 'TV_NETDRIFT') && span === 60
  const calculations = paneCalcs({ optsOf: () => opts, nyDay, optTimeline: () => rows, uwfRows: () => rows,
    // UW dùng bar kế tiếp trên chart để kiểm tra độ cũ, kể cả qua đêm.
    barEnd: (list: Bar[], i: number) => surfaceOnly || exactTape ? list[i].timestamp / 1000
      : ((list[i + 1]?.timestamp ?? nextOpen ?? (list[i].timestamp + span * 1000)) / 1000) - 1 })
  const result = calculations[id](bars) as Record<string, number>[]
  if (!exactTape) return result
  // Không gán thay đổi của nhiều phút cho một nến sau gap, hay tạo số 0 tại đầu tape.
  const stamps = new Set(rows.map(r => r[0]))
  return result.map((values,i) => {
    const t = bars[i].timestamp / 1000
    return stamps.has(t) && (id !== 'TV_PREMFLOW' || stamps.has(t - 60)) ? values : {}
  })
}
function plotColor(id: string, key: string, value: number, o: Settings) {
  if (key === 'gex') return '#f5a623'
  if (key === 'dex') return '#5b8def'
  if (key === 'calls') return '#22ab94'
  if (key === 'puts') return '#f23645'
  if (key === 'cum') return '#e6e9ef'
  const c = String(value >= 0 ? o.callColor ?? o.upColor : o.putColor ?? o.downColor)
  const alpha = id === 'TV_NETDRIFT' ? .55 : id === 'TV_UWFLOW' ? .85 : id === 'TV_UWDRIFT' ? .35 : .8
  return c.slice(0,7) + Math.round(255 * alpha * (c.length === 9 ? parseInt(c.slice(-2), 16) / 255 : 1)).toString(16).padStart(2, '0')
}
const paneLegends: Record<string, IndicatorPlotLegend> = {
  TV_NETGEX: {precision:2, fields:[{key:'gex',title:'GEX $B:'},{key:'dex',title:'DEX $B:'}]},
  TV_PREMFLOW: {precision:1, fields:[{key:'net',title:'Net $M:'},{key:'cum',title:'Cum $M:'}]},
  TV_NETDRIFT: {precision:1, fields:[{key:'net',title:'Calls − puts $M:'},{key:'calls',title:'Calls $M:'},{key:'puts',title:'Puts $M:'}]},
}

export function runPane(id: string, ctx: TVContext, opts: Settings, archive: OptionArchive, cutoff: number): IndicatorRunResult {
  const byDay = new Map<string, Bar[]>(), span = timeframeSeconds(ctx.timeframe)
  for (const b of ctx.bars) {
    if (b.time > cutoff) break
    const key = nyDay(b.time), list = byDay.get(key)
    const bar = { timestamp: b.time * 1000 }
    if (list) list.push(bar); else byDay.set(key, [bar])
  }
  const signed = id.startsWith('TV_UW'), dates = [...byDay.keys()]
  const want = signed ? dates.filter(d => new Date(d + 'T12:00Z').getUTCDay() % 6).slice(-Number(opts.days)) : dates
  const archiveDays = new Map(archive.days.map(d => [d.date, d])), plots: IndicatorRunResult['plots'] = []
  for (const date of want) {
    const day = archiveDays.get(date); if (!day) continue
    const nextOpen = signed ? byDay.get(dates[dates.indexOf(date) + 1])?.[0].timestamp : undefined
    const bars = byDay.get(date)!
    const data = calculateDay(id, day, bars, opts, cutoff, span, archive.ticker, nextOpen, ctx.supplemental?.marketSource === 'trtrade')
    const prev = new Map<string, number>()
    for (const [i, row] of data.entries()) for (const [key, value] of Object.entries(row)) {
      if (!Number.isFinite(value)) continue
      const point = { key, value, time: bars[i].timestamp / 1000, kind: key === 'net' ? 'histogram' as const : 'line' as const,
        color: plotColor(id, key, value, opts), breakBefore: prev.get(key) !== i - 1 }
      plots.push(point); prev.set(key, i)
    }
  }
  const template = paneLegends[id]
  const plotLegend = id === 'TV_NETGEX' && opts.dex && Number(opts.dexScale) > 1
    ? {...template, fields:template.fields.map(f=>f.key==='dex' ? {...f,title:`DEX $B ÷${opts.dexScale}:`} : f)} : template
  const legend = plotLegend ? plotLegendAt(plotLegend, plots, ctx.bars.at(-1)?.time)
    : archive.ticker === 'GLD' ? 'QQQ / SPY, or NQ / ES'
    : `${archive.ticker} options · ${id === 'TV_UWDRIFT' ? 'net of buys and sells' : 'calls − puts bought per bar'}`
  return { plots, draws: [], onMainPanel: false, legend, plotLegend }
}
