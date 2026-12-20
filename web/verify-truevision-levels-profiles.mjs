// node web/verify-truevision-levels-profiles.mjs ARCHIVE_DIR [CAPTURE_DIR] [http://127.0.0.1:PORT] > report.json
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { createServer } from 'vite'
import { nativeStudyOracle, sha } from './src/replay/truevision/levels/paired-source.mjs'
import { camera } from './src/replay/truevision/levels/paired-camera.mjs'
import { productionWorker } from './src/replay/truevision/levels/paired-worker.mjs'

const [archive, captures=fileURLToPath(new URL('../reports/truevision-nq/levels-profiles-inputs/',import.meta.url)), endpoint] = process.argv.slice(2)
if (!archive) throw new Error('Supply the verified archive directory')
const locks={session:'9eed305f9c493933c1e040f56c81be237e30594fcd5d3c57d1dfb5512af9ed02',footprints:'c429298bf4defe160dbfa46a022cabc6b1e446d4bd238af7facb0ad687d0fdd5','peer-vix':'6d83b2543defb4a198b03216bf2d70311442de450830cedafb214f3c56033b92'}
function capture(kind){const file=join(captures,kind+'.json'), bytes=existsSync(file)?readFileSync(file):gunzipSync(readFileSync(file+'.gz'));assert.equal(sha(bytes),locks[kind],file);return JSON.parse(bytes)}
const snap=capture('session'), fp=capture('footprints'), peer=capture('peer-vix'), cut=snap.cursor
for(const f of [snap,fp,peer]) {assert.equal(f.cursor,1796224200);assert.equal(f.frame,'1m');assert.equal(f.session,'ETH');assert.deepEqual(f.snapshotTail,snap.snapshotTail)}
const rows=fp.rows.map(([row])=>row), lv=new Map(fp.rows.map(([[t],prices])=>[t,prices])); assert.deepEqual(rows.at(-1),snap.snapshotTail)
assert(rows.every((r,i)=>!i || r[0]>rows[i-1][0]));assert(snap.days.every(d=>d.t+23*3600<=cut));assert(snap.weeks.every(w=>w.t<=cut))
for(const [r,levels] of fp.rows){let bids=0,asks=0;for(const [b,a] of Object.values(levels)){bids+=b;asks+=a};assert.equal(asks+bids,r[5]);assert.equal(asks-bids,r[6])}
const bar=([time,o,h,l,c,volume])=>({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume})
const list=rows.map(([t,open,high,low,close,volume,delta])=>({timestamp:t*1000,open,high,low,close,volume,delta})), bars=rows.map(bar)
const supplemental={cursorTs:cut, days:snap.days,weeks:snap.weeks,profileSnapshot:{asOf:cut,days:snap.days,eth:snap.eth,rth:snap.rth},
  deltaByTime:Object.fromEntries(rows.map(r=>[r[0],r[6]])),footprintByTime:Object.fromEntries([...lv].map(([t,prices])=>[t,Object.entries(prices).map(([p,[b,a]])=>[+p,b,a])])),
  peerBars:peer.esRows.map(bar),vixRows:peer.vixRows,session:'eth'}
assert(peer.esRows.every(r=>r[0]<=cut));assert(peer.vixRows.every(r=>r[0]<=cut))
const context={bars,dailyBars:[],timeframe:'1m',inputs:{},tickSize:0.25,symbol:'NQ',supplemental}
const wallTime=Date.parse(snap.observed), snapshot={...snap,ohlc:rows,symbol:'NQ',last:rows.at(-1)[4]}
const native=nativeStudyOracle(archive,snapshot,list,lv,wallTime,{es:peer.esRows,vix:peer.vixRows})
// Independent reference for this pinned capture: sum its actual footprint from the week open,
// corroborate completed sessions against the native whole-point histograms, then run native VA.
function causalPlanSnapshot() {
  const w=snap.weeks.at(-1), tape=rows.filter(r=>r[0]>=w.t), prof={}
  assert.equal(tape[0][0],w.t);assert.equal(tape.at(-1)[0],cut)
  const completed=snap.days.filter(d=>d.t>=w.t).map(d=>({d,bins:{}}));let day=0
  for(const r of tape){
    while(day<completed.length && completed[day].d.t+23*3600<=r[0])day++
    const bucket=completed[day]?.d.t<=r[0]?completed[day].bins:null
    for(const [p,[b,a]] of Object.entries(lv.get(r[0]))){
      const ticks=+p/snap.tick, price=ticks%8===2 ? Math.floor(+p) : Math.round(+p)
      prof[price]=(prof[price]??0)+b+a
      if(bucket)bucket[price]=(bucket[price]??0)+b+a
    }
  }
  assert.equal(snap.tick,.25);for(const {d,bins} of completed)assert.deepEqual(bins,d.prof)
  const source=readFileSync(join(archive,'source/replay2.js'));assert.equal(sha(source),'b4884ec3db8e31c337e7e173a4210ec3a83357525ab130c6d609bc41a6f5596a')
  const [poc,vah,val]=runInNewContext(source.toString().split(/\r?\n/).slice(27,37).join('\n')+';valueArea(prof)',{prof},{timeout:1000})
  const active={t:w.t,w:w.w,o:tape[0][1],h:Math.max(...tape.map(r=>r[2])),l:Math.min(...tape.map(r=>r[3])),c:tape.at(-1)[4],poc,vah,val}
  assert.notDeepEqual(active,w,'fixture must distinguish the final week from the causal week')
  return {...snapshot,weeks:[...snap.weeks.slice(0,-1),active]}
}
const causalSnapshot=causalPlanSnapshot(),planOracle=nativeStudyOracle(archive,causalSnapshot,list,lv,wallTime)
const web=fileURLToPath(new URL('.',import.meta.url)), catalog=JSON.parse(readFileSync(join(web,'src/replay/truevision/catalog.json')))
const familyIds=Object.keys(catalog).filter(k=>['Levels','Time','Volume profile','FlowEdge','Panel'].includes(catalog[k][1])).sort()
const server=await createServer({root:web,configFile:false,logLevel:'error',server:{middlewareMode:true,hmr:false,watch:null},appType:'custom'})
const mod=name=>server.ssrLoadModule(`/src/replay/truevision/${name}.ts`)
const json=x=>JSON.stringify(x,(_,v)=>{if(typeof v!=='number')return v;assert(Number.isFinite(v),'non-finite canvas command');return +v.toFixed(7)})
function summary(ar){return {count:ar.length,digest:sha(json(ar))}}
function compare(a,b){const ref=summary(a),local=summary(b);if(ref.digest===local.digest)return {...ref,match:true};const i=a.findIndex((x,i)=>json(x)!==json(b[i])),j=i<0?a.length:i;return {reference:ref,local,match:false,firstMismatch:{index:j,reference:a[j],actual:b[j]}}}
const matrix={},missing={}
let worker;const nativeWindows=new Map(),prod={},status=views=>Object.values(views).some(v=>!v.match)?'mismatch':Object.values(views).some(v=>v.count)?'verified':'empty-only'
try {
  const [{studies:levels},{studies:profiles},{paintLevelOverlay},{paintProfileOverlay}]=await Promise.all(['levels/index','profiles/index','levels/paint','profiles/paint'].map(mod))
  const all=[...levels,...profiles];assert.deepEqual(all.map(s=>s.id).sort(),familyIds)
  function paint(id,result,c){
    if(id==='TV_DYN')return result.plots.map(p=>['point',p.time,p.key.slice(1).toLowerCase(),p.value]);const style=result.draws[0]?.style
    if(style?.tvLevels)paintLevelOverlay(c,style.tvLevels);else if(style?.tvProfile)paintProfileOverlay(c,style.tvProfile);else throw Error(result.draws[0]?.label??result.legend??'no drawing payload')
    return c.events
  }
  if(endpoint) worker=await productionWorker(web,server,endpoint)
  for(const {id,run} of all){
    const item=matrix[id]={family:catalog[id][1],views:{}};try {
      const output=structuredClone(run(context));const isTime=['TV_QT','TV_CLS','TV_CLSNY'].includes(id)
      for(const [key,from,top,scale] of [['history',0,28100,0.65],['close',rows.length-160,27620,1.8]]) {
        const make=()=>camera(rows,from,isTime?64:800,top,scale)
        const oracle=id==='TV_PLAN'?planOracle:native, local=paint(id,output,make())
        item.views[key]=compare(oracle(id,make()),local)
        if(id==='TV_PLAN')(item.finalWeekNegativeControl??={})[key]=compare(native(id,make()),local)
        if(id==='TV_DYN')break
      }
      if(id==='TV_PLAN')assert(Object.values(item.finalWeekNegativeControl).every(v=>!v.match),'final-week leak must change geometry on both fixture cameras')
      if(id==='DC_GAPS') {
        // At the final cursor both real opening gaps are filled and the default hides them.
        // At the second ETH open the 64-point gap is still open, with all prior bars retained.
        const n=rows.findIndex(r=>r[0]===1796166000)+1;assert(n>1)
        const prefix=rows.slice(0,n), end=prefix.at(-1)[0], make=()=>camera(prefix,n-80,800,27620,1.8)
        const gapRef=nativeStudyOracle(archive,{symbol:'NQ',ohlc:prefix,tick:0.25,last:prefix.at(-1)[4]},list.slice(0,n),new Map(),wallTime)
        const ref=gapRef(id,make()), c=make(), result=run({...context,bars:bars.slice(0,n),supplemental:{cursorTs:end}})
        paintLevelOverlay(c,structuredClone(result.draws[0].style.tvLevels));assert(ref.some(e=>e[0]==='text' && e[1]==='gap 256t'))
        item.views.openingGap={cursor:end,...compare(ref,c.events)}
      }
      item.status=status(item.views)
    } catch(e){item.status='error';item.error=String(e)}
    if(worker){const w=prod[id]={views:{},fullHistoryViews:{}};try{
      const {result,ingress,requests}=await worker.run(id,cut);Object.assign(w,{ingress,requests,legend:result.legend})
      const n=rows.findIndex(r=>r[0]===ingress.first),window=rows.slice(n);assert(n>=0);assert.equal(window.length,ingress.bars);assert.equal(ingress.sha256,sha(JSON.stringify(bars.slice(n))))
      if(!nativeWindows.has(n)) nativeWindows.set(n,n===0?native:nativeStudyOracle(archive,snapshot,list.slice(n),lv,wallTime,{es:peer.esRows,vix:peer.vixRows}))
      const bounded=nativeWindows.get(n),height=['TV_QT','TV_CLS','TV_CLSNY'].includes(id)?64:800
      const causal=id==='TV_PLAN'?(n===0?planOracle:nativeStudyOracle(archive,causalSnapshot,list.slice(n),lv,wallTime)):null
      if(causal){w.finalWeekNegativeControl={};w.nativeActiveWeek=snap.weeks.at(-1);w.causalActiveWeek=causalSnapshot.weeks.at(-1)}
      for(const [key,from,top,scale] of [['history',0,28100,.65],['close',window.length-160,27620,1.8]]){
        const make=()=>camera(window,from,height,top,scale),local=paint(id,result,make());w.views[key]=compare((causal??bounded)(id,make()),local)
        if(causal)w.finalWeekNegativeControl[key]=compare(bounded(id,make()),local)
        if(n===0)w.fullHistoryViews[key]=w.views[key]
        else {const whole=camera(rows,n+from,height,top,scale);let full=(causal?planOracle:native)(id,whole);if(id==='TV_DYN')full=full.filter(e=>e[1]>=ingress.first);w.fullHistoryViews[key]=compare(full,local)}
        if(id==='TV_DYN')break
      }
      if(id==='DC_GAPS'){const end=item.views.openingGap.cursor,n=rows.findIndex(r=>r[0]===end)+1,head=rows.slice(0,n),{result}=await worker.run(id,end);const actual=summary(paint(id,result,camera(head,n-80,800,27620,1.8))),ref=item.views.openingGap
        w.views.openingGap=w.fullHistoryViews.openingGap={cursor:end,...actual,match:ref.count>0&&ref.digest===actual.digest}}
      w.status=status(w.views);w.fullHistoryStatus=status(w.fullHistoryViews)
    }catch(e){w.status='error';w.error=String(e)}}
  }
  const byId=Object.fromEntries(all.map(s=>[s.id,s]))
  for(const [id,removed,label] of [['TV_ER','vixRows',/VIX close unavailable/],['TV_SSMT','peerBars',/no ES bars/],['TV_HVN','footprintByTime',/needs historical bid\/ask/],['TV_TPO','minuteBars',/needs historical 1-minute/]]){
    const s={...supplemental};delete s[removed];const r=byId[id].run({...context,supplemental:s,timeframe:id==='TV_TPO'?'5m':'1m'}),d=r.draws[0];let text=d?.label
    if(d?.style.tvProfile){const c=camera(rows,rows.length-160,800,27620,1.8);paintProfileOverlay(c,d.style.tvProfile);const events=c.events;assert(events.every(e=>e[0]==='text'),id+' fabricated numeric geometry');text=events.map(e=>e[1]).join(' ')}
    missing[id]={removed,message:text,verified:!r.plots.length && label.test(text)}
  }
  // With no session packet, real per-minute rows remain a valid, labelled source of numeric geometry.
  const {profileSnapshot:withheld,...measured}=supplemental
  const sessionRun=byId.TV_PROFILE.run({...context,supplemental:measured}), sessionDraw=sessionRun.draws[0].style.tvProfile
  const fromRows=sessionDraw.prepared.reconstructed, fromSnapshot=byId.TV_PROFILE.run(context).draws[0].style.tvProfile.prepared.snapshot
  assert.deepEqual(fromRows.ps.map(p=>[p,...fromRows.rows.get(p)]),fromSnapshot.ps.map(p=>[p,...fromSnapshot.rows.get(p)]))
  const profileView=camera(rows,rows.length-160,800,27620,1.8);paintProfileOverlay(profileView,sessionDraw)
  missing.TV_PROFILE={removed:'profileSnapshot',message:sessionRun.legend,verified:sessionDraw.prepared.snapshot===null && profileView.events.some(e=>e[0]==='fillRect') && /From loaded session bars · bid\/ask footprint/.test(sessionRun.legend)}
  const noBars=[];for(const {id,run} of all){const r=run({...context,bars:[],dailyBars:[],supplemental:{cursorTs:cut}});if(!r.plots.length&&!r.draws.length)noBars.push(id)}
  missing.emptyPrimary={ids:noBars,verified:noBars.length===all.length,description:'No bars: no geometry and no series, independent of positive parity counts.'}
  const noFootprint={...measured};delete noFootprint.footprintByTime;delete noFootprint.deltaByTime
  for(const id of ['TV_PROFILE','TV_PROFILE2','TV_DYN','TV_FE_RANGE','TV_FE_SWING','TV_PANEL_VP','TV_PANEL_VP2','TV_PANEL_DP','TV_PANEL_DP2']){
    const r=byId[id].run({...context,supplemental:noFootprint});missing[id+':estimate']={message:r.legend,verified:/OHLCV estimate/.test(r.legend)&&!/^bid\/ask footprint/.test(r.legend),description:'When original footprint is withheld, fallback is explicitly labeled an estimate, not measured bid/ask. Not a genuine-feed pass.'}
  }
  if(worker){
    const off=JSON.parse(readFileSync(join(web,'../reports/truevision-nq/nqtv-inventory.json'))).to
    const {fetchSymbols}=await server.ssrLoadModule('/src/api/client.ts'), markets=await fetchSymbols()
    const es=markets.find(m=>m.symbol==='ES')?.ranges['1m'];assert(es,'HVN off-feed control requires the real ES minute master')
    // NQTV has full footprint coverage; missing ES/VIX is tested separately from missing footprints on ES.
    for(const [id,symbol,t] of [['TV_ER','NQTV',off],['TV_SSMT','NQTV',off],['TV_HVN','ES',es.to]]){
      const cursor=t+(symbol==='ES'?55:0),{ingress,result}=await worker.run(id,cursor,symbol),messages=[result.legend,...result.draws.map(d=>d.label)].filter(Boolean)
      missing[id+':workerOffFeed']={symbol,cursor,chartTail:ingress.last,bars:ingress.bars,messages,verified:ingress.symbol===symbol&&ingress.last===t&&ingress.bars>0&&!result.plots.length&&result.draws.every(d=>d.kind==='screenText'&&!d.style?.tvLevels&&!d.style?.tvProfile)&&messages.some(m=>/No feed|no ES bars|unavailable/i.test(m))}}
  }
} finally {await worker?.close();await server.close()}
const verified=familyIds.filter(k=>matrix[k].status==='verified').length
console.log(JSON.stringify({command:'node web/verify-truevision-levels-profiles.mjs <verified-archive> reports/truevision-nq/levels-profiles-inputs'+(worker?' <loopback-Go-origin>':''),origin:snap.origin,archiveManifestSHA256:'9fa4aaab5a144c9f2db9d610f4007edd06f2c597207465b64bbde608be1d2d07',scope:'Independent pinned native callback versus actual default study/series and paint commands. In production mode: Go API → runIndicator history selection → compiled indicator-worker in a worker thread → series/paint. Worker bounded parity retains native minute tape and snapshots; fullHistoryViews contrasts original chart warm-up over the same visible interval. Controlled NY dark pane axes/font widths/panel-local coordinates, not a pixel-diff or physical DOM layout. Canvas coordinates compared to 7 decimal places. No synthetic auxiliary data.',
  worker:worker?{bundle:worker.digest,symbol:'NQTV',verified:Object.values(prod).filter(w=>w.status==='verified').length,fullHistoryVerified:Object.values(prod).filter(w=>w.fullHistoryStatus==='verified').length,matrix:prod}:undefined,
  cursor:cut,observed:snap.observed,frame:'1m',session:'ETH',instrument:'cme|NQ',bars:rows.length,fpMinutes:lv.size,dayRecords:snap.days.length,weekRecords:snap.weeks.length,
  esBars:peer.esRows.length,vixBars:peer.vixRows.length,sha256:locks,verified,familyTotal:familyIds.length,catalogTotal:Object.keys(catalog).length,matrix,missing},null,2))
if(verified!==familyIds.length||Object.values(missing).some(v=>!v.verified)||Object.values(prod).some(w=>w.status!=='verified'))process.exitCode=1
