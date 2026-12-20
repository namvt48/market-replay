import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,lstatSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const ny = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',dateStyle:'short'})
const bindings = {NQ:'QQQ',MNQ:'QQQ',ES:'SPY',MES:'SPY',QQQ:'QQQ',SPY:'SPY'}
const positive = v => Number.isFinite(v) && v > 0
// A private capture is only released during its own observed minute, after
// settlement. No one-off recording is promoted into a historical tape.
export function project(p, sourceDigest) {
  assert.ok(p.version===1 && p.sourceSha256===sourceDigest && /^[a-f\d]{64}$/.test(sourceDigest),'original digest mismatch')
  assert.ok(Object.hasOwn(bindings,p.symbol) && bindings[p.symbol]===p.ticker,'wrong chart/ETF')
  const t=p.observedAt, minute=Math.floor(t/60)*60, date=ny.format(t*1000)
  assert.ok(Number.isFinite(t) && t>0 && t<253402300799 && p.date===date,'wrong observation date')
  const closed=minute+(t-minute>=55?0:-60), day={date}, options={ticker:p.ticker,days:[day]}
  function rows(input,validate,unique=true){
    assert.ok(Array.isArray(input)&&input.length>0&&input.length<=50000,'bounded nonempty rows required')
    return input.map((r,i)=>{assert.ok(Array.isArray(r)&&Number.isSafeInteger(r[0])&&r[0]<=t&&ny.format(r[0]*1000)===date&&(!i||(unique?r[0]>input[i-1][0]:r[0]>=input[i-1][0]))&&validate(r),'invalid, future or unordered row');return r})
  }
  let ids
  if(p.kind==='signed'){
    day.signed=rows(p.ticks,r=>r.length===4&&r[0]%60===0&&r[0]<=closed&&r.every(Number.isFinite))
    assert.equal(day.signed.at(-1)[0],closed,'last signed row must be the last settled minute')
    ids=['TV_UWDRIFT','TV_UWFLOW']
  } else {
    assert.equal(p.kind,'dark')
    const px=rows(p.px,r=>r.length===5&&r[0]%60===0&&r[0]<=closed&&r.slice(1).every(positive)&&r[2]>=Math.max(r[1],r[4])&&r[3]<=Math.min(r[1],r[4]))
    const prices=new Set(px.map(r=>r[0]))
    const future=p.symbol!==p.ticker
    const closes=future?rows(p.conversionCloses,r=>r.length===2&&r[0]%60===0&&r[0]<=closed&&positive(r[1])):[]
    const anchors=new Set(closes.map(r=>r[0]))
    const prints=rows(p.prints,r=>r.length===6&&positive(r[1])&&Number.isSafeInteger(r[2])&&r[2]>0&&positive(r[3])&&[-1,0,1].includes(r[4])&&[false,true,0,1].includes(r[5])&&prices.has(Math.floor(r[0]/60)*60)&&(!future||anchors.has(Math.floor(r[0]/60)*60)),false)
    day.darkpool={prints,px};if(future) options.conversionCloses={symbol:p.symbol,rows:closes};ids=['TV_DARKPOOL']
  }
  const raw=JSON.stringify({version:1,symbol:p.symbol,timeframe:'1m',observedAt:t,sourceSha256:sourceDigest,options})+'\n'
  assert.ok(raw.length<=4_000_000,'oversized output')
  const digest=sha(raw),pack=`private-${digest}`, first=Math.ceil(t)
  assert.ok(first<=minute+59,'no whole-second cursor in this observation')
  return {raw,pack,coverage:[{ids,symbol:p.symbol,tf:'1m',pack,first,last:minute+59,example:first,partial:'One licensed snapshot; history is limited to its recorded rows.'}]}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [, , normalized,original,out]=process.argv
  const file=(f,max)=>{const s=lstatSync(f);assert.ok(s.isFile()&&s.size<=max,'regular bounded local files required');return readFileSync(f)}
  const {raw,pack,coverage}=project(JSON.parse(file(normalized,4_000_000)),sha(file(original,64_000_000)))
  writeFileSync(join(out,`${pack}-v1.json`),raw,{flag:'wx'});writeFileSync(join(out,`${pack}.coverage.json`),JSON.stringify(coverage)+'\n',{flag:'wx'})
  console.log(JSON.stringify(coverage))
}
