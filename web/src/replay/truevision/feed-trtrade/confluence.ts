import type { TVContext } from '../contract'
import { closedMinute } from '../feed-flow'
import { archiveFor, nyDay, nyEpoch, type OptionDay } from '../options/archive'
import { pxgWalls } from '../options/drawing-math.js'
import { namedStrikes, projectStrikes } from '../options/project-levels.js'
import { trtradeOptions } from './options'

// Không lấy spot ở cuối chart để chiếu ngược các lệnh trước đó. Mỗi điểm
// tham chiếu cần đủ ba quan sát trong cùng phút: surface, ETF spot và NQ close.
function projections(ctx: TVContext, day: OptionDay, wanted: Set<number>) {
  const frames = new Map<number, { ratio: number; list: { p: number; name: string; pts: number }[] }>()
  const spots = new Map(day.surface?.spot)
  const closes = new Map<number, number>()
  for (const bar of ctx.bars) if (wanted.has(bar.time)) closes.set(bar.time, bar.closeTicks * ctx.tickSize)
  for (const [hm, surface] of day.surface?.slices ?? []) {
    const t = nyEpoch(day.date, hm), close = closes.get(t), spot = spots.get(hm)
    if (!close || !spot) continue
    const { gc, gp, flip } = pxgWalls(surface, spot)
    const strikes = namedStrikes({ gc, gp, flip })
    const list = projectStrikes(strikes, 'QQQ', spot, close).map(row => ({ p: row.y, name: row.name, pts: 1 }))
    if (list.length) frames.set(t, { list, ratio: close / spot })
  }
  return frames
}

export async function trtradeConfluence(id: string, ctx: TVContext): Promise<TVContext> {
  const s = ctx.supplemental, at = Number(s?.cursorTs)
  if (ctx.symbol !== 'NQ' || !ctx.bars.length || !s) return ctx
  const minutes = ctx.timeframe === '1m' ? ctx.bars : s.minuteBars as TVContext['bars'] | undefined
  if (!minutes?.length || (ctx.timeframe !== '1m' && id !== 'TV_BIG3')) return ctx
  const source: TVContext = minutes === ctx.bars ? ctx : { ...ctx, timeframe: '1m', bars: minutes }
  const plan = id === 'TV_OFPLAN' && ctx.inputs.historicalGex === true
  if (!plan && (id !== 'TV_BIG3' || !Array.isArray(s.big) || !s.big.length)) return ctx
  const cut = closedMinute(at)
  const wanted = new Set<number>()
  if (plan) wanted.add(cut)
  else for (const [ts] of s.big as number[][]) {
    const previous = Math.floor(ts / 60) * 60 - 60
    if (previous >= minutes[0].time && previous <= cut) wanted.add(previous)
  }
  if (!wanted.size) return ctx
  const data = await trtradeOptions('TV_GEXLV', source)
  const day = archiveFor(data?.options, ctx.symbol)?.days.find(d => d.date === nyDay(cut))
  if (!day) return ctx
  const frames = projections(source, day, wanted)
  if (!frames.size) return ctx
  if (plan) return { ...ctx, supplemental: { ...s, historicalGex: frames.get(cut) } }
  const eventLevels = new Map<number, [number, string][]>()
  for (const [time, frame] of frames) {
    eventLevels.set(time + 60, frame.list.map(l => [l.p, 'QQQ ' + l.name]))
  }
  const feedNote = [s.feedNote, 'QQQ GEX · prior matched minute only'].filter(Boolean).join(' · ')
  return { ...ctx, supplemental: { ...s, eventLevels, feedNote } }
}
