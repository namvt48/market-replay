import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'
import {nyMinute} from './clock.js'

/** replay2.js sessionStats: distinct from the user-configurable plotted TV_VWAP. */
export function sessionVwap(ctx:TVContext):string {
  const recorded=ctx.supplemental?.flowSessionVwap
  if(typeof recorded==='number' && Number.isFinite(recorded))return recorded.toFixed(2)
  const rth=ctx.supplemental?.session==='rth', cut=Number(ctx.supplemental?.cursorTs??ctx.bars.at(-1)?.time)
  const rows=ctx.supplemental?.minuteBars as ChartBarTicks[]|undefined ?? (ctx.timeframe==='1m'?ctx.bars:undefined)
  if(!rows?.length||!Number.isFinite(cut))return 'Session VWAP: minute history unavailable'
  const last=rows.findLast(b=>b.time<=cut);if(!last)return '—'
  const {m}=nyMinute(last.time),hour=rth?570:1080,minute=last.time-last.time%60
  let start=minute-(m-hour+1440)%1440*60
  if(rth)while([0,6].includes(nyMinute(start).wd))start-=86400
  // Crossing the DST weekend can put a previous-weekday estimate an hour off.
  start+=(hour-nyMinute(start).m)*60
  const end=start+(rth?6.5:23)*3600,fp=ctx.supplemental?.footprintByTime as Record<string,[number,number,number][]>|undefined
  let pv=0,qty=0
  for(let i=rows.length-1;i>=0;i--){const b=rows[i];if(b.time<start)break;if(b.time>=end||b.time>cut)continue
    const levels=fp?.[b.time]
    if(levels?.length){for(const [p,bid,ask] of levels){if(![p,bid,ask].every(Number.isFinite)||bid<0||ask<0)throw Error('Invalid historical footprint row');pv+=p*(bid+ask);qty+=bid+ask}}
    else {pv+=Math.round((b.highTicks+b.lowTicks+b.closeTicks)/3)*ctx.tickSize*b.volume;qty+=b.volume}
  }
  return qty?(pv/qty).toFixed(2):'—'
}
