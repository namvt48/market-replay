// node web/verify-truevision-range-close.mjs ARCHIVE_DIR CAPTURE_DIR > range-at-101055.json
// Replays source from the digest-locked local archive, never executes a page or fetches data.
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { sourceOracle } from './src/replay/truevision/range/fixtures/source-oracle.mjs'
import { camera } from './src/replay/truevision/range/fixtures/trace.mjs'
import { byKind, diff, etDate, features, fromOracle, inWindow, levels, overlapsBoundary, sha, stable, tickRow, candleFields } from './src/replay/truevision/range/fixtures/close-features.mjs'

const [archiveDir,captureDir,productionFile]=process.argv.slice(2)
if(!captureDir) throw Error('Usage: node web/verify-truevision-range-close.mjs ARCHIVE_DIR CAPTURE_DIR [PRODUCTION_JSON]')
const oracle=sourceOracle(archiveDir), digests={}
function read(name,path=join(captureDir,name)) {
  assert.ok(statSync(path).size<=64*1024*1024,'capture size cap')
  const b=readFileSync(path);digests[name]=sha(b);return JSON.parse(b)
}
const prod=read('prod-101055.json',productionFile), replay=read('truevision-replay.json'), prior=read('live-reference.json')
const fresh=existsSync(join(captureDir,'remote-101055.json'))?read('remote-101055.json'):null
const cursor=1796224255, minute=1796224200, observed=replay.result.find(r=>r.t===minute)
assert.deepEqual([prod.cursor,prior.cursor,prior.tail,observed.chartEnd,observed.snapshotEnd],[cursor,minute,minute,minute,minute])
assert.equal(replay.feed,'cme|NQ');assert.equal(replay.chart,replay.bars.length)
assert.deepEqual(oracle.ids.sort(),Object.keys(prod.runs).sort());assert.equal(oracle.ids.length,8)
const remote={chart:replay.bars.map(r=>r.slice(0,6)),minutes:replay.bars.map(r=>r.slice(0,6)),days:replay.days.filter(d=>d.t+23*3600<=minute)}
assert.equal(remote.chart[0][0],1795993200);assert.deepEqual(remote.chart.at(-1),observed.row.slice(0,6))
assert.deepEqual(tickRow(prod.closed),remote.chart.at(-1));assert.deepEqual(prod.errors,[])
function bounds(rows,get) {return rows.length?[get(rows[0]),get(rows.at(-1))]:null}
const timeOf=(k,r)=>k==='days'?r.t:r[0]
function describe(input) {
  return Object.fromEntries(Object.entries(input).map(([k,v])=>{
    assert.ok(v.length<=30000&&v.every((r,i)=>!i||timeOf(k,r)>timeOf(k,v[i-1])),`${k} seed must be ordered and bounded`)
    const span=bounds(v,r=>timeOf(k,r));assert.ok(!span||span[1]<=minute,'no post-cursor data')
    return [k,{count:v.length,span,sha256:sha(stable(v))}]
  }))
}
function intersect(a,b) {return a&&b?[Math.max(a[0],b[0]),Math.min(a[1],b[1])]:null}
function clip(input,w) {
  return Object.fromEntries(Object.entries(input).map(([k,rows])=>[k,rows.filter(r=>w[k]&&timeOf(k,r)>=w[k][0]&&timeOf(k,r)<=w[k][1])]))
}
function inspect(id,input,at) {
  const {raw,options,canvas}=oracle.inspect(id,input.chart,input.minutes,input.days,at)
  const p=fromOracle(id,raw,options,input.chart)
  return {p,raw,canvas,records:features(p)}
}
function shape(id,raw) {
  return id==='TV_ASIA'?{...raw,c7:raw.c7.map(candleFields)}:raw
}
const failures=[]
function check(a,b,label) {
  const ok=stable(a)===stable(b);if(!ok)failures.push(label)
  return ok?{exact:true}:{exact:false,sourceDigest:sha(stable(a)),actualDigest:sha(stable(b)),sourceSample:stable(a).slice(0,450),actualSample:stable(b).slice(0,450)}
}
const freshInput=fresh?{chart:fresh.bars.map(r=>r.slice(0,6)),minutes:fresh.bars.map(r=>r.slice(0,6)),days:fresh.days.filter(d=>d.t+23*3600<=minute)}:null
if(fresh){
  assert.deepEqual([fresh.feed,fresh.timeframeMinutes,fresh.cursor,fresh.chartEnd,fresh.snapshotEnd],['NQ',1,minute,minute,minute])
  assert.deepEqual(Object.values(fresh.forward),[minute+60,minute+60,minute+60]);assert.deepEqual(fresh.row,observed.row)
  assert.deepEqual(fresh.chartTimes,fresh.bars.map(r=>r[0]));assert.deepEqual(fresh.bars,replay.bars);assert.deepEqual(freshInput.days,remote.days)
  for(const k of ['ixr','range'])assert.equal(fresh.scriptSha256[k],oracle.hashes[k])
}
const remoteDesc=describe(remote), freshDesc=freshInput&&describe(freshInput)
const report={market:'NQ / ETH / 1m',marketReplayCursor:cursor,trueVisionMinute:minute,timeZone:'America/New_York',
  replay:{previousStepAndBack:replay.result.map(({t,chartEnd,snapshotEnd,row})=>({t,chartEnd,snapshotEnd,row})),marketReplay5sTimeline:prod.timeline,closed:prod.closed,
    sourceSeed:remoteDesc,freshSeed:freshDesc,freshWitness:fresh?{cursor:fresh.cursor,chartEnd:fresh.chartEnd,snapshotEnd:fresh.snapshotEnd,forward:fresh.forward,row:fresh.row,
      method:fresh.method,scriptSha256:fresh.scriptSha256,defaults:fresh.optDefaultMatch,drawErrors:fresh.drawErrors}:null},inputSHA256:digests,originalSourceSHA256:oracle.hashes,
  method:{control:'Archived VM default draw on the exact production chart, raw ETH minutes and closed ETH daily input. Worker payload replayed by the port painter only on the actual side. Canvas trace uses a synthetic axis; not pixel identity.',
    records:'One semantic record per timestamped mark/box/window/line/date, or base profile/range snapshot. GBR preopen candle recolors included and broken out separately. SDR compares all state fields in the control, but only fields used by its draw across feeds.',
    coverage:'Natural seeds retained. Origin in the common chart interval, or raw-minute ET date for CB, raw-minute interval for base snapshots, closed-daily interval for NWOG. Older/inaccessible origins counted by type; left-edge crossers counted separately. Extensions beyond the tail are logical minute slots, not observations.',
    numeric:'Exact numeric/field equality and multiplicities first. Secondary display rule rounds only Time Windows offset to 0.01 points; not a pixel test. Current day means feature origin on Dec 2 ET; active week and NDOG levels are also shown even if created earlier.',
    historyControl:'Re-run each feed after independently trimming input channels to common start/end times. Compare trimmed source/local and compare trimmed local against natural local; never trim before the main comparison.'},studies:{}}
const webRoot=fileURLToPath(new URL('.',import.meta.url))
const vite=await createServer({root:webRoot,configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'})
function compare(id,source,local,w) {
  const sourceIn=source.filter(r=>inWindow(id,r,w)),localIn=local.filter(r=>inWindow(id,r,w))
  const sOut=source.filter(r=>!inWindow(id,r,w)),lOut=local.filter(r=>!inWindow(id,r,w))
  const today=r=>etDate(r.t)==='2026-12-02'
  const cross=rows=>rows.filter(r=>overlapsBoundary(r,w))
  const overlap=diff(sourceIn,localIn)
  return {sourceTotal:source.length,localTotal:local.length,sourceInByKind:byKind(sourceIn),localInByKind:byKind(localIn),
    outside:{source:sOut.length,local:lOut.length,sourceByKind:byKind(sOut),localByKind:byKind(lOut),
      ...(id==='IXR_NWOG'||id==='IXR_CBMOR'?{sourceRecords:sOut,localRecords:lOut}:{}),sourceLeftCrossing:cross(sOut),localLeftCrossing:cross(lOut)},
    overlap,currentDay:diff(sourceIn.filter(today),localIn.filter(today))}
}
function reference(id,ref) {
  const raw=fresh?.states?.[id]
  if(raw==null)return {p:ref.p,records:ref.records,origin:'pinned original on saved replay',live:{observed:false,reason:fresh?.drawErrors?.[id]??'no raw observation'}}
  assert.equal(fresh.optDefaultMatch[id],true)
  const p=fromOracle(id,raw,ref.p.o,freshInput.chart)
  return {p,records:features(p),origin:'fresh replay callback / native calculation',
    live:{observed:true,rawMemoVersusPinned:check(shape(id,ref.raw),shape(id,raw),id+' fresh memo')}}
}
// Shared inputs are recorded once across the eight jobs. Include every differing bar in each
// channel's common interval, not just inputs of mismatching study marks.
const feedPairs={}
function feedPair(k,r,l) {
  const key=k+':'+sha(stable([r,l]));if(key in feedPairs)return key
  const rows=v=>new Map(v.map(x=>[timeOf(k,x),x])), a=rows(r),b=rows(l)
  const sourceOnly=r.filter(x=>!b.has(timeOf(k,x))),localOnly=l.filter(x=>!a.has(timeOf(k,x)))
  const differing=r.filter(x=>b.has(timeOf(k,x))&&stable(x)!==stable(b.get(timeOf(k,x)))).map(source=>({source,local:b.get(timeOf(k,source))}))
  feedPairs[key]={source:r.length,local:l.length,common:a.size-sourceOnly.length,sourceOnly,localOnly,differing};return key
}
function oldCheck(id,source) {
  switch(id) {
    case 'IXR_NWOG':return {scope:'newest gap only',...check(source.raw[0],observed.nwog,id+' saved gap')}
    case 'IXR_GBR69':return {scope:'raw profile',...check(source.raw,observed.range,id+' saved profile')}
    case 'TV_DTT':return {scope:'raw lines and marks',...check(source.raw,prior.dtt,id+' saved DTT')}
    case 'TV_ASIA':return {scope:'raw state, chart-only metadata omitted from c7',...check(shape(id,source.raw),shape(id,prior.asia),id+' saved Asia')}
    default:return {scope:'not in original saved live readouts'}
  }
}
try {
  const {paintRangeOverlay}=await vite.ssrLoadModule('/src/replay/truevision/range/paint.ts')
  for(const id of oracle.ids){
    const run=prod.runs[id], p=run.p
    assert.deepEqual([run.tf,run.session,run.symbol,p.id,p.tick,p.symbol,run.cursor],['1m','eth','NQ',id,.25,'NQ',cursor])
    assert.deepEqual(p.times,run.bars.map(b=>b.time));assert.deepEqual(tickRow(run.bars.at(-1)),remote.chart.at(-1))
    const chart=run.bars.map(tickRow),minutes=run.minuteBars?.map(tickRow)??chart
    const input={chart,minutes,days:run.dailyBars.filter(d=>d.time+23*3600<=cursor).map(d=>({t:d.time,eth:{o:d.openTicks/4,c:d.closeTicks/4}}))}
    const seed=describe(input), w=Object.fromEntries(Object.entries(seed).map(([k,v])=>[k,intersect(v.span,remoteDesc[k].span)]))
    const ref=inspect(id,remote,minute), control=inspect(id,input,cursor), cam=camera(chart)
    paintRangeOverlay(cam,p)
    const primary=reference(id,ref), records=features(p), natural=compare(id,primary.records,records,w)
    const clipped=clip(input,w), clippedRef=clip(remote,w), bounded=inspect(id,clipped,cursor), boundedRef=inspect(id,clippedRef,minute)
    const inputPairs=Object.fromEntries(Object.keys(w).filter(k=>w[k]).map(k=>[k,feedPair(k,clippedRef[k],clipped[k])]))
    const inScope=r=>inWindow(id,r,w), chartOnly=r=>r.kind!=='preopenCandle'
    report.studies[id]={seed,rawMinutes:run.minuteBars?'supplemental':'1m chart',historyBounds:run.historyBounds,overlapInput:w,
      control:{options:check(control.p.o,p.o,id+' effective options'),state:check(control.p.state,p.state,id+' state'),
        ...(id==='IXR_GBR69'?{preopenCandles:check(control.p.candles,p.candles,id+' candles'),dev:check(control.p.dev,p.dev,id+' dev')}:{ }),
        canvas:{archived:control.canvas,productionPayload:cam.summarize(),...check(control.canvas,cam.summarize(),id+' painter')}},
      inputPairs,savedLive:oldCheck(id,ref),freshLive:primary.live,naturalSource:primary.origin,natural,
      ...(id==='IXR_GBR69'?{numericProfileOnly:diff(primary.records.filter(chartOnly),records.filter(chartOnly))}:{}),
      ...(id==='IXR_NWOG'?{activeWeek:diff(primary.records.slice(0,1),records.slice(0,1)),defaultSelectedWeeks:diff(primary.records.slice(0,p.o.count),records.slice(0,p.o.count))}:{}),
      historyControl:{commonSeedSourceVersusLocal:diff(boundedRef.records.filter(inScope),bounded.records.filter(inScope)),
        trimmedLocalVersusNaturalLocal:diff(bounded.records.filter(inScope),records.filter(inScope))},
      levels:{source:levels(id,primary.p),local:levels(id,p)}}
  }
}finally{await vite.close()}
report.overlapFeedPairs=feedPairs
report.verificationFailures=failures
process.stdout.write(JSON.stringify(report,null,2)+'\n')
if(failures.length){console.error(failures.join('\n'));process.exitCode=1}
