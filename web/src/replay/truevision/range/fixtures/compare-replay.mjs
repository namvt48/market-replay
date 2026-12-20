// cd web && node src/replay/truevision/range/fixtures/compare-replay.mjs ARCHIVE_DIR CAPTURE_DIR
// CAPTURE_DIR contains truevision-replay.json, live-reference.json, local-bars.json, local-daily.json.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { sourceOracle } from './source-oracle.mjs'
import { camera } from './trace.mjs'

const [archiveDir, captureDir] = process.argv.slice(2)
if (!archiveDir || !captureDir) throw Error('Usage: compare-replay.mjs ARCHIVE_DIR CAPTURE_DIR (from web/)')
const read = name => JSON.parse(readFileSync(join(captureDir,name)))
const captured = read('truevision-replay.json'), live = read('live-reference.json'), cursor = live.cursor
const remote = captured.bars.filter(r=>r[0]<=cursor).map(r=>r.slice(0,6))
const local = read('local-bars.json').filter(r=>r.ts>=remote[0][0] && r.ts<=cursor).map(r=>[r.ts,r.open,r.high,r.low,r.close,r.volume])
const firstDay = Math.min(...captured.days.map(d=>d.t))
const localDays = read('local-daily.json').filter(d=>d.time>=firstDay && d.time+23*3600<=cursor)
const tick = 0.25, asTicks=([time,op,h,l,c,volume])=>({time,openTicks:op/tick,highTicks:h/tick,lowTicks:l/tick,closeTicks:c/tick,volume})
const remoteDays = captured.days.filter(d=>d.t+23*3600<=cursor)
const lookup = new Map(remote.map(r=>[r[0],r])), localTimes = new Set(local.map(r=>r[0]))
const output={cursor,remoteBars:remote.length,localBars:local.length,sourceOnly:remote.filter(r=>!localTimes.has(r[0])).map(r=>r[0]),
  localOnly:local.filter(r=>!lookup.has(r[0])).map(r=>r[0]), differingOHLCV:local.filter(r=>lookup.has(r[0]) && r.join(',')!==lookup.get(r[0]).join(',')).length,
  days:{remote:remoteDays.length,local:localDays.length}, studies:{}}
// Absolute Unix anchors isolate formula differences from a different count of logical chart bars.
function features(p) {
  const s=p.state, t=i=>p.times[i] ?? p.times.at(-1)+(i-p.times.length+1)*60
  const anchor=m=>Object.fromEntries(Object.entries(m).map(([k,v])=>[k,['i','i0','i1','from'].includes(k)?t(v):v]))
  switch(p.id){
    case 'TV_ASIA': return [s.ndog && anchor(s.ndog), ...s.t29.map(anchor), ...s.roots.map(anchor), ...s.c7]
    case 'TV_DTT': return [...s.lines.map(anchor), ...s.marks.map(anchor), ...s.ones.map(anchor)]
    case 'IXR_GBT': return [...s.marks.map(anchor), ...s.boxes.map(anchor)]
    case 'IXR_TIMEWIN': return s.map(anchor)
    case 'IXR_GBR69': return Object.entries({...s, dev:p.dev})
    case 'IXR_SDR69': return ['rh','rl','hT','lT','bEnd','bOpen'].map(k=>[k,s[k]])
    default: return s
  }
}
const oracle=sourceOracle(archiveDir), vite=await createServer({configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'})
try {
  const {studies}=await vite.ssrLoadModule('/src/replay/truevision/range/index.ts')
  const {paintRangeOverlay}=await vite.ssrLoadModule('/src/replay/truevision/range/paint.ts')
  for (const study of studies) {
    const out={}, records={}
    for(const origin of ['remote','local']) {
      const rows=origin==='remote'?remote:local, days=origin==='remote'?remoteDays:localDays.map(d=>({t:d.time,eth:{o:d.openTicks*tick,c:d.closeTicks*tick}}))
      const dailyBars=origin==='remote'?days.map(d=>({time:d.t,openTicks:d.eth.o/tick,closeTicks:d.eth.c/tick})):localDays
      const result=study.run({bars:rows.map(asTicks),dailyBars,tickSize:tick,timeframe:'1m',symbol:'cme|NQ',inputs:{},supplemental:{cursorTs:cursor}})
      const p=result.draws[0].style.tvRange, cam=camera(rows)
      paintRangeOverlay(cam,p)
      out[origin]=cam.summarize()
      assert.deepEqual(out[origin],oracle.draw(study.id,rows,days),`${study.id} / ${origin}: canvas versus archive`)
      records[origin]=features(p).map(f=>JSON.stringify(f))
      if(origin==='remote') {
        const observed=captured.result.find(row=>row.t===cursor)
        if(study.id==='IXR_NWOG')assert.deepEqual(p.state[0],observed.nwog)
        if(study.id==='IXR_GBR69')assert.deepEqual(p.state,observed.range)
        if(study.id==='TV_DTT') {
          const strip=({price,...v})=>v
          assert.deepEqual({...p.state,marks:p.state.marks.map(strip),ones:p.state.ones.map(strip)},live.dtt)
        }
        if(study.id==='TV_ASIA') {
          const candle=({open,high,low,close,timestamp})=>({open,high,low,close,timestamp})
          assert.deepEqual({...p.state,t29:p.state.t29.map(({price,...v})=>v),c7:p.state.c7.map(candle)}, {...live.asia,c7:live.asia.c7.map(candle)})
        }
      }
    }
    const difference=(a,b)=>{const other=new Set(b);return a.filter(f=>!other.has(f))}
    const removed=difference(records.remote,records.local), added=difference(records.local,records.remote)
    output.studies[study.id]={...out,identicalNativeCanvas:out.remote.digest===out.local.digest,
      timestampedFeatures:{remote:records.remote.length,local:records.local.length,remoteOnly:removed.length,localOnly:added.length,
        firstDifference:[removed[0],added[0]].map(x=>x?JSON.parse(x):null)}}
  }
  console.log(JSON.stringify(output,null,2))
} finally { await vite.close() }
