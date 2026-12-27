import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'
import { timeframeSeconds } from '../../timeframe'
import { isRTH } from '../technical/clock.js'

interface SessionStats { start: number; profile: [number,number,number][]; vwap: number }
interface Snapshot { eth?: SessionStats; rth?: SessionStats; asOf: number; days?: unknown[] }
// Big Trades: khớp lệnh theo phút, chỉ gộp OHLCV để đặt đúng nến trên trục chart.
function groupedOrders(ctx: TVContext, source: ChartBarTicks[], cut: number): TVContext {
  const span = timeframeSeconds(ctx.timeframe), s = ctx.supplemental!, rth = s.session === 'rth'
  const bars: ChartBarTicks[] = [], minutes: ChartBarTicks[] = []
  let j = 0
  for (const bar of ctx.bars) {
    if (bar.time > cut) break
    while (j < source.length && source[j].time < bar.time) ++j
    const start = minutes.length, end = Math.min(cut + 60, bar.time + span)
    let highTicks = -Infinity, lowTicks = Infinity, volume = 0
    while (j < source.length && source[j].time < end) {
      const m = source[j++]
      if (rth && !isRTH(m.time)) continue
      minutes.push(m)
      highTicks = Math.max(highTicks, m.highTicks)
      lowTicks = Math.min(lowTicks, m.lowTicks)
      volume += m.volume
    }
    if (minutes.length > start) bars.push({ time: bar.time, openTicks: minutes[start].openTicks,
      closeTicks: minutes.at(-1)!.closeTicks, highTicks, lowTicks, volume })
  }
  let k = 0
  const big = (s.big as number[][]).filter(([ts]) => {
    while (k < minutes.length && minutes[k].time + 60 <= ts) ++k
    return k < minutes.length && minutes[k].time <= ts
  })
  return { ...ctx, bars, supplemental: { ...s, big, minuteBars: minutes,
    feedNote: s.feedNote + ' · grouped trades on recorded M1 · chart timestamps only' } }
}

/** Chart OHLCV is never modified. Only this indicator receives source candles on the local time axis. */
export function alignFeedContext(id: string, ctx: TVContext): TVContext {
  const s=ctx.supplemental
  if (!s || typeof s.flowMinute!=='number') return ctx
  const notes=[String(s.feedNote)], snapshot=s.profileSnapshot as Snapshot|undefined, chosen=s.session==='rth'?'rth':'eth'
  const session=snapshot?.[chosen]
  if (id==='TV_VWAP') {
    const native=s.flowVwap as Partial<Record<'eth'|'rth',number>> | undefined
    const v=native?.[chosen] ?? session?.vwap
    return {...ctx,supplemental:{...s,flowSessionVwap:v,feedNote:v==null?'Local plotted VWAP and session estimate · recorded session incomplete':`Local plotted VWAP · TrueVision ${chosen.toUpperCase()} session statistic through closed minute`}}
  }
  const source=s.flowSourceBars as ChartBarTicks[]
  if (ctx.timeframe !== '1m' && Array.isArray(s.big)) return groupedOrders(ctx, source, s.flowMinute)
  const bars:ChartBarTicks[]=[];let j=0,reset=false,different=false,skipped=0
  for (const b of ctx.bars) {
    if(b.time>s.flowMinute)break
    while(j<source.length && source[j].time<b.time){skipped++;j++}
    const r=source[j]
    if(!r || b.time!==r.time){bars.length=0;reset=true;continue}
    if(b.volume!==r.volume || b.closeTicks!==r.closeTicks || b.openTicks!==r.openTicks || b.highTicks!==r.highTicks || b.lowTicks!==r.lowTicks)different=true
    bars.push(r);j++
  }
  if(different) notes.push('study uses recorded OHLCV where chart feed differs')
  if(reset || skipped || bars.length) notes.push(`warm-up from ${bars[0]?new Date(bars[0].time*1000).toISOString().slice(0,16)+'Z':'no aligned bar'}${reset?' (reset at coverage boundary)':skipped?' (chart timestamps only)':''}`)
  const profileSnapshot=s.days ? {...snapshot,asOf:s.flowMinute,days:s.days} : snapshot
  return {...ctx,bars,supplemental:{...s,minuteBars:s.flowMinuteBars??bars,profileSnapshot,sessionProfile:session?.profile,feedNote:notes.join(' · ')}}
}
