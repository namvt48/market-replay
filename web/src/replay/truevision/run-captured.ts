import type { IndicatorDescriptor, IndicatorRunResult } from '../../api/types'
import type { TVContext } from './contract'
import * as flow from './feed-flow'
import { feedSymbol, referenceSymbol, requiredFeed } from './feed-clock'
import { referenceDays, referenceWeeks } from './reference/daily'
import { replayFeed } from './replay-feeds'
import { runTrueVision } from './registry'

/** Load data in the worker, not on the UI thread and not through postMessage every tick. */
export async function runCaptured(study: IndicatorDescriptor, input: TVContext): Promise<IndicatorRunResult> {
  const symbol = feedSymbol(input.symbol), at = Number(input.supplemental?.cursorTs)
  const selected = replayFeed(study.id, symbol, input.timeframe, at)
  const start = input.bars[0]?.time
  const data = selected && start !== undefined
    ? await selected.provider.loadFeed(study.id, symbol, input.timeframe, at, start, input.inputs.useFootprint !== false) : undefined
  const hasVix = input.symbol !== referenceSymbol && study.meta.requiredSymbol === 'VIX' && Array.isArray(input.supplemental?.vixRows) && input.supplemental.vixRows.length > 0
  const required = requiredFeed(study.id, input.symbol, study.meta.requires)
  if (required && !data && !hasVix) {
    return { onMainPanel: study.meta.onMainPanel, paneHeight: study.meta.paneHeight, draws: [], plots: [], legend: `No feed at this cursor · ${required}` }
  }
  let ctx = symbol === input.symbol ? input : { ...input, symbol }
  if (input.symbol === referenceSymbol && ['IXR_NWOG', 'DC_ADR', 'TV_IRWP'].includes(study.id)) {
    ctx = { ...ctx, dailyBars: referenceDays(input.dailyBars, at) }
    const weekly = input.supplemental?.weeklyBars
    if (study.id === 'TV_IRWP' && Array.isArray(weekly)) {
      ctx = { ...ctx, supplemental: { ...ctx.supplemental, weeklyBars: referenceWeeks(weekly, at), weeklySource: 'reference-closed' } }
    }
  }
  if (data) {
    ctx = { ...ctx, supplemental: { ...ctx.supplemental, ...data, cursorTs: at, session: ctx.supplemental?.session } }
    if (selected?.provider === flow) ctx = flow.alignFeedContext(study.id, ctx)
  }
  const output = runTrueVision(study.id, ctx)
  const result = output.onMainPanel === false && output.paneHeight === undefined && study.meta.paneHeight !== undefined
    ? { ...output, paneHeight: study.meta.paneHeight } : output
  const note = ctx.supplemental?.feedNote ?? (selected?.status === 'partial' ? 'Partial recorded history' : undefined)
  if (typeof note !== 'string' || !note) return result
  const append = (text?: string) => text ? `${text} · ${note}` : note
  return { ...result, legend: append(result.legend), ...(result.plotLegend && {plotLegend:{...result.plotLegend, note:append(result.plotLegend.note)}}) }
}
