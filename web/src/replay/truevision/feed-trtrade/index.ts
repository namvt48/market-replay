import type { TVContext } from '../contract'
import { bigIds, higherIntraday } from '../feed-flow'
import { archiveKey } from './coverage'
import { trtradeFlow } from './flow'
import { trtradeOptions } from './options'

export async function supplement(id: string, ctx: TVContext, local?: Record<string, unknown>) {
  if (!ctx.bars.length || (ctx.timeframe !== '1m' && !(bigIds.has(id) && higherIntraday(ctx.timeframe)))) return local
  const key = archiveKey(id, ctx.symbol)
  if (key) {
    return ['big', 'ticks', 'heat'].includes(key.kind) ? trtradeFlow(id, ctx) : trtradeOptions(id, ctx)
  }
  if (!local || !(id === 'DC_CDCANDLE' || (id === 'DC_STATS' && ctx.inputs.cot === true))) return local
  const extra = await trtradeFlow(id, { ...ctx, supplemental: { ...ctx.supplemental, ...local } })
  if (!extra) return local
  return { ...local, ...extra, feedNote: [local.feedNote, extra.feedNote].filter(Boolean).join(' · ') }
}
