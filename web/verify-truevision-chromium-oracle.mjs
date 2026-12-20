// CHROME_BIN=/path/to/brave node web/verify-truevision-chromium-oracle.mjs VERIFIED_ARCHIVE > technical-chromium-points.json
// Offline: executes only the hash-locked native study declarations, never the market-replay port.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {chromium} from 'playwright'
import oracle from './src/replay/truevision/technical/fixtures/archive-oracle.cjs'
const archive=process.argv[2];assert.ok(archive,'Supply original TrueVision capture directory')
const load=(file,gzip=false)=>{const b=readFileSync(new URL(file,import.meta.url));return JSON.parse(gzip?gunzipSync(b):b)}
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fixtures='./src/replay/truevision/technical/fixtures/', root='../reports/truevision-nq/'
const dec=load(fixtures+'dec2-1010-ny.json.gz',true),session=load(root+'levels-profiles-inputs/session.json.gz',true)
const lock=load(fixtures+'source-lock.json'),src=oracle.readLockedSources(archive)
const history=load(root+'technical-exact-worker.json'),prior=history.cases.referenceProduction,at=prior.at
const rows=dec.rows.map(r=>r.slice(0,6)),ohlc=b=>[b.o,b.h,b.l,b.c],days=session.days.map(d=>[d.t,ohlc(d.eth)])
const weeks=session.weeks.slice(0,-1).map(w=>[w.t,ohlc(w)])
assert.equal(session.weeks.at(-1).t,rows[0][0]);assert.equal(rows.at(-1)[0],at)
weeks.push([rows[0][0],[rows[0][1],Math.max(...rows.map(r=>r[2])),Math.min(...rows.map(r=>r[3])),rows.at(-1)[4]]])
const samples=new Map(),studies={}
for(const [id,old] of Object.entries(prior.studies)){
  const delta=id==='VOL'||id==='SCR_Delta_EMA'
  const sample={tick:dec.tick,rows:delta?dec.rows:rows,minutes:old.minuteBars?rows:undefined,days:old.dailyBars?days:[],weeks:old.weeklyBars?weeks:[]}
  const key=sha(sample);assert.equal(key,old.inputSHA256,`Exact production input for ${id}`)
  if(!samples.has(key))samples.set(key,{sample,ids:[]});samples.get(key).ids.push(id)
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true})
let engine
try{
  const ctx=await browser.newContext({offline:true,timezoneId:'America/New_York'})
  const cdp=await browser.newBrowserCDPSession(),{product,jsVersion}=await cdp.send('Browser.getVersion');engine={product,jsVersion}
  for(const [inputSHA256,{sample,ids}] of samples){
    const page=await ctx.newPage()
    try{
      await page.addScriptTag({content:'window.originalReference='+oracle.referenceWithRealm.toString()})
      const values=await page.evaluate(({src,sample,ids,spans,at})=>{
        // Script tags preserve top-level lexical declarations between original register/calc fragments.
        const makeRealm=seed=>{
          const env=Object.assign(window,seed)
          const run=code=>{
            if(/^(\(|ema5\(|SCR_EXAMPLES\[)/.test(code))return (0,eval)(code)
            let error;const onError=e=>{error=e.message};window.addEventListener('error',onError)
            try{const script=document.createElement('script');script.textContent=code;document.head.append(script);if(error)throw Error(error)}
            finally{window.removeEventListener('error',onError)}
          }
          return {env,run}
        }
        const {figures}=window.originalReference(src,sample,{clock:at+59},spans,makeRealm)
        return Object.fromEntries(ids.map(id=>[id,JSON.stringify(figures[id].sort((a,b)=>a[0]-b[0]||(a[1]<b[1]?-1:a[1]>b[1]?1:0)))]))
      },{src,sample,ids,spans:lock.spans,at})
      let oldFigures
      for(const id of ids){
        const points=JSON.parse(values[id]),digest=createHash('sha256').update(values[id]).digest('hex'),old=prior.studies[id].points
        assert.equal(points.length,old.count,id)
        const entry=studies[id]={inputSHA256,points:{count:points.length,sha256:digest},priorSHA256:old.sha256}
        if(digest!==old.sha256){
          oldFigures??=oracle.reference(archive,sample,{clock:at+59}).figures
          const node=oldFigures[id].sort((a,b)=>a[0]-b[0]||(a[1]<b[1]?-1:a[1]>b[1]?1:0));assert.equal(sha(node),old.sha256,`${id}: original Node evidence`)
          let differing=0,maxAbs=0,first
          for(let i=0;i<node.length;i++){
            assert.equal(node[i][0],points[i][0]);assert.equal(node[i][1],points[i][1]);if(node[i][2]===points[i][2])continue
            differing++;maxAbs=Math.max(maxAbs,Math.abs(node[i][2]-points[i][2]));first??={t:node[i][0],key:node[i][1],node:node[i][2],chromium:points[i][2]}
          }
          entry.engineDifference={differing,maxAbs,first}
        }
      }
    }finally{await page.close()}
  }
}finally{await browser.close()}
assert.equal(Object.keys(studies).length,42)
console.log(JSON.stringify({at,engine,priorNode:history.node,method:'Original hash-locked source in isolated offline Chromium, exact unrounded time/key/value triples, SHA-256 of Chromium JSON; prior Node inputs (including optional delta and causal week) matched by SHA before execution. No port or worker used as reference.',hashes:lock.hashes,studies},null,2))
