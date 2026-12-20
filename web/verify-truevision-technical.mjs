// node web/verify-truevision-technical.mjs ARCHIVE_DIR [--worker [http://127.0.0.1:PORT]]
// No network unless an isolated local replay API is explicitly selected. Only GET history and symbols.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import oracle from './src/replay/truevision/technical/fixtures/archive-oracle.cjs'
import {frame} from './src/replay/truevision/technical/fixtures/audit-frame.mjs'
const [archive,mode,origin]=process.argv.slice(2), root=fileURLToPath(new URL('.',import.meta.url))
if(origin)assert.ok(mode==='--worker'&&/^http:\/\/127\.0\.0\.1:\d+$/.test(origin),'isolated loopback HTTP origin required')
const source=name=>new URL('./src/replay/truevision/technical/fixtures/'+name,import.meta.url)
const json=v=>JSON.stringify(v),sha=b=>createHash('sha256').update(b).digest('hex')
const locked=JSON.parse(readFileSync(source('source-lock.json'))).hashes, bundles={}
async function compile(entry){
  const [result]=await build({configFile:false,root,logLevel:'error',build:{write:false,lib:{entry:root+entry,formats:['es']},rolldownOptions:{output:{codeSplitting:false}}}})
  const js=result.output.find(x=>x.type==='chunk').code;bundles[entry]=sha(js)
  return import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
}
const {runTrueVision}=await compile('src/replay/truevision/registry.ts')
const {IndicatorDrawingsPrimitive}=await compile('src/replay/indicator-drawings-primitive.ts')
let workerResult,listener
if(mode==='--worker'){
  globalThis.self={addEventListener:(_type,fn)=>{listener=fn},postMessage:msg=>{workerResult=msg}}
  await compile('src/replay/indicator-worker.ts')
}
const options={TV_VWAP:{period:'rth',src:'close',days:1,b2:false},TV_EMA5:{labels:true,on4:true,len4:17},DC_VWAPENV:{mode:'pct',b3:true},DC_ZIGZAG:{labels:true,mode:'pct',val:.05},DC_ADR:{align:'right',len:3},DC_REGCH:{bandColor:'#123456aa'},TV_PO3:{r1stack:true,r2:true},TV_IRWP:{wm:true,wmSymbol:true,interval:true,dailyOpen:'9:30',place:'edge'},VOL:{mode:'split',maType:'wma'}}
const params={DC_LINREG:[300],DC_REGCH:[30,1.7],DC_ICHI:[5,13,26],DC_STOCH:[7,2,2],MACD:[8,17,4],EMA:[3,17],MA:[4,27],RSI:[6,21],WMA:[2],HMA:[2]}
const sample=name=>JSON.parse(gunzipSync(readFileSync(source(name+'.json.gz'))))
const dec=sample('dec2-1010-ny'),prior=sample('nq-1m')
const scenes=[['prior',prior,0,prior.rows.length],['warmup1',dec,0,1],['warmup26',dec,0,26],['warmup27',dec,0,27],['warmup99',dec,0,99],['all',dec,0,3729],['rewindCustom',dec,430,3709,true],['returnToClose',dec,0,3729]]
const customDraw=['TV_IRWP','TV_PO3','DC_ADR','DC_REGCH','DC_ZIGZAG','DC_ICHI','VOL','TV_EMA5']
const errors=[],cases={}
function compare(name,expected,actual){const e=json(expected),a=json(actual),exact=e===a
  if(!exact){const i=expected.findIndex((v,j)=>json(v)!==json(actual[j])),at=i<0?expected.length:i;errors.push({name,at,expected:expected[at],actual:actual[at],nExpected:expected.length,nActual:actual.length})}
  return {count:expected.length,sha256:sha(e),exact}
}
function inputs(id,custom){if(!custom)return {};const p=params[id];return {...options[id],...p&&Object.fromEntries(p.map((v,i)=>['p'+(i+1),v])),...['EMA','MA','RSI'].includes(id)&&{preset:'Custom',p3:0,...id==='MA'&&{p4:0}}}}
const bar=([time,o,h,l,c,volume=0])=>({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume})
const sortPoints=pts=>pts.sort((a,b)=>a[0]-b[0]||(a[1]<b[1]?-1:a[1]>b[1]?1:0))
function savedBar(b){return [b.time,b.openTicks*.25,b.highTicks*.25,b.lowTicks*.25,b.closeTicks*.25,b.volume]}
async function localReplay(symbol){
  const {trueVisionHistory}=await compile('src/api/truevision-history.ts'),{decodeBarFrame}=await compile('src/api/binary-frame.ts')
  const requests=new Map(),refs=new Map(),studies={},minute=dec.rows.at(-1)[0],reference=symbol==='NQTV',at=reference?minute:minute+55,byTime=new Map(dec.rows.map(r=>[r[0],r]))
  const session=JSON.parse(gunzipSync(readFileSync(new URL('../reports/truevision-nq/levels-profiles-inputs/session.json.gz',import.meta.url))))
  const ohlc=s=>[s.o,s.h,s.l,s.c],days=session.days.map(d=>[d.t,ohlc(d.eth)]),weeks=session.weeks.map(w=>[w.t,ohlc(w)])
  const live=oracle.reference(archive,{...dec,days,weeks},{clock:reference?minute+59:at})
  async function get(path,params,decode){
    const url=path+'?'+new URLSearchParams(params);if(!requests.has(url))requests.set(url,fetch(origin+url).then(r=>{assert.ok(r.ok,`${url}: HTTP ${r.status}`);assert.notEqual(r.headers.get('X-Bars-Truncated'),'1');return decode(r)}));return requests.get(url)
  }
  const symbols=await get('/api/v1/symbols',{},r=>r.json()),meta=symbols.find(s=>s.symbol===symbol);assert.equal(meta.tickSize,.25)
  const chart=(symbol,tf,at,count,session)=>get('/api/v1/chart-bars/at',{symbol,tf,at,before:count,after:0,to:at,session},r=>r.json()).then(bs=>bs.filter(b=>b.time<=at))
  const minutes=(symbol,from,to)=>get('/api/v1/bars',{symbol,tf:'1m',from,to,limit:10080},async r=>{
    const b=decodeBarFrame(await r.arrayBuffer());return Array.from(b.ts,(time,i)=>({time,openTicks:b.open[i],highTicks:b.high[i],lowTicks:b.low[i],closeTicks:b.close[i],volume:b.volume[i]})).filter(b=>b.time>=from&&b.time<=to)
  })
  for(const id of Object.keys(cases.all.studies)){
    const {bars,dailyBars,supplemental}=await trueVisionHistory(meta,symbols,'1m',id,at,{},'eth',chart,minutes,!reference)
    const local=bars.map(savedBar),aligned=['SCR_Delta_EMA','VOL'].includes(id)
    let rows=local
    if(aligned){const gap=local.findLastIndex(r=>!byTime.has(r[0]));rows=local.slice(gap+1).map(r=>byTime.get(r[0]))}
    const higher=bs=>bs.map(b=>[b.time,savedBar(b).slice(1,5)]),s={tick:.25,rows,minutes:supplemental.minuteBars?.map(savedBar),days:higher(dailyBars),weeks:higher(supplemental.weeklyBars??[])}
    if(reference&&['TV_IRWP','DC_ADR'].includes(id))s.days=days.filter(([t])=>t+23*3600<=at).concat(s.days.filter(([t])=>t>days.at(-1)[0]))
    if(reference&&id==='TV_IRWP'){
      const settled=weeks.slice(0,-1).filter(([t])=>t+119*3600<=at)
      s.weeks=[...settled,...s.weeks.filter(([t])=>t>(settled.at(-1)?.[0]??-Infinity))]
    }
    const key=sha(json(s));if(!refs.has(key))refs.set(key,oracle.reference(archive,s,{clock:supplemental.cursorTs}))
    const ref=refs.get(key),expected=sortPoints(ref.figures[id]);await listener({data:{id:2,type:'run',payload:{script:id,context:{symbol,timeframe:'1m',bars,inputs:{},tickSize:.25,dailyBars,supplemental}}}})
    assert.ok(!workerResult.error,workerResult.error);const result=workerResult.value,actual=sortPoints(result.plots.map(p=>[p.time,p.key,p.value]))
    const tested=studies[id]={source:aligned?'captured OHLCV+delta at local chart timestamps':'local RBR1 history',window:supplemental.historyBounds,chartBars:bars.length,alignedBars:rows.length,minuteBars:s.minutes?.length,dailyBars:s.days.length,weeklyBars:s.weeks.length,inputSHA256:key,legend:result.legend,points:compare(`production/${id}:points`,expected,actual)}
    const native=sortPoints(live.figures[id]),paired=new Map(actual.map(([t,k,v])=>[t+':'+k,v]));let common=0,different=0,maxAbs=0
    for(const [t,k,v] of native){const a=paired.get(t+':'+k);if(a===undefined)continue;common++;if(a!==v){different++;maxAbs=Math.max(maxAbs,Math.abs(a-v))}}
    tested.nativeFeed={nativePoints:native.length,workerPoints:actual.length,paired:common,different,maxAbs,orderedExact:json(actual)===json(native)}
    if(customDraw.includes(id)){
      const l=frame(rows,{}),r=frame(rows,{});ref.draw(id,l.native);r.paint(IndicatorDrawingsPrimitive,result)
      const only=v=>id==='TV_EMA5'?v.filter(e=>e[0]==='text'):v;tested.draw=compare(`production/${id}:draw`,only(l.records),only(r.records))
      const nativeFrame=frame(dec.rows,{});live.draw(id,nativeFrame.native);tested.nativeFeed.drawExact=json(only(nativeFrame.records))===json(only(r.records))
      tested.nativeFeed.nativeDrawOperations=only(nativeFrame.records).length
      if(!tested.nativeFeed.drawExact){
        const n=only(nativeFrame.records),a=only(r.records),i=n.findIndex((v,j)=>json(v)!==json(a[j]));tested.nativeFeed.firstDifferentDraw={i,native:n[i],worker:a[i]}
        if(id==='TV_IRWP')tested.nativeFeed.weekOHLC={native:weeks,worker:s.weeks}
      }
    }
  }
  return {at,chart:reference?'NQTV 1m ETH minute-only reference':'NQ 1m ETH on 5s at :55',requests:[...requests.keys()],studies}
}
for(const [name,s,start,end,custom] of scenes){
  const rows=s.rows.slice(start,end),cursor=rows.at(-1)[0],bars=rows.map(bar),dailyBars=s.days.filter(([t])=>t+23*3600<=cursor).map(([t,q])=>bar([t,...q])),weeklyBars=s.weeks.filter(([t])=>t<=cursor).map(([t,q])=>bar([t,...q]))
  const view=custom?{spacing:4,visible:123,gutter:80}: {spacing:10},setting={...view,options:custom?options:{},params:custom?params:{}}
  const ref=oracle.reference(archive,{...s,rows},setting), studies={}
  for(const [id,expected] of Object.entries(ref.figures)){
    const ctx={bars,dailyBars,tickSize:.25,timeframe:'1m',symbol:'NQ',inputs:inputs(id,custom),supplemental:{session:'eth',minuteBars:bars,weeklyBars,cursorTs:cursor,deltaByTime:Object.fromEntries(rows.map(r=>[r[0],r[6]]))}}
    const result=runTrueVision(id,ctx), actual=result.plots.map(p=>[p.time,p.key,p.value]), tested=studies[id]={points:compare(`${name}/${id}:points`,sortPoints(expected),sortPoints(actual))}
    if(customDraw.includes(id)){
      const left=frame(rows,view),right=frame(rows,view);ref.draw(id,left.native);right.paint(IndicatorDrawingsPrimitive,result)
      // EMA5 uses the chart's line series on the port. Trace only its labels, and compare the full numeric lines above.
      const projected=r=>id==='TV_EMA5'?r.filter(x=>x[0]==='text'):r
      tested.draw=compare(`${name}/${id}:draw`,projected(left.records),projected(right.records))
    }
    if(['AO','SAR','MACD'].includes(id)){
      const got=result.draws[0]?.style.tvTechnical?.items??[]
      tested.glyphs=compare(`${name}/${id}:glyphs`,ref.glyphs(id),id==='SAR'?got.map(v=>v.slice(0,3)):got)
    }
    // Only this verified capture is in the production delta pack. Exercise the actual async
    // worker for all studies at the closed minute; don't use the test fixture to spoof its pack.
    if(listener&&name==='all'){
      const {deltaByTime:_,...sup}=ctx.supplemental;sup.cursorTs=cursor+55
      await listener({data:{id:1,type:'run',payload:{script:id,context:{...ctx,supplemental:sup}}}})
      assert.ok(!workerResult.error,workerResult.error);tested.workerPoints=compare(`${id}:worker`,expected,sortPoints(workerResult.value.plots.map(p=>[p.time,p.key,p.value])))
    }
  }
  assert.equal(Object.keys(studies).length,42);cases[name]={from:rows[0][0],through:cursor,bars:rows.length,rowsSha256:sha(json(rows)),camera:view,studies}
}
if(origin){cases.production=await localReplay('NQ');cases.referenceProduction=await localReplay('NQTV')}
console.log(JSON.stringify({command:'node web/verify-truevision-technical.mjs <archive>'+ (mode==='--worker'?' --worker':'')+(origin?' <isolated-loopback-origin>':''),node:process.version,bundles,sourceSHA256:locked,method:'Finite timestamp/key/value triples without rounding. AO/SAR/MACD glyph choices, eight overlay command streams (EMA5 text only); other chart-library series compared numerically, not rasterized. Frame axes and font metrics fixed; no PNG comparison. Source timer uses replay cursor. Eight fixture scenes share supplied as-of days and archived week snapshots. Optional API cases use actual Go history, built history planner and worker; same-input controls include causal replay weekly candles. nativeFeed compares actual worker to full Dec 2 original on native days/week snapshots independently; those observed differences do not set same-input pass/fail. Only GET requests; no user DB or OHLC writes.',customInputs:{options,params},cases,errors},null,2))
if(errors.length){console.error(JSON.stringify(errors.map(e=>({...e,expected:json(e.expected)?.slice(0,175),actual:json(e.actual)?.slice(0,175)})),null,2));process.exitCode=1}
