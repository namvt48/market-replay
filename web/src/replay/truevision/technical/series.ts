import type { IndicatorDrawIntent, IndicatorRunResult } from '../../../api/types'
import type { TVContext } from '../contract'
import type { Options } from './settings'
import { weekKey, nyMinute, isRTH } from './clock.js'
import {layout,style as figureStyle} from './layout'
import {plotLegendAt} from '../../plot-legend'
import type {Glyph} from './figures'
import { applyLineStyle } from './line-styles'

export interface Bar { time: number; open: number; high: number; low: number; close: number; volume: number; delta?: number }
export type Row = Record<string, number | null>
export interface Kernel { id: string; main: boolean; params: number[]; keys?: string[]; calc(list: Bar[], ind: { calcParams: number[]; figures: {key:string}[]; options: Options }): Row[] }
export function priceBars(ctx: TVContext, withDelta = false): Bar[] {
  const tick = ctx.tickSize, delta = withDelta ? ctx.supplemental?.deltaByTime as Record<string,number> | undefined : undefined
  return ctx.bars.map(b => ({time:b.time, open:b.openTicks*tick, high:b.highTicks*tick, low:b.lowTicks*tick, close:b.closeTicks*tick, volume:b.volume, delta:delta?.[b.time]}))
}

export function overlay(type: string, data: object): IndicatorDrawIntent {
  return {id:1,kind:'screenText',t0:0,y0:0,style:{tvTechnical:{type,...data}}}
}

export function vwap(ctx: TVContext, bars: Bar[], o: Options): Row[] {
  const per = o.period === 'auto' ? ctx.supplemental?.session ?? 'eth' : o.period
  const key = (time: number) => {
    if (per === 'week') return weekKey(time)
    const m = nyMinute(time).m
    return time - time % 60 - 60 * (per === 'rth' ? m - 570 : (m - 1080 + 1440) % 1440)
  }
  const keys = +o.days > 0 ? [...new Set(bars.map(b=>key(b.time)))] : []
  const from = keys[Math.max(0, keys.length - +o.days)] ?? -Infinity
  let session: number, v=0, pv=0, pv2=0
  return bars.map(b => {
    const k = key(b.time)
    if (k < from || (per === 'rth' && !isRTH(b.time))) return {}
    if (k !== session) { session=k; v=pv=pv2=0 }
    const p = o.src === 'close' ? b.close : o.src === 'ohlc4' ? (b.open+b.high+b.low+b.close)/4 : (b.high+b.low+b.close)/3
    v+=b.volume; pv+=p*b.volume; pv2+=p*p*b.volume
    if (!v) return {}
    const m=pv/v, sd=Math.sqrt(Math.max(0,pv2/v-m*m)), r:Row={vwap:m}
    for(let j=1;j<=3;j++) if(o['b'+j]) { r['u'+j]=m+Number(o['m'+j])*sd; r['d'+j]=m-Number(o['m'+j])*sd }
    return r
  })
}

export function movingLines(id: string, bars: Bar[], o: Options): Row[] {
  const rows: Row[] = bars.map(()=>({})), isFive = id === 'TV_EMA5', isDelta = id === 'SCR_Delta_EMA'
  if(isDelta && bars.some(b => !Number.isFinite(b.delta))) throw new Error('Historical bar delta missing for this interval')
  const lengths = isFive ? [1,2,3,4,5].map(i=>o['on'+i] ? +o['len'+i] : 0) : isDelta ? [20] : [9,21]
  lengths.forEach((n,line)=>{
    if(n < 1) return
    const a=2/(n+1), key=isFive ? 'ema'+(line+1) : isDelta ? 'avg' : line===0 ? 'fast' : 'slow'
    let e:number|null=null, sum=0
    bars.forEach((bar,i)=>{
      const c = isDelta ? bar.delta! : bar.close
      if(isDelta) rows[i].d=c
      if(isFive && i<n-1) { sum+=c; return }
      e=e==null ? isFive ? (sum+c)/n : c : c*a+e*(1-a)
      rows[i][key]=e
    })
  })
  return rows
}

export function result(id:string, bars:Bar[], rows:Row[], o:Options, main:boolean, inputs:TVContext['inputs'], regenerated?:number[]): IndicatorRunResult {
  const plots:IndicatorRunResult['plots']=[], draws:IndicatorDrawIntent[]=[], seen=new Map<string,number>(), styles=new Map<string,Partial<IndicatorRunResult['plots'][number]>>()
  const l=layout(id,regenerated),glyphs:Glyph[]=[]
  rows.forEach((row,i)=>{
    const b=bars[i]
    for(const [key,value] of Object.entries(row)) {
      if(value==null || !Number.isFinite(value) || (id==='VOL' && (key==='d' || (b.delta==null && (key==='buy'||key==='sell'))))) continue
      let style=styles.get(key)
      if(!style) {
        const base = figureStyle(id,key,o,l,styles.size)
        style = applyLineStyle(base, l.fields.findIndex(f => f.key === key), inputs)
        styles.set(key,style)
      }
      const point={key,time:b.time,value,...style,...(seen.has(key)&&seen.get(key)!==i-1?{breakBefore:true}:{})}
      if(key==='ao'||key==='macd'||key==='sar'){
        const up=value>(rows[i-1]?.[key]??Number.MIN_SAFE_INTEGER)
        glyphs.push([b.time,value,key==='macd'?Math.sign(value):key==='sar'?(value<(b.high+b.low)/2?1:-1):up?1:-1,up])
      }
      plots.push(point); seen.set(key,i)
    }
    const p=rows[i-1]
    if(id==='DC_ICHI' && p?.a!=null && p.b!=null && row.a!=null && row.b!=null){
      const t=bars[i-1].time,u=b.time,fillColor=row.a>=row.b?'rgba(34,171,148,.12)':'rgba(242,54,69,.12)'
      draws.push({id:i,kind:'polygon' as IndicatorDrawIntent['kind'],t0:t,t1:u,y0:p.a,y1:row.b,style:{fillColor,lineWidth:0,points:[{time:t,value:p.a},{time:u,value:row.a},{time:u,value:row.b},{time:t,value:p.b}]}})
    }
  })
  if(glyphs.length)draws.push(overlay('Figures',{circle:id==='SAR',items:glyphs}))
  if(id==='VOL') draws.push(overlay('VOL',{o,bars:rows.map((q,i)=>({...q,time:bars[i].time,open:bars[i].open,close:bars[i].close,delta:bars[i].delta}))}))
  if(id==='TV_EMA5'&&o.labels&&rows.length){
    const labels=Object.entries(rows[rows.length-1]).flatMap(([key,v])=>v==null||!Number.isFinite(v)?[]:[[v,String(o['len'+key.slice(-1)]),String(o['color'+key.slice(-1)])]])
    if(labels.length)draws.push(overlay('EMA5Labels',{time:bars[bars.length-1].time,labels}))
  }
  const perBar = l.fields.length > 0 ? {plotLegend:l, legend:plotLegendAt(l,plots,bars.at(-1)?.time)} : {}
  return {plots,draws,onMainPanel:main,...!main&&{paneHeight:110},...perBar}
}
