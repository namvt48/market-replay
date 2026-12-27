import deltaPath from './delta-path.json'
import { readReference } from '../reference/vps'
import { bigIds, blocks, closedMinute, footprintIds, levelIds, profileIds, tapeIds, type Block } from './index'
import { loadFeed as loadOptions } from '../feed-options'
import { archiveFor, asOf, nyDay } from '../options/archive'
import { projectLevels } from '../options/project-levels.js'
import { sessStart } from '../flow/format.js'
import { nyMinute } from '../technical/clock.js'
import type { ChartBarTicks } from '../../../api/types'
import type { PriceRow, TradePrint } from '../flow/packets'

const files = import.meta.glob<string>('./pack-v1/*.b64', { query: '?raw', import: 'default' })
// Không dùng chung Promise, cửa sổ nến hay tích lũy theo phiên giữa hai nguồn.
function loader(vps: boolean) {
  const decoded = new Map<string, Promise<unknown[]>>()
  async function decode(block: Block): Promise<unknown[]> {
    const text = vps ? await readReference(block.file + '.b64') : await files[`./pack-v1/${block.file}.b64`]()
    const binary = atob(text)
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
    const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).json()
  }
  function chunk<T>(block: Block): Promise<T[]> {
    let data = decoded.get(block.file)
    if (!data) { data = decode(block).catch(err => { decoded.delete(block.file); throw err }); decoded.set(block.file,data) }
    return data as Promise<T[]>
  }
  async function collect<T>(kind: string, from: number, until: number, visit: (t: number, value: T) => void) {
    const parts = blocks(kind,from,until)
    const loaded = await Promise.all(parts.map(b=>chunk<T>(b)))
    for (let i=0;i<parts.length;i++) {
      const b=parts[i], rows=loaded[i], stop=Math.min(b.end,until)
      for (let n=Math.max(0,Math.ceil((from-b.start)/60));b.start+n*60<=stop;n++) visit(b.start+n*60,rows[n])
    }
  }
  // Share identical requests from concurrently active indicators without retaining every replay step.
  function recent<T>(make:(from:number,to:number)=>Promise<T>) {
    const memo=new Map<string,Promise<T>>()
    return (from:number,to:number)=>{
      const key=`${from}/${to}`;let result=memo.get(key)
      if(!result){if(memo.size>=4)memo.delete(memo.keys().next().value!);result=make(from,to).catch(e=>{memo.delete(key);throw e});memo.set(key,result)}
      return result
    }
  }
  const sourceWindow=recent(async(from,t)=>{
    const deltaByTime:Record<number,number>={},flowSourceBars:ChartBarTicks[]=[]
    await collect<number[]>('bars',from,t,(time,[o,h,l,c,volume,d])=>{
      flowSourceBars.push({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume});deltaByTime[time]=d
    })
    return {deltaByTime,flowSourceBars}
  })
  const footprintWindow=recent(async(from,t)=>{
    const fp:Record<number,PriceRow[]>={}
    await collect<PriceRow[]>('fp',from,t,(at,rows)=>{fp[at]=rows})
    return fp
  })

  type SessionPart = { start: number; profile: PriceRow[]; vwap: number }
  const sessions = new Map<boolean,{start:number; end:number; levels:Map<number,[number,number]>; pv:number; qty:number; part?:SessionPart}>()
  function sessionStart(t:number,rth:boolean) {
    if(!rth)return sessStart(t,false)
    let open=sessStart(t,true);if(open>t)open-=86400
    while([0,6].includes(nyMinute(open).wd))open-=86400
    return open+(570-nyMinute(open).m)*60
  }
  function valueArea(rows:PriceRow[]) {
    let poc=0,total=0
    const volume=rows.map(([,b,a])=>b+a)
    for(let i=0;i<volume.length;i++){total+=volume[i];if(volume[i]>volume[poc])poc=i}
    let hi=poc,lo=poc,got=volume[poc]
    while(got<.7*total){if((volume[hi+1]??-1)>=(volume[lo-1]??-1))got+=volume[++hi];else got+=volume[--lo]}
    return [rows[poc][0],rows[hi][0],rows[lo][0]]
  }
  // Chỉ dùng báo giá đã phát hành ở cursor và giá NQ ghi cùng phút, không kéo dài snapshot.
  async function optionLevels(at:number, t:number):Promise<[number,string][]> {
    const released=await loadOptions('TV_LEVELS','NQ','1m',at,t,true,vps)
    const archive=archiveFor(released?.options,'NQ'), closes=archive?.conversionCloses
    if(!archive || closes?.symbol!=='NQ')return []
    const quote=archive.days.find(d=>d.date===nyDay(t))?.snapshots?.findLast(q=>q.qo1 && q.spot && Math.floor(q.at/60)*60===t)
    const anchor=asOf(closes.rows,row=>row[0],t)
    if(!quote || anchor?.[0]!==t)return []
    return projectLevels({...quote,ticker:archive.ticker},anchor[1]).map(l=>[l.y,l.name])
  }
  async function marketLevels(t:number) {
    const levels:[number,string][]=[]
    const [eth,rth]=await Promise.all([sessionPart(t,false),sessionPart(t,true)])
    for(const [name,part] of [['ETH',eth],['RTH',rth]] as const){
      if(!part)continue
      const [poc,vah,val]=valueArea(part.profile)
      levels.push([part.vwap,name+' VWAP'],[poc,name+' POC'],[vah,name+' VAH'],[val,name+' VAL'])
    }
    const open=sessionStart(t,true),until=Math.min(t,open+59*60)
    const {flowSourceBars:rows}=await sourceWindow(open,until)
    if(rows.length===1+(until-open)/60){
      let hi=-Infinity,lo=Infinity;for(const b of rows){hi=Math.max(hi,b.highTicks);lo=Math.min(lo,b.lowTicks)}
      levels.push([hi/4,'RTH IB high'],[lo/4,'RTH IB low'])
    }
    return levels
  }
  async function sessionPart(t:number, rth:boolean):Promise<SessionPart|undefined> {
    const start=sessionStart(t,rth), end=Math.min(t,start+(rth?390:1380)*60-60)
    if (t<start) return
    // A tail without the session open (or a missing minute mid-session) is not a session profile.
    const covered=blocks('fp',start,end).reduce((n,b)=>n+1+(Math.min(end,b.end)-Math.max(start,b.start))/60,0)
    if (covered!==1+(end-start)/60) return
    const last=sessions.get(rth)
    if (last?.start===start && last.end===end) return last.part
    // Worker requests may overlap. Only synchronously advance shared accumulation AFTER all awaits.
    const parts=blocks('fp',start,end), loaded=await Promise.all(parts.map(b=>chunk<PriceRow[]>(b)))
    const now=sessions.get(rth)
    if(now?.start===start && now.end===end) return now.part
    const acc=now?.start===start && now.end<end ? now : {start,end:start-60,levels:new Map<number,[number,number]>(),pv:0,qty:0,part:undefined}
    for(let i=0;i<parts.length;i++) {
      const b=parts[i]
      for(let at=Math.max(b.start,start,acc.end+60);at<=Math.min(b.end,end);at+=60){
        for(const [p,bid,ask] of loaded[i][(at-b.start)/60]) {
          const v=acc.levels.get(p); if(v){v[0]+=bid;v[1]+=ask}else acc.levels.set(p,[bid,ask])
          acc.pv+=p*(bid+ask);acc.qty+=bid+ask
        }
      }
    }
    acc.end=end; acc.part={start,profile:Array.from(acc.levels,([p,[b,a]]):PriceRow=>[p,b,a]).sort((a,b)=>a[0]-b[0]),vwap:+(acc.pv/acc.qty).toFixed(2)}
    sessions.set(rth,acc); return acc.part
  }
  async function prints(from:number,t:number) {
    const result:TradePrint[]=[]
    await collect<number[][]>('tape',from,t,(at,rows)=>{for(const [ms,size,side] of rows)result.push([at+ms/1000,null,size,side])})
    return result
  }
  async function orders(t: number) {
    const rows=await chunk<number[]>(blocks('big',t,t)[0]); let lo=0,hi=rows.length
    while(lo<hi){const m=(lo+hi)>>>1;if(rows[m][0]<t+60)lo=m+1;else hi=m}
    // Pack generation verifies monotonic order and every occurrence in older captures.
    return rows.slice(0,lo)
  }
  const calendar=recent(async(_from,t)=>{
    const [days,weeks] = await chunk<{t:number;w?:string}[]>(blocks('calendar',t,t)[0])
    const completed=weeks.filter(w=>w.t+119*3600<=t), active=weeks.find(w=>w.t<=t && w.t+119*3600>t)
    if(active){
      let o:number|undefined,h=-Infinity,l=Infinity,c=0
      await collect<number[]>('bars',active.t,t,(_at,r)=>{o??=r[0];h=Math.max(h,r[1]);l=Math.min(l,r[2]);c=r[3]})
      if(o!=null)completed.push(Object.assign({t:active.t,w:active.w},{o,h,l,c}))
    }
    return {days:days.filter(d=>d.t+23*3600<=t),weeks:completed}
  })
  return async function load(id: string, at: number, from: number, estimates: boolean): Promise<Record<string,unknown>> {
    const t=closedMinute(at)
    const fp=blocks('fp',t,t)[0], tape=blocks('tape',t,t)[0], cal=blocks('calendar',t,t)[0]
    const notes=['TrueVision NQ · closed 1m'], data:Record<string,unknown>={flowMinute:t}
    const jobs:Promise<unknown>[]=[]
    if(id==='TV_VWAP') {
      const flowVwap:Partial<Record<'eth'|'rth',number>>={}
      await Promise.all((['eth','rth'] as const).map(async kind=>{
        const b=blocks(kind+'Vwap',t,t)[0]
        const value=b ? (await chunk<number>(b))[(t-b.start)/60] : (await sessionPart(t,kind==='rth'))?.vwap
        if(value!=null)flowVwap[kind]=value
      }))
      return {...data,flowVwap}
    }
    if (!estimates && (id==='TV_MAXLV' || id==='TV_PROFILE' || id==='TV_PROFILE2')) {
      jobs.push(Promise.all([sessionPart(t,false),sessionPart(t,true)]).then(([eth,rth])=>{data.profileSnapshot={asOf:t,eth,rth}}))
    }
    const needFP=footprintIds.has(id)||profileIds.has(id)||['DC_CONFL','TV_OFPLAN','TV_PLAN','DC_STATS'].includes(id)
    const fpStart=fp ? blocks('fp',-Infinity,t)[0].start : Infinity
    const tapeStart=tape ? blocks('tape',-Infinity,t)[0].start : Infinity
    const start=Math.max(from,footprintIds.has(id)?fpStart:tapeIds.has(id)?tapeStart:bigIds.has(id)?blocks('big',t,t)[0].start:-Infinity)
    if (!estimates && needFP && fp) {
      const composite=['TV_HVN','DC_CONFL','TV_OFPLAN'].includes(id)
      const begin=composite?fpStart:id==='TV_PLAN'?sessionStart(t,false):start
      jobs.push(footprintWindow(begin,t).then(rows=>{data.footprintByTime=rows}))
    }
    if(tape && tapeIds.has(id) || id==='DC_CDCANDLE' && blocks('tape',start,t).length) {
      jobs.push(prints(id==='DC_MSTAT'?tapeStart:start,t).then(rows=>{data.prints=rows}))
      notes.push('partial tape: captured size/side only')
    }
    if(id==='DC_CDCANDLE') {
      const lo=Math.max(0,Math.ceil((start-deltaPath.start)/60)), hi=Math.min(deltaPath.rows.length-1,Math.floor((t-deltaPath.start)/60))
      if(lo<=hi) {
        const path:Record<number,number[]>={}
        for(let i=lo;i<=hi;i++)path[deltaPath.start+60*i]=deltaPath.rows[i]
        data.deltaPath=path
        notes.push('intraminute extremes from reconciled executions where recorded')
      }
      notes.push('wicks use endpoints where no intraminute path is recorded')
    }
    if(bigIds.has(id)) jobs.push(orders(t).then(rows=>{data.big=rows;data.bigMin=50}))
    if(id==='TV_BIG3'){
      jobs.push(Promise.all([optionLevels(at,t),marketLevels(t)]).then(([options,market])=>{
        if(options.length || market.length)data.levels=options.length ? options.concat(market) : market
        if(options.length)data.recordedOptionLevels=true
        notes.push(options.length ? 'reference levels: recorded options and available session stats' : 'reference levels: available market session stats only; no recorded option walls/flip')
      }))
    }
    if(cal && (levelIds.has(id)||(!estimates && profileIds.has(id)))) jobs.push(calendar(cal.start,t).then(v=>{Object.assign(data,v)}))
    if(levelIds.has(id)) notes.push(!cal?'no historical daily profile snapshot':id==='TV_PLAN'?'closed-day profiles and current-session footprint through cursor':'closed-day profiles; active week uses recorded OHLC only')
    if(levelIds.has(id) || id==='TV_BIG' || (estimates && (id==='TV_PROFILE' || id==='TV_PROFILE2'))){
      // Native S.ohlc for odds, IB and session bands is independent of the displayed chart's history depth.
      const beginning=id==='TV_BIG' ? blocks('big',t,t)[0].start : blocks('bars',-Infinity,t)[0].start
      jobs.push(sourceWindow(beginning,t).then(v=>{data.flowMinuteBars=v.flowSourceBars}))
    }
    jobs.push(sourceWindow(start,t).then(v=>{Object.assign(data,v)}))
    await Promise.all(jobs)
    return {...data,feedNote:notes.join(' · ')}
  }
}

export const load = loader(false)
export const loadVPS = loader(true)
