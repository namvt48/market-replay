import type { IndicatorPlotPoint } from '../../../api/types'
import type { Options } from './settings'
import layouts from './layout.json'

type Figure = {key:string;title:string;color?:string;width?:number;style?:string}
type Layout = {fields:Figure[];precision:number;compact?:boolean}
const native:Record<string,Layout>=layouts
const palette=['#FF9600','#935EBD','#1677FF','#E11D74','#01C5C4']
const scriptColors:Record<string,string>={fast:'#f5c542',slow:'#2962ff',d:'#26a69a',avg:'#f5c542'}
export function layout(id:string,params?:number[]):Layout {
  if((id==='MA'||id==='EMA')&&params)return {precision:2,fields:params.map((n,i)=>({key:id.toLowerCase()+(i+1),title:`${id}${n}:`}))}
  if((id==='RSI'||id==='WR')&&params)return {precision:4,fields:params.map((_,i)=>({key:id.toLowerCase()+(i+1),title:`${id}${i+1}:`}))}
  if(id.startsWith('SCR_'))return {precision:2,fields:(id==='SCR_EMA_ribbon'?['fast','slow']:['d','avg']).map(key=>({key,title:key+':',color:scriptColors[key],width:1.4}))}
  return native[id]??{precision:2,fields:[]}
}
export function style(id:string,key:string,o:Options,l:Layout,fallback:number):Partial<IndicatorPlotPoint>{
  const i=l.fields.findIndex(f=>f.key===key),field=l.fields[i]
  if(id==='TV_EMA5')return {color:String(o['color'+key.slice(-1)]),lineWidth:Number(o.width)}
  if(id==='TV_VWAP'){
    const j=key==='vwap'?'v':key.slice(-1)
    return {color:String(o['c'+j]),lineWidth:Number(o['w'+j]),lineStyle:o['st'+j] as IndicatorPlotPoint['lineStyle']}
  }
  if(id==='EMA'){const index=Number(key.slice(3))-1;return {color:['#f0a14a','#42a5f5','#ab47bc'][index%3],lineWidth:index%3===0?1.4:1}}
  if(key==='macd'||key==='ao'||key==='sar')return {color:'transparent',kind:key==='sar'?'circle':'histogram'}
  return {color:field?.color??palette[(i===-1?fallback:i)%palette.length],lineWidth:field?.width??1,lineStyle:(field?.style??'solid') as IndicatorPlotPoint['lineStyle'],...id==='VOL'&&key==='v'&&{kind:'histogram'}}
}
