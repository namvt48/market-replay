import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'

interface SessionStats { start: number; profile: [number,number,number][]; vwap: number }
interface Snapshot { eth?: SessionStats; rth?: SessionStats; asOf: number; days?: unknown[] }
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
