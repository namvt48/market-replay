import {createHash} from 'node:crypto'
import {describe,it,expect} from 'vitest'
import type {TVContext} from '../contract'
import type {TVCanvas} from '../canvas'
import {studies} from '../options'
import {studies as levels} from '../levels'
import {paintOptionOverlay} from '../options/paint'
import {feedStatus,loadFeed} from './index'
import {archiveFor} from '../options/archive'
import {geometry} from './parity-axis.mjs'
import golden from './geometry.golden.json'
import original from '../options/option-market.fixture.json'

const dec2=1796224200, dec4=1796394600, eod=1796418000, hash=(s:unknown)=>createHash('sha256').update(JSON.stringify(s)).digest('hex')
const get=(id:string,at:number)=>loadFeed(id,'NQ','1m',at,at-3600)
async function context(id:string,rows:number[][],at:number,inputs:TVContext['inputs']={}):Promise<TVContext>{
  return {bars:rows.map(([time,o,h,l,c,volume])=>({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume})), dailyBars:[],symbol:'NQ',timeframe:'1m',tickSize:.25,inputs,
    supplemental:{...await get(id,at),cursorTs:at,optionStripWidth:0}}
}
describe('genuine dated TrueVision option inputs',()=>{
  it.each(Object.entries(golden.draws))('matches archived %s draw geometry',async(key,gold)=>{
    const id=key.split('@')[0],rows=golden.bars, c=await context(id,rows,dec2+55,id==='TV_ATRAIN'?{weekly:false}:id==='TV_LEVELS'?golden.levelInputs:key.endsWith('@intraday')?{mode:'live'}:{})
    const {canvas,points}=geometry(rows,id)
    for(const d of studies.find(s=>s.id===id)!.run(c).draws)paintOptionOverlay(canvas as unknown as TVCanvas,structuredClone(d.style.tvOptions))
    expect({commands:points.length,sha256:hash(points)}).toEqual(gold)
  })
  it.each(Object.entries(golden.panes))('matches the native %s calculator across the whole released tape',async(id,gold)=>{
    const ctx=await context(id,golden.tradeBars,eod+55),result=studies.find(s=>s.id===id)!.run(ctx)
    const byTime=new Map<number,Record<string,number>>()
    for(const p of result.plots){if(!byTime.has(p.time))byTime.set(p.time,{});byTime.get(p.time)![p.key]=p.value}
    const values=ctx.bars.map(b=>byTime.get(b.time)??{});expect({bars:values.length,sha256:hash(values)}).toEqual(gold)
  })
  it('uses the past-session archive for strike boards without admitting the next quarter-hour slice early',async()=>{
    const id='TV_GREEKS', quarter=dec4+15*60
    for (const [at,hm] of [[quarter+55,'09:45'],[quarter+54,'09:30']] as const) {
      const c=await context(id,golden.tradeBars.slice(0,16),at)
      const result=studies.find(s=>s.id===id)!.run(c)
      expect(result.legend).toBe(`GEX · QQQ 2026-12-04 ${hm} NY`)
      const surface=archiveFor(c.supplemental!.options,'NQ')!.days[0].surface!
      expect(surface.spot!.at(-1)![0]).toBe(hm==='09:45'?'09:45':'09:44')
      expect(Object.values(surface.slices.at(-1)![1]).every(row=>row.length===6)).toBe(true)
    }
  })
  it('restores spot/surface history on rewind, admits only closed minute rows and never crosses the day boundary',async()=>{
    const before=dec4+60+54, after=before+1
    for(const [at,expected] of [[after,2],[before,1],[after,2]]){
      const c=await context('TV_PREMFLOW',golden.tradeBars.slice(0,2),at), a=archiveFor(c.supplemental!.options,'NQ')!
      expect(a.days[0].tape).toHaveLength(expected); expect(a.conversionCloses?.rows).toHaveLength(expected)
      expect(studies.find(s=>s.id==='TV_PREMFLOW')!.run(c).plots.at(-1)?.time).toBe(dec4+(expected-1)*60)
    }
    for(const at of [dec4+54,eod+60,eod+86400])expect(await get('TV_PREMFLOW',at)).toBeUndefined()
    for(const id of ['TV_DARKPOOL','TV_UWFLOW','TV_UWDRIFT'])expect(await get(id,dec2+55)).toBeUndefined()
    expect(await get('TV_SMILE',dec2+54)).toBeUndefined(); expect(feedStatus('TV_SMILE','NQ','1m',dec2+59)).toBe('ready')
    expect(await loadFeed('TV_SMILE','MNQ','1m',dec2+59,dec2)).toBeUndefined();expect(await loadFeed('TV_SMILE','NQ','5m',dec2+59,dec2)).toBeUndefined()
    expect(await get('TV_LEVELS',eod+50)).toBeUndefined(); expect(await get('TV_LEVELS',eod+60)).toBeUndefined()
  })
  it.each(Object.entries(golden.snapshotDraws))('matches the original live %s painter only at its recorded observation',async(id,gold)=>{
    const rows=golden.tradeBars.filter(r=>r[0]<=original.anchor.barEpoch), c=await context(id,rows,original.now)
    const {canvas,points}=geometry(rows,id)
    for(const d of studies.find(s=>s.id===id)!.run(c).draws)paintOptionOverlay(canvas as unknown as TVCanvas,d.style.tvOptions)
    expect({commands:points.length,sha256:hash(points)}).toEqual(gold)
  })
  it('uses the recorded intraminute option conversion rather than the future NQ minute settlement',async()=>{
    const at=original.now,rows=golden.tradeBars.filter(r=>r[0]<=original.anchor.barEpoch),ctx=await context('TV_OPTLV',rows,at)
    expect(rows.at(-1)![4]).not.toBe(original.anchor.close)
    const {canvas,points}=geometry(rows,'TV_OPTLV');const p=studies.find(s=>s.id==='TV_OPTLV')!.run(ctx).draws[0].style.tvOptions
    paintOptionOverlay(canvas as unknown as TVCanvas,p)
    expect(points.filter(c=>c[0]==='fillText').map(c=>[c[1],c[3]])).toEqual(original.expected.optionLevels.map(r=>[r.label,canvas.y(r.y)]))
    expect(await get('TV_HAU',at-1)).toBeUndefined();expect(await get('TV_HAU',at+23)).toBeUndefined()
  })
  it('does not use today’s VIX as the prior close',async()=>{
    const c=await context('TV_ER',golden.bars,dec2+59),r=levels.find(s=>s.id==='TV_ER')!.run(c)
    expect(r.draws[0].style.tvLevels).toMatchObject({data:{open:golden.er.open,vix:19.25,now:19.03,pts:expect.closeTo(golden.er.pts,10)}})
  })
})
