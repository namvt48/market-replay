import type { IndicatorPlotLegend, IndicatorRunResult } from '../../../api/types'
import type { TVContext, TVStudy } from '../contract'
import { adapt, requiredFeed } from './feed'
import { settings } from './settings'
import { kernel } from './kernel.js'
import { annotations } from './legend.js'
import { plotLegendAt } from '../../plot-legend'

const paneStudies: Record<string, true> = { TV_TAPE:true, TV_CVD:true, TV_DELTA:true, TV_BIDASK:true, TV_CSTAT:true, TV_EFFORT:true, DC_CDCANDLE:true, DC_SOTI:true, DC_SPRINT:true }

function run(id:string, ctx:TVContext):IndicatorRunResult {
  const onMainPanel = !paneStudies[id]
  const output:IndicatorRunResult = { onMainPanel, draws:[], plots:[] }
  if (!ctx.bars.length) return output
  const {payload:p,unavailable,warning}=adapt(id,ctx)
  if (unavailable) return {...output,legend:unavailable,draws:[{id:1,kind:'screenText',t0:0,y0:0,label:unavailable,style:{screenAnchor:'bottom-left',textAlign:'left',textColor:'#9ca3af',fontSize:11}}]}
  const impl=kernel(p), o=p.options
  const params=o.period == null ? impl.calcParams : o.threshold == null ? [o.period] : [o.period,o.threshold]
  p.result=impl.calc(p.list,{calcParams:params})
  p.prepared=impl.prepare?.(p.list,o)
  Object.assign(output,annotations(p,ctx.symbol,warning))
  if (!onMainPanel) {
    output.paneHeight=110
    if (id==='TV_CSTAT') output.paneRange={min:0,max:1}
    let line=0
    const fields: IndicatorPlotLegend['fields'] = []
    for(const f of impl.figures){
      const style=f.type==='line'?impl.styles?.lines?.[line++]:undefined
      const candles=id==='TV_CVD'&&o.style==='candles'
      const hidden=candles || id==='TV_DELTA' || style?.color==='rgba(0,0,0,0)'
      const key = f.title?.trim().replace(/:$/,'') || f.key, start = output.plots.length
      let gap=false
      for(let i=0;i<p.result.length;i++){
        const row=p.result[i],value=row[f.key]
        if(typeof value!=='number'||!Number.isFinite(value)){gap=true;continue}
        const color=hidden?'rgba(0,0,0,0)':f.styles?.({current:{indicatorData:row,kLineData:p.list[i]}})?.color ?? style?.color
        output.plots.push({key,time:p.list[i].timestamp/1000,value,kind:f.type==='bar'?'histogram':'line',color,lineWidth:Math.round(style?.size??1),breakBefore:gap})
        gap=false
      }
      if (f.title !== '' && f.key !== 'h' && f.key !== 'l') fields.push({key, title:f.title, start, end:output.plots.length})
    }
    if (fields.length) {
      output.plotLegend = {fields, precision:impl.precision ?? 4, compact:impl.shouldFormatBigNumber, note:warning}
      output.legend = plotLegendAt(output.plotLegend, output.plots, ctx.bars.at(-1)?.time)
    }
  }
  if(impl.draw && !(id==='TV_CVD' && o.style==='line')) {
    // Avoid cloning worker inputs that the painter no longer reads.
    delete p.feed.prints
    delete p.feed.footprintByTime
    delete p.feed.sessionProfile
    output.draws.push({id:1,kind:'screenText',t0:0,y0:0,style:{tvFlow:p,tvHover:id==='TV_BIG'||id==='TV_BIG3',tvLayer:(o.layer ? o.layer==='behind' : (impl.zLevel??0)<0)?'below':'above'}})
  }
  return output
}

export const studies:TVStudy[] = Object.entries(settings).map(([id,fields])=>({
  id,onMainPanel:!paneStudies[id],requires:requiredFeed(id),run:ctx=>run(id,ctx),
  inputs:fields.map(f=>{
    if(f.kind!=='color')return f
    const c=String(f.default).slice(1)
    return {...f,default:{r:parseInt(c.slice(0,2),16),g:parseInt(c.slice(2,4),16),b:parseInt(c.slice(4,6),16),a:c.length===8?parseInt(c.slice(6,8),16)/255:1}}
  }),
}))
