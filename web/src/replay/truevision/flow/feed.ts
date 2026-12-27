import type { ChartBarTicks, IndicatorInputValue } from '../../../api/types'
import { timeframeSeconds } from '../../timeframe'
import type { TVContext } from '../contract'
import { settings } from './settings'
import { footprints, packet, type PriceRow, type TradePrint } from './packets'

export type Options = Record<string, string | number | boolean>
export interface Bar {timestamp: number; open: number; high: number; low: number; close: number; volume: number; delta?: number; deltaPath?: number[]}
interface Feed {
  eventLevels?: Map<number,[number,string][]>
  prints?: TradePrint[]; footprintByTime?: Record<string, PriceRow[]>; big?: number[][]; heat?: unknown[][]
  ohlc?: number[][]; sessionProfile?: PriceRow[]; levels?: [number, string][]; bigMin?: number; rth?: boolean; light?: boolean
}
export interface FlowPayload {
  id: string; options: Options; list: Bar[]; seconds: number; tickSize: number; endTime: number
  feed: Feed; result: Record<string, number | string | boolean>[]; prepared?: unknown
}
const footprint = new Set(['TV_CLUSTER','TV_STACKED','TV_MAXLV','DC_IMBREJ','DC_STOP','DC_UA','DC_AGAP','DC_RATIO'])
const tape = new Set(['DC_SOTI','TV_TAPE','DC_MSTAT'])
const delta = new Set(['TV_DELTA','TV_CVD','TV_BIDASK','TV_DDIV','DC_DELTAPCT','DC_CDCANDLE'])
const big = new Set(['TV_BIG','TV_BIG2','TV_BIG3'])
const mixedDelta = new Set(['TV_EFFORT','TV_VOLFILTER','DC_SPRINT','DC_DIV','DC_VSWING','DC_STATS','TV_CSTAT','DC_EFFORT','TV_EFFAT','TV_EXSIG','DC_STOP'])

export function requiredFeed(id: string): string | undefined {
  if (footprint.has(id)) return id === 'DC_STOP' ? 'Historical bid/ask footprint and bar delta' : 'Historical bid/ask footprint'
  if (tape.has(id)) return 'Historical trade prints'
  if (delta.has(id)) return 'Historical bar delta'
  if (big.has(id)) return 'Historical grouped big trades'
  if (id === 'TV_HEATMAP') return 'Historical order-book depth'
}

function input(value: IndicatorInputValue) {
  if (typeof value !== 'object') return value
  const channel = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')
  const rgb = '#' + [value.r, value.g, value.b].map(channel).join('')
  return value.a === 1 ? rgb : rgb + channel(value.a * 255)
}
function optionsFor(id: string, inputs: TVContext['inputs']): Options {
  const opts: Options = {}
  for (const field of settings[id]) {
    const value = input(inputs[field.key] ?? field.default)
    if (typeof field.default === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || (field.kind === 'int' && !Number.isInteger(value)) ||
          (field.min != null && value < field.min) || (field.max != null && value > field.max)) throw Error(`Invalid ${id}.${field.key}`)
    } else if (field.kind === 'bool' ? typeof value !== 'boolean' : typeof value !== 'string' ||
        (field.options && !field.options.includes(value)) || (field.kind === 'color' && !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value))) throw Error(`Invalid ${id}.${field.key}`)
    opts[field.key] = value
  }
  return opts
}

function clipped<T extends unknown[]>(items:T[]|undefined, close:number, cursor:number):T[]|undefined {
  if(!items?.length) return items
  const prior=(t:unknown)=>typeof t==='number' && t<close && t<=cursor
  if(prior(items[items.length-1][0]))return items
  let a=0,b=items.length
  while(a<b){const m=(a+b)>>>1;if(prior(items[m][0]))a=m+1;else b=m}
  return items.slice(0,a)
}

function sourceBar(b: ChartBarTicks, tick: number, d?: number): Bar {
  return {timestamp:b.time*1000, open:b.openTicks*tick, high:b.highTicks*tick, low:b.lowTicks*tick, close:b.closeTicks*tick, volume:b.volume, delta:d}
}

/** Missing delta must not be reconstructed from OHLCV. A full bid+ask volume match is enough to derive it. */
function barDelta(b: ChartBarTicks, data: Record<string,unknown>, fp: Feed['footprintByTime'], span: number, end: number) {
  const v = (data.deltaByTime as Record<string,number> | undefined)?.[b.time]
  if (Number.isFinite(v)) return v
  if (!fp || span < 60) return undefined
  let qty=0, net=0, seen=false
  for (let t=b.time;t<Math.min(end,b.time+span);t+=60) for (const [,bid,ask] of fp[t] || []) { qty+=bid+ask; net+=ask-bid; seen=true }
  return seen && qty === b.volume ? net : undefined
}

export function adapt(id:string, ctx:TVContext): {payload:FlowPayload; unavailable?:string; warning?:string} {
  const s = ctx.supplemental || {}, options = optionsFor(id,ctx.inputs), seconds = timeframeSeconds(ctx.timeframe)
  // The base candle stamped :55 contains trades through the end of the recorded NQ minute.
  const cursor=typeof s.flowMinute==='number' ? s.flowMinute+60-1e-6 : typeof s.cursorTs==='number'?s.cursorTs:Infinity
  const bars=ctx.bars.at(-1)!.time>cursor?ctx.bars.filter(b=>b.time<=cursor):ctx.bars
  const close=(bars.at(-1)?.time ?? 0)+seconds
  const printEnd = tape.has(id) && typeof s.printEndExclusive === 'number' ? s.printEndExclusive : undefined
  const endTime=Math.min(close,printEnd ?? Math.floor(cursor)+1)
  const needDelta=delta.has(id)||mixedDelta.has(id)
  const wantsFP=footprint.has(id)||id==='DC_STATS'&&Boolean(options.ratio)
  const fp=seconds>=60&&(wantsFP||needDelta)?footprints(s.footprintByTime):undefined
  const list=bars.map(b=>sourceBar(b,ctx.tickSize,needDelta ? barDelta(b,s,fp,seconds,endTime) : undefined))
  if(id==='DC_CDCANDLE' && seconds===60 && typeof s.flowMinute==='number' && s.deltaPath) {
    const paths=s.deltaPath as Record<number,unknown>
    for(const b of list){
      const t=b.timestamp/1000, path=paths[t]; if(path===undefined || t>s.flowMinute)continue
      if(!Array.isArray(path)||path.length!==2||!path.every(Number.isSafeInteger)||path[0]>Math.min(0,b.delta??0)||path[1]<Math.max(0,b.delta??0))throw Error('Invalid recorded minute delta path')
      b.deltaPath=path
    }
  }
  const feed:Feed={light:s.light===true, rth:s.session==='rth'}
  const payload:FlowPayload={id,options,seconds,list,tickSize:ctx.tickSize,endTime,feed,result:[]}
  if(!list.length)return {payload,unavailable:'No bars at this cursor'}
  if(wantsFP && seconds>=60) feed.footprintByTime=fp
  if(id==='TV_MAXLV' && options.mode==='session')feed.sessionProfile=packet('sessionProfile',s.sessionProfile)
  if(tape.has(id)||id==='DC_CDCANDLE'||id==='DC_STATS'&&options.cot) {
    feed.prints=clipped(packet('prints',s.prints),endTime,printEnd ?? cursor)
  }
  if(id==='DC_STATS' && feed.prints?.some(r=>r[1]===null))feed.prints=undefined // COT needs execution prices.
  if(big.has(id)) {
    // Preserve capture order and the client's binary replay cut, but never let a disordered future event leak through.
    const events=packet('big',s.big)
    if(events) {let lo=0,hi=events.length;while(lo<hi){const m=(lo+hi)>>>1;if(events[m][0]<close&&events[m][0]<=cursor)lo=m+1;else hi=m}feed.big=events.slice(0,lo).filter(e=>e[0]<close&&e[0]<=cursor)}
    if(typeof s.bigMin==='number')feed.bigMin=s.bigMin
    if(id==='TV_BIG3') {
      feed.levels=packet('levels',s.levels)
      if(s.eventLevels instanceof Map) feed.eventLevels=s.eventLevels
    }
    if(id==='TV_BIG') {
      const m=(s.minuteBars as ChartBarTicks[]|undefined) ?? (seconds===60?bars:[])
      feed.ohlc=m.filter(b=>b.time<endTime).map(b=>[b.time,b.openTicks*ctx.tickSize,b.highTicks*ctx.tickSize,b.lowTicks*ctx.tickSize,b.closeTicks*ctx.tickSize,b.volume])
      if(!feed.ohlc.length)return {payload,unavailable:'Minute OHLC history required for Big Trades reversal odds'}
    }
  }
  if(id==='TV_HEATMAP')feed.heat=clipped(packet('heat',s.heat),close,cursor)
  const hasProfile=id==='TV_MAXLV'&&options.mode==='session'
  if((footprint.has(id)&&(hasProfile?!feed.sessionProfile:!feed.footprintByTime))||tape.has(id)&&!feed.prints||big.has(id)&&!feed.big||id==='TV_HEATMAP'&&!feed.heat)
    return {payload, unavailable: hasProfile?'Historical session profile unavailable':requiredFeed(id)+' unavailable'}
  let warning:string|undefined
  if(needDelta && !list.every(b=>b.delta!=null)) {
    if(delta.has(id)||id==='DC_STOP'||id==='DC_SPRINT'&&options.input!=='volume'||id==='TV_VOLFILTER'&&(options.type!=='volume'||options.byDelta)||id==='DC_DIV'&&(options.show==='delta'||options.show==='both')||id==='TV_EFFAT'&&!options.avg)
      return {payload,unavailable:'Historical bar delta missing for this interval'}
    if(id==='TV_CSTAT'||id==='DC_STATS'){options.delta=false;options.dpct=false;if(id==='TV_CSTAT')options.sdelta=false}
    if(id==='DC_STATS' && options.place==='delta')return {payload,unavailable:'Delta-based placement needs historical bar delta'}
    if(id==='DC_DIV')options.show='volume'
    if(id==='DC_VSWING')options.lDelta=false
    if(id==='TV_EFFAT')options.zones=false
    if(id==='DC_EFFORT'){options.zones=false;options.divs=false}
    if(id==='TV_EXSIG')options.paint=false
    if (id!=='DC_SPRINT'&&id!=='TV_VOLFILTER')warning='Bar delta unavailable; showing OHLCV-only features'
  }
  if(id==='DC_CDCANDLE'&&!feed.prints&&!s.deltaPath)warning='No tape: wicks use bar endpoints only'
  if(id==='TV_BIG3'&&!feed.levels&&!feed.eventLevels)warning='No historical reference levels: level proximity not scored'
  if(id==='DC_STATS') {
    const missing=[warning,options.ratio&&!fp?'Ratio unavailable without a footprint':'',options.cot&&!feed.prints?'COT unavailable without trade prints':''].filter(Boolean)
    warning=missing.join(' · ')||undefined
  }
  return {payload,warning}
}
