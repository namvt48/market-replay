import type { TVStudy, TVContext } from '../contract'
import { vendor } from './vendor.js'
import { local } from './local.js'
import { geometry } from './geometry'
import { inputs, options, parameters } from './settings'
import { movingLines, priceBars, result, vwap, type Kernel } from './series'
import { sessionVwap } from './session-stat'
import { lineInputs } from './line-styles'

const kernels: Kernel[] = [...vendor, ...local]
const numeric: TVStudy[] = kernels.map(({ id, main, params, keys = [], calc }) => {
  const definitions = [...inputs(id, params), ...lineInputs(id)]
  return { id, onMainPanel: main, inputs: definitions, run(ctx: TVContext) {
    const bars = priceBars(ctx, id === 'VOL'), o = options(id, ctx), calcParams = parameters(id, params, ctx, definitions)
    const dynamic = ['EMA','MA','RSI','WR'].includes(id) && (calcParams.length !== params.length || calcParams.some((n,i)=>params[i]!==n))
    const figures = (dynamic ? calcParams.map((_,i)=>id.toLowerCase()+(i+1)) : keys).map(key=>({key}))
    return result(id, bars, calc(bars, {calcParams, figures, options:o}), o, main, ctx.inputs, dynamic?calcParams:undefined)
  }}
})
const plotted = ['TV_EMA5','TV_VWAP','SCR_EMA_ribbon','SCR_Delta_EMA'].map((id):TVStudy=>({
  id, onMainPanel:id!=='SCR_Delta_EMA', inputs:[...inputs(id), ...lineInputs(id)], ...(id==='SCR_Delta_EMA' ? {requires:'Historical bar delta'} : {}),
  run(ctx){const bars=priceBars(ctx,id==='SCR_Delta_EMA'),o=options(id,ctx)
    const run=result(id,bars,id==='TV_VWAP'?vwap(ctx,bars,o):movingLines(id,bars,o),o,id!=='SCR_Delta_EMA',ctx.inputs)
    return id==='TV_VWAP'?{...run,legend:sessionVwap(ctx)}:run}
}))
const overlays = ['DC_REGCH','DC_ADR','DC_ZIGZAG','TV_IRWP','TV_PO3'].map((id):TVStudy=>{
  const defaults = id==='DC_REGCH' ? [100,2] : [], definitions=inputs(id,defaults)
  return { id,onMainPanel:true,inputs:definitions,run(ctx){return {...geometry(id,ctx,options(id,ctx),parameters(id,defaults,ctx,definitions)),onMainPanel:true}} }
})
export const studies: TVStudy[] = [...numeric, ...plotted, ...overlays]
