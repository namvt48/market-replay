import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {describe,expect,it} from 'vitest'
import type { TVContext } from '../contract'
import type { TVCanvas } from '../canvas'
import type { IndicatorRunResult } from '../../../api/types'
import {studies} from './index'
import {paintTechnicalOverlay} from './paint'
import {IndicatorDrawingsPrimitive} from '../../indicator-drawings-primitive'
import {frame} from './fixtures/audit-frame.mjs'

const fixtureDir=fileURLToPath(import.meta.url).replace(/[^/]+$/,'fixtures/')
const sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
type Summary={sha256:string;count?:number;points?:number}
type Shape=Record<string,Summary>
interface Golden {bars:number;rowsSha256:string;figures:Record<string,Summary>;geometry:Record<string,Shape>}
interface Sample {rows:number[][];days:[number,number[]][];weeks:[number,number[]][]}
const spec=Object.fromEntries(studies.map(s=>[s.id,s]))
function chartBar([time,o,h,l,c,volume=0]:number[]){return {time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume}}
function fixture(name:string){
  const sample:Sample=JSON.parse(gunzipSync(readFileSync(fixtureDir+name+'.json.gz')).toString()),golden:Golden=JSON.parse(readFileSync(fixtureDir+name+'.golden.json','utf8'))
  const bars=sample.rows.map(chartBar),dailyBars=sample.days.map(([t,q])=>chartBar([t,...q])),weeklyBars=sample.weeks.map(([t,q])=>chartBar([t,...q]))
  const ctx:TVContext={bars,dailyBars,tickSize:.25,timeframe:'1m',symbol:'NQ',inputs:{},supplemental:{session:'eth',deltaByTime:Object.fromEntries(sample.rows.map(r=>[r[0],r[6]])),minuteBars:bars,weeklyBars,cursorTs:bars.at(-1)!.time}}
  return {sample,golden,ctx}
}
function paint(result:IndicatorRunResult,ctx:TVContext){
  const height=40000, indices=new Map(ctx.bars.map((b,i)=>[b.time,i])),x=(t:number)=>indices.get(t)!*10,y=(v:number)=>height-v
  const paths:number[][][]=[],fills:number[][]=[],texts:unknown[][]=[];let path:number[][]=[]
  const recorder={save(){},restore(){},setLineDash(){},strokeRect(){},beginPath(){path=[]},closePath(){},moveTo(...p:number[]){path.push(p)},lineTo(...p:number[]){path.push(p)},stroke(){paths.push(path)},fill(){},fillRect(...p:number[]){fills.push(p)},fillText(...p:unknown[]){texts.push(p)},measureText(s:string){return {width:s.length*5}}}
  const canvas:TVCanvas={ctx:recorder as unknown as CanvasRenderingContext2D,height,width:ctx.bars.length*10+1000,barSpacing:10,visibleFrom:ctx.bars[0].time,visibleTo:ctx.bars.at(-1)!.time,x,y,priceAtY:y,reserveGutter:()=>0}
  for(const draw of result.draws){if(draw.style.tvTechnical)paintTechnicalOverlay(canvas,draw.style.tvTechnical);else if(draw.kind==='line')paths.push([[x(draw.t0),y(draw.y0)],[x(draw.t1!),y(draw.y1!)]])}
  return {paths,fills,texts}
}
for(const dataset of ['nq-1m','dec2-1010-ny'])describe(`TrueVision closed NQ minutes: ${dataset}`,()=>{
  const {sample,golden,ctx}=fixture(dataset)
  it('retains the exact source input rows and verifies every registered study',()=>{
    expect(sha(sample.rows)).toBe(golden.rowsSha256)
    expect(new Set([...Object.keys(golden.figures).map(k=>k.split(':')[0]),...Object.keys(golden.geometry)])).toEqual(new Set(studies.map(s=>s.id)))
  })
  for(const [name,expected] of Object.entries(golden.figures))it(`${name}: every finite plotted field on every bar matches source (7 decimals)`,()=>{
    const [id,preset]=name.split(':'),run=spec[id].run({...ctx,inputs:preset?{preset:'Vendor defaults'}:{}})
    const pts=run.plots.slice().sort((a,b)=>a.time-b.time||(a.key<b.key?-1:a.key>b.key?1:0)).map(p=>[p.time,p.key,+p.value.toFixed(7)])
    expect(pts.length).toBe(expected.points)
    expect(sha(pts)).toBe(expected.sha256)
  })
  for(const [id,shapes] of Object.entries(golden.geometry))it(`${id}: source drawing coordinates`,()=>{
    const got=paint(spec[id].run(ctx),ctx)
    for(const [key,expected] of Object.entries(shapes)){
      const rounded=JSON.parse(JSON.stringify(got[key as keyof typeof got],(_k,v)=>typeof v==='number'?+v.toFixed(7):v))
      expect(rounded.length,key).toBe(expected.count);expect(sha(rounded),key).toBe(expected.sha256)
    }
  })
})
// Original archive callback hashes for rewindCustom. Unlike the historical 7dp summaries these
// include the native dash, alpha, font, gutter, and partially visible swing before the first bar.
describe('original paint after a rewind and zoom on the December NQ capture',()=>{
  const {ctx,sample}=fixture('dec2-1010-ny'),rows=sample.rows.slice(430,3709),bars=ctx.bars.slice(430,3709)
  const cases=[
    ['DC_ADR',{align:'right',len:3},'7863428341a0d6ddcd2094f6eb750ece893d595aa5bc0144c1ec015b91015614'],
    ['DC_REGCH',{p1:30,p2:1.7,bandColor:'#123456aa'},'d4f28ad32212c941b569f2c5d5c749017198682f1298e86ea109efecc85c0350'],
    ['DC_ZIGZAG',{labels:true,mode:'pct',val:.05},'32e17272493380780a59b23731312598b2965541a48dfcedc19cefc310a0eda4'],
  ] as const
  for(const [id,inputs,hash] of cases)it(`${id} reproduces the source command stream`,()=>{
    const canvas=frame(rows,{spacing:4,visible:123,gutter:80})
    canvas.paint(IndicatorDrawingsPrimitive,spec[id].run({...ctx,bars,inputs,supplemental:{...ctx.supplemental,cursorTs:bars.at(-1)!.time}}))
    expect(sha(canvas.records)).toBe(hash)
  })
})
describe('replay boundaries',()=>{
  const {ctx}=fixture('nq-1m')
  it('uses sessionStats rounded minute HLC3 or actual bid/ask levels for the VWAP legend, independent of the plotted settings',()=>{
    const {ctx:dec}=fixture('dec2-1010-ny'), normal=spec.TV_VWAP.run(dec)
    expect(normal.legend).toBe('27400.10');expect(normal.plots.findLast(p=>p.key==='vwap')?.value).toBeCloseTo(27400.09644357333,9)
    const b=dec.bars.at(-1)!,data={...dec,bars:[b],supplemental:{minuteBars:[b],footprintByTime:{[b.time]:[[27400,1,2],[27401,3,0]]}}}
    expect(spec.TV_VWAP.run({...data,inputs:{src:'close'}}).legend).toBe('27400.50')
  })
  it('uses actual menu period, legend, and colour, not vendor template period/title',()=>{
    const ema=spec.EMA.run(ctx);expect(ema.legend).toBe(`EMA21: ${ema.plots.at(-1)!.value.toFixed(2)}`)
    expect(ema.plots.at(-1)).toMatchObject({lineWidth:1.4,color:'#f0a14a'})
  })
  it('styles the chosen MA line without changing its value or a sibling line',()=>{
    const data={...ctx,bars:ctx.bars.slice(0,55)},plain=spec.MA.run(data)
    const custom=spec.MA.run({...data,inputs:{strokeColor1:{r:17,g:34,b:51,a:.5},strokeWidth1:3}})
    expect(custom.plots.filter(p=>p.key==='ma1')).toEqual(plain.plots.filter(p=>p.key==='ma1'))
    expect(custom.plots.find(p=>p.key==='ma2')).toMatchObject({value:plain.plots.find(p=>p.key==='ma2')!.value,color:'#11223380',lineWidth:3})
  })
  it('retains zoom-dependent AO and MACD glyphs: rising is hollow; positive MACD can still be filled',()=>{
    for(const id of ['AO','MACD']){
      const small={...ctx,bars:ctx.bars.slice(0,90)},run=spec[id].run(small),pts=run.plots.filter(p=>p.key===id.toLowerCase())
      const g=run.draws[0].style.tvTechnical as {items:[number,number,number,boolean][]}
      expect(g.items).toEqual(pts.map((p,i)=>{const up=p.value>(pts[i-1]?.value??-Infinity);return [p.time,p.value,id==='AO'?(up?1:-1):Math.sign(p.value),up]}))
      if(id==='MACD')expect(g.items.some(([,v,,hollow])=>v>0&&!hollow)).toBe(true)
    }
  })
  it('only writes a Chikou close back to bar one when the 27th candle exists',()=>{
    expect(spec.DC_ICHI.run({...ctx,bars:ctx.bars.slice(0,26)}).plots.some(p=>p.key==='c')).toBe(false)
    expect(spec.DC_ICHI.run({...ctx,bars:ctx.bars.slice(0,27)}).plots.find(p=>p.key==='c')).toMatchObject({time:ctx.bars[0].time,value:ctx.bars[26].closeTicks*.25})
  })
  it('never silently substitutes absent delta with zero or evenly split volume',()=>{
    const partial={...ctx,bars:ctx.bars.slice(0,2),supplemental:{deltaByTime:{[ctx.bars[0].time]:0}}}
    expect(()=>spec.SCR_Delta_EMA.run(partial)).toThrow('Historical bar delta')
    const p=spec.VOL.run(partial).plots.filter(p=>p.key==='buy');expect(p.map(p=>p.value)).toEqual([ctx.bars[0].volume/2])
  })
  it('filters unavailable ETH days and retains supplied weekly snapshot semantics at the verified 09:37 cursor',()=>{
    const bars=ctx.bars.slice(0,938),cut={...ctx,bars,supplemental:{...ctx.supplemental,cursorTs:bars.at(-1)!.time}}
    const run=spec.TV_IRWP.run(cut),data=run.draws[0].style.tvTechnical as {sets:{n:number;c:{h:number;t:number}[]}[]}
    expect(run.plots.map(p=>p.value)).toEqual([27610.75,27012]);expect(data.sets.find(s=>s.n===10080)?.c.at(-1)?.h).toBe(27792.75)
    expect(data.sets.find(s=>s.n===1440)?.c.at(-1)?.t).toBe(1796166000)
  })
})
