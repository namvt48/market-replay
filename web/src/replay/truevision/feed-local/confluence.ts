import type { TVContext } from '../contract'
import { projectStrikes } from '../options/project-levels.js'
import { projectedGex, type Estimate } from '../options/estimated'
import * as local from './index'
import * as recorded from '../feed-options'

type ReadModel = Pick<typeof local,'feedStatus'|'loadFeed'>

// Tách khỏi nguồn chính: có options không có nghĩa là có grouped trades hoặc profile.
export async function withEstimates(id: string, ctx: TVContext, api: ReadModel = local): Promise<TVContext> {
  const s = ctx.supplemental, at = Number(s?.cursorTs)
  if (ctx.symbol !== 'NQ' || ctx.timeframe !== '1m' || !s || !ctx.bars.length) return ctx
  if (id === 'TV_OFPLAN' && ctx.inputs.historicalGex === true) {
    const data = await api.loadFeed('TV_LEVELS','NQ','1m',at,ctx.bars[0].time)
    const anchor = data && ctx.bars.findLast(b=>b.time === data.projectionMinute)
    if (!anchor || !data?.modelFrame) return ctx
    const historicalGex = projectedGex(data.modelFrame as Estimate,Number(data.modelSpot),anchor.closeTicks*ctx.tickSize)
    return {...ctx,supplemental:{...s,historicalGex}}
  }
  if (id !== 'TV_BIG3' || !Array.isArray(s.big) || !s.big.length || s.recordedOptionLevels) return ctx
  const levels = await eventLevels(ctx,s.big,at,api)
  if (!levels.size) return ctx
  const feedNote = [s.feedNote,'TradingKB · QQQ 0DTE estimate at trade time'].filter(Boolean).join(' · ')
  return {...ctx,supplemental:{...s,eventLevels:levels,feedNote}}
}

async function eventLevels(ctx: TVContext, orders: number[][], at: number, api: ReadModel) {
  const levels = new Map<number,[number,string][]>()
  let previous = -1
  for (const [ts] of orders) {
    // Một giao dịch lúc :59 không được thấy giá đóng của chính phút đó.
    const minute = Math.floor(ts/60)*60
    if (previous === minute || ts>at || minute<ctx.bars[0].time) continue
    previous = minute
    if (minute%300 === 0 || !api.feedStatus('TV_LEVELS','NQ','1m',minute) ||
        recorded.feedStatus('TV_LEVELS','NQ','1m',minute)) continue
    const data = await api.loadFeed('TV_LEVELS','NQ','1m',minute,ctx.bars[0].time)
    const frame = data?.modelFrame as Estimate | undefined
    if (!frame || frame.time!==Math.floor(minute/300)*300 || data?.projectionMinute!==minute-60) continue
    const anchor = ctx.bars.findLast(b=>b.time===minute-60)
    if (!anchor) continue
    const projected = projectStrikes(frame.strikes,'QQQ',data.modelSpot,anchor.closeTicks*ctx.tickSize)
    if (projected.length) levels.set(minute,projected.map(l=>[l.y,'QQQ 0DTE '+l.name]))
  }
  return levels
}
