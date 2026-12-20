import type { ChartBarTicks, IndicatorDrawIntent, IndicatorRunResult } from '../../../api/types'
import type { TVContext } from '../contract'
import type { Options } from './settings'
import { overlay, priceBars } from './series'
import { nyMinute } from './clock.js'
import { linreg, zigzag } from './local.js'
import { plotLegendAt } from '../../plot-legend'

type Candle = {t:number;o:number;h:number;l:number;c:number;end:number}
type Htf = {n:number; c:Candle[]}
const dayStart:Record<string,number>={'18:00':1080,'9:30':570,'8:30':510,'Midnight':0,'08:30':510,'09:30':570,'00:00 (Midnight)':0}
const weekday = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const minuteCount:Record<string,number>={s:1/60,m:1,h:60,d:1440,w:10080,M:43200}

function candles(ctx:TVContext, rows:ChartBarTicks[], n:number, count:number, start:number, cursor:number):Candle[] {
  const snap = n>=10080 || n>=1440 && start===1080
  const list = snap ? n>=10080 ? (ctx.supplemental?.weeklyBars as Omit<ChartBarTicks,'volume'>[] ?? []) : ctx.dailyBars : rows
  const out:Candle[]=[]; const tick=ctx.tickSize
  for(let i=list.length-1; i>=0; i--) {
    const b=list[i], time=b.time
    if(time>cursor || snap && n<10080 && time+23*3600>cursor)continue
    const m=snap?0:nyMinute(time).m
    const key=snap?time:time-time%60-(n>=1440?(m-start+1440)%1440:m%n)*60
    const last=out.at(-1)
    if(last?.t===key){last.h=Math.max(last.h,b.highTicks*tick);last.l=Math.min(last.l,b.lowTicks*tick);last.o=b.openTicks*tick;continue}
    if(out.length===count)break
    out.push({t:key,o:b.openTicks*tick,h:b.highTicks*tick,l:b.lowTicks*tick,c:b.closeTicks*tick,end:key+(n>=10080?7*86400-6*3600:snap?23*3600:n*60)})
  }
  return out.reverse()
}

function lastOpen(rows:ChartBarTicks[],chart:ChartBarTicks[],o:Options,cursor:number,tick:number) {
  const result:{j:number;time:number;open:number}[]=[], truncate=rows.findLastIndex(b=>b.time<=cursor)
  for(let j=1;j<=5;j++){
    if(!o['h'+j])continue
    const [h,m]=String(o[`h${j}t`]).split(':').map(Number)
    for(let i=truncate;i>=0 && i>truncate+1-2000;i--){
      const b=rows[i]; if(nyMinute(b.time).m!==h*60+m)continue
      let lo=0,hi=chart.length
      while(lo<hi){const mid=(lo+hi)>>>1;if(chart[mid].time<=b.time)lo=mid+1;else hi=mid}
      if(lo)result.push({j,time:chart[lo-1].time,open:b.openTicks*tick});break
    }
  }
  return result
}

export function irwp(ctx:TVContext,o:Options):IndicatorRunResult {
  const last=ctx.bars.at(-1); if(!last)return {plots:[],draws:[]}
  const rows=(ctx.supplemental?.minuteBars as ChartBarTicks[] | undefined) ?? (ctx.timeframe==='1m'?ctx.bars:[])
  const cursor=Number(ctx.supplemental?.cursorTs ?? last.time), tf=Number(ctx.timeframe.slice(0,-1))*minuteCount[ctx.timeframe.slice(-1)]
  const sets:Htf[]=[];let enabled=0
  for(let j=1;j<=6;j++){
    if(!o['htf'+j] || enabled++>=Number(o.maxSets))continue
    const n=Number(o[`htf${j}tf`]),count=Math.max(1,Math.round(Number(o[`htf${j}n`])))
    if(n<=tf)continue
    const c=candles(ctx,rows,n,count,dayStart[String(o.dailyOpen)]??0,cursor)
    if(c.length)sets.push({n,c})
  }
  const dividers:{time:number;label:string}[]=[];let prev:number|undefined
  if(o.divider&&tf<1440)for(const {time} of ctx.bars){
    const day=time-time%60-((nyMinute(time).m-dayStart[String(o.dividerStart)]+1440)%1440)*60
    if(prev!=null&&day!==prev)dividers.push({time,label:weekday[new Date((day+18*3600)*1000).getUTCDay()]})
    prev=day
  }
  const opens=o.opens?lastOpen(rows,ctx.bars,o,cursor,ctx.tickSize):[]
  const draw=overlay('IRWP',{sets,opens,dividers,o,lastTime:last.time,now:cursor,symbol:ctx.symbol,timeframe:ctx.timeframe})
  if(o.place==='last'&&sets.length){const gap=Number(o.space)*3,w=Number(o.width)*4; draw.style.tvRightMarginPx=sets.reduce((total,s)=>total+s.c.length*(w+gap)-gap,0)+(sets.length-1)*Number(o.setGap)*3+Number(o.offset)*4+40}
  const fit=sets.filter(s=>o.fitScale!=='off'&&(o.fitScale==='all'||s.n<1440)).flatMap(s=>s.c)
  const plots=fit.length?[{key:'hi',time:last.time,value:Math.max(...fit.map(c=>c.h)),color:'transparent'},{key:'lo',time:last.time,value:Math.min(...fit.map(c=>c.l)),color:'transparent'}]:[]
  const source=ctx.supplemental?.weeklySource,coverage=!sets.some(s=>s.n>=10080)?''
    :source==='reference-closed'?'Week: archived closed weeks; other weeks use as-of replay OHLC'
    :source==='causal'?'Week: as-of replay OHLCV, not the vendor snapshot':''
  const plotLegend = {fields:[{key:'hi'},{key:'lo'}], precision:2, note:coverage}
  return {plots,draws:[draw],plotLegend,legend:plotLegendAt(plotLegend,plots,last.time)}
}

export function geometry(id:string,ctx:TVContext,o:Options,params:number[]):IndicatorRunResult {
  const draws:IndicatorDrawIntent[]=[], bars=ctx.bars, last=bars.at(-1)
  if(!last)return {draws,plots:[]}
  if(id==='TV_IRWP')return irwp(ctx,o)
  if(id==='TV_PO3')draws.push(overlay('PO3',{o,time:last.time,open:last.openTicks*ctx.tickSize}))
  if(id==='DC_ADR'){
    const cursor=Number(ctx.supplemental?.cursorTs ?? last.time),days=ctx.dailyBars.filter(d=>d.time+23*3600<=cursor),today=days.pop(),history=days.slice(-Number(o.len))
    if(today&&history.length){const adr=history.reduce((s,d)=>s+(d.highTicks-d.lowTicks)*ctx.tickSize,0)/history.length
      const used=(today.highTicks-today.lowTicks)*ctx.tickSize/adr*100
      return {plots:[],draws:[overlay('ADR',{o,adr,high:today.lowTicks*ctx.tickSize+adr,low:today.highTicks*ctx.tickSize-adr,used})],legend:`${adr.toFixed(2)} · ${Math.round(used)}% used`}}
  }
  if(id==='DC_ZIGZAG'){
    const pivots=zigzag(priceBars(ctx),o.mode,o.val,ctx.tickSize).map(({i,p,hi})=>({
      time:bars[i].time,price:p,hi,before:bars[Math.max(0,i-1)].time,after:bars[Math.min(i+1,bars.length-1)].time,
    }))
    if(pivots.length>1){const draw=overlay('ZigZag',{pivots,o});draw.style.tvLayer='below';draws.push(draw)}
  }
  if(id==='DC_REGCH'&&bars.length>=params[0]){
    const [n,k]=params,seg=bars.slice(-n).map(b=>b.closeTicks*ctx.tickSize),[a,b]=linreg(seg)
    const band=k*Math.sqrt(seg.reduce((s,y,i)=>s+(y-(a+b*i))**2,0)/n)
    const draw=overlay('RegChannel',{o,t0:bars[bars.length-n].time,t1:last.time,start:a,end:a+b*(n-1),band})
    draw.style.tvLayer='below';draws.push(draw)
  }
  return {draws,plots:[]}
}
