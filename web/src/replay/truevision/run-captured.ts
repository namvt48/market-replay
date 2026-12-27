import type { IndicatorDescriptor, IndicatorRunResult } from '../../api/types'
import type { TVContext } from './contract'
import * as flow from './feed-flow'
import { localFlow } from './feed-flow/fxr'
import { feedSymbol, referenceSymbol, requiredFeed } from './feed-clock'
import { referenceDays, referenceWeeks } from './reference/daily'
import { replayFeed } from './replay-feeds'
import { runTrueVision } from './registry'
import { withEstimates } from './feed-local/confluence'
import { supplement } from './feed-trtrade'
import { trtradeConfluence } from './feed-trtrade/confluence'

/** Load data in the worker, not on the UI thread and not through postMessage every tick. */
export async function runCaptured(study: IndicatorDescriptor, input: TVContext): Promise<IndicatorRunResult> {
  const symbol = feedSymbol(input.symbol), at = Number(input.supplemental?.cursorTs)
  // Không thay thị trường trtrade bằng pack khác khi thiếu một ngày hoặc khi tua ngược.
  const trtrade = input.supplemental?.marketSource === 'trtrade'
  const localStudy = flow.supportsLocalFlow(study.id, input.symbol, input.timeframe)
  const unified = input.supplemental?.marketSource === 'unified'
  const selected = trtrade ? undefined : replayFeed(study.id, symbol, input.timeframe, at, unified)
  const start = input.bars[0]?.time
  const useFootprint = input.inputs.useFootprint !== false
  const local = !selected && useFootprint && input.supplemental?.localFootprint === true && localStudy
    ? await localFlow(study.id, input, at) : undefined
  const archive = trtrade || (unified && !selected)
  const data = archive ? await supplement(study.id, local?.context ?? input, local?.data)
    : selected && start !== undefined
      ? await selected.provider.loadFeed(study.id, symbol, input.timeframe, at, start, useFootprint, unified) : local?.data
  const hasVix = input.symbol !== referenceSymbol && study.meta.requiredSymbol === 'VIX' && Array.isArray(input.supplemental?.vixRows) && input.supplemental.vixRows.length > 0
  const required = requiredFeed(study.id, input.symbol, study.meta.requires)
  if (required && !data && !hasVix) {
    return { onMainPanel: study.meta.onMainPanel, paneHeight: study.meta.paneHeight, draws: [], plots: [], legend: `No feed at this cursor · ${required}` }
  }
  let ctx = local?.context ?? (symbol === input.symbol ? input : { ...input, symbol })
  if (input.symbol === referenceSymbol && ['IXR_NWOG', 'DC_ADR', 'TV_IRWP'].includes(study.id)) {
    ctx = { ...ctx, dailyBars: referenceDays(input.dailyBars, at) }
    const weekly = input.supplemental?.weeklyBars
    if (study.id === 'TV_IRWP' && Array.isArray(weekly)) {
      ctx = { ...ctx, supplemental: { ...ctx.supplemental, weeklyBars: referenceWeeks(weekly, at), weeklySource: 'reference-closed' } }
    }
  }
  if (data) {
    ctx = { ...ctx, supplemental: { ...ctx.supplemental, ...data, ...(unified && archive && data.options ? { marketSource: 'trtrade' } : {}), cursorTs: at, session: ctx.supplemental?.session } }
    if (typeof data.projectionMinute === 'number') {
      // Cặp giá phải cùng phút đã đóng, kể cả khi cursor đang ở giữa nến sau.
      const anchor = input.bars.findLast(b => b.time <= Number(data.projectionMinute))
      if (anchor?.time !== data.projectionMinute) {
        return { onMainPanel: study.meta.onMainPanel, plots: [], draws: [], legend: 'No matching NQ close for QQQ spot' }
      }
      ctx = { ...ctx, supplemental: { ...ctx.supplemental, minuteBars: [anchor] } }
    }
    if (selected?.provider === flow || data.flowSourceBars) {
      ctx = flow.alignFeedContext(study.id, ctx)
      // Giữ các phiên đã đóng cho Plan, không ghép footprint mới lên nến khác nguồn cùng phút.
      if (selected?.provider !== flow && study.id === 'TV_OFPLAN' && ctx.bars.length) {
        const history = input.supplemental?.minuteBars ?? input.bars
        const first = ctx.bars[0].time
        if (Array.isArray(history)) ctx = { ...ctx, supplemental: { ...ctx.supplemental,
          minuteBars: history.filter(b => b.time < first).concat(ctx.bars) } }
      }
    }
  }
  if (study.id==='TV_BIG3' || (study.id==='TV_OFPLAN' && ctx.inputs.historicalGex===true)) {
    if (archive) {
      ctx = await trtradeConfluence(study.id, ctx)
      if (unified && ctx.supplemental?.historicalGex) {
        ctx = { ...ctx, supplemental: { ...ctx.supplemental, marketSource: 'trtrade' } }
      }
    } else if (!unified) ctx = await withEstimates(study.id, ctx)
  }
  if (study.id==='TV_IVWALL' && data?.projectionMinute !== undefined && ctx.inputs.mode!=='live') {
    return { onMainPanel:true, plots:[], draws:[], legend:'TradingKB · No previous close. Choose Walls from → live for estimated QQQ 0DTE walls.' }
  }
  const output = runTrueVision(study.id, ctx)
  const result = output.onMainPanel === false && output.paneHeight === undefined && study.meta.paneHeight !== undefined
    ? { ...output, paneHeight: study.meta.paneHeight } : output
  const note = ctx.supplemental?.feedNote ?? (selected?.status === 'partial' ? 'Partial recorded history' : undefined)
  if (typeof note !== 'string' || !note) return result
  const append = (text?: string) => text ? `${text} · ${note}` : note
  return { ...result, legend: append(result.legend), ...(result.plotLegend && {plotLegend:{...result.plotLegend, note:append(result.plotLegend.note)}}) }
}
