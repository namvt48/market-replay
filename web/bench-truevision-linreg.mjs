// node web/bench-truevision-linreg.mjs /path/to/verified/archive
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {compileFunction} from 'node:vm'
import {gunzipSync} from 'node:zlib'
import {local} from './src/replay/truevision/technical/local.js'

const [archive, lane] = process.argv.slice(2)
const fixture = new URL('./src/replay/truevision/technical/fixtures/dec2-1010-ny.json.gz',import.meta.url)
const sha = x => createHash('sha256').update(x).digest('hex')
const {rows,feed} = JSON.parse(gunzipSync(readFileSync(fixture)))
const bars = rows.map(([time,open,high,low,close,volume,delta])=>({time,open,high,low,close,volume,delta}))
const source = readFileSync(join(archive,'source/deep.js'),'utf8')
const lock = JSON.parse(readFileSync(new URL('./src/replay/truevision/technical/fixtures/source-lock.json',import.meta.url)))
assert.equal(sha(source),lock.hashes['deep.js'])
// Source callback is the pre-change algorithm. Compile in this realm: a sandbox crossing inside
// each bar's callback would inflate the baseline. Only these hash-locked declarations execute.
let original
compileFunction(source.split(/\r?\n/).slice(729,734).join('\n'),['regLine','L_'])(
  (_id,_title,_pane,_keys,calc)=>{original=calc},()=>({}))
const port = local.find(s=>s.id==='DC_LINREG').calc
const workload = Array.from({length:40},(_,i)=>i%2===0 ? bars.slice(0,3100+i) : bars.slice(400+(i%3)*4,3500+(i%3)*4))
function measure(fn,b,period){const start=performance.now();const output=fn(b,{calcParams:[period]});const elapsed=performance.now()-start;assert.equal(output.length,b.length);return elapsed}
const stats = xs => {const a=xs.slice().sort((x,y)=>x-y);return {n:a.length,medianMs:a[Math.ceil(a.length*.5)-1],p95Ms:a[Math.ceil(a.length*.95)-1]}}
if(lane){
  const [which,p]=lane.split(':'),fn=which==='source'?original:port,period=Number(p)
  const cold=measure(fn,bars,period)
  for(const w of workload.slice(0,8))measure(fn,w,period)
  console.log(JSON.stringify({cold,warm:workload.map(w=>measure(fn,w,period))}))
}else{
  const measurements={}
  for(const period of [50,300]){
    const times={source:{cold:[],warm:[]},port:{cold:[],warm:[]}}
    for(let i=0;i<5;i++)for(const which of i%2===0?['source','port']:['port','source']){
      const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),archive,`${which}:${period}`],{encoding:'utf8'})
      assert.equal(child.status,0,child.stderr);const r=JSON.parse(child.stdout)
      times[which].cold.push(r.cold);times[which].warm.push(...r.warm)
    }
    measurements[period]=Object.fromEntries(Object.entries(times).map(([key,t])=>[key,{firstCall:stats(t.cold),repeated:stats(t.warm)}]))
  }
  const parity={}
  for(const n of [2,3,50,300,3729,3730]){
    let points=0;for(const w of [bars,...workload,bars.slice(0,1),bars.slice(0,n-1),bars.slice(0,n)]){
      const a=original(w,{calcParams:[n]}),b=port(w,{calcParams:[n]});assert.deepEqual(b,a);points+=a.filter(r=>'v' in r).length
    }parity[n]=points
  }
  // Exercise the exact-order fallback for a non-dyadic tick size, with non-synthetic close inputs.
  const decimals=bars.map(b=>({...b,close:(b.close*4)*0.01}));assert.deepEqual(port(decimals,{calcParams:[50]}),original(decimals,{calcParams:[50]}))
  console.log(JSON.stringify({command:'node web/bench-truevision-linreg.mjs <archive>',node:process.version,cpu:cpus()[0].model,feed,bars:bars.length,first:rows[0][0],last:rows.at(-1)[0],rowsSha256:sha(JSON.stringify(rows)),deepJsSha256:sha(source),scope:'DC_LINREG.calc only; excludes I/O, JS module loading, conversion to plots, drawing, worker transport, and UI. Cold = first invocation in 5 fresh Node processes; repeated = 8 warmups then 40 alternating real append/overlap invocations per process. Source/port process order alternated.',measurements,exactComparedFinitePoints:parity,decimalFallbackExact:true},null,2))
}
