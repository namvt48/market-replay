// node build-pack.mjs ARCHIVE_DIR CAPTURE_DIR VISUAL_DIR MARKET_INVENTORY_DIR OUTPUT_DIR
// CAPTURE_DIR contains truevision-replay.json extracted from reports/truevision-nq/replay-inputs.tar.gz.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { readMarket } from './validated-market.mjs'

const [archive, capture, visual, market, out] = process.argv.slice(2)
const hash = b => createHash('sha256').update(b).digest('hex')
const inputs = {}, chunks = []
function read(dir, file, origin = file) {
  const bytes = readFileSync(join(dir,file)); inputs[origin] = hash(bytes)
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes)
}
const original = read(capture,'truevision-replay.json','reports/truevision-nq/replay-inputs.tar.gz#truevision-replay.json')
const later = read(archive,'verification/custom-input.json.gz'), cluster = read(archive,'verification/cluster-rth.json.gz')
const hour = read(archive,'verification/footprint-hour.json.gz'), order = read(archive,'verification/orderflow-signals-input.json.gz')
const tape = read(archive,'Tape/sample.json.gz'), lv = read(visual,'footprints.json','NQ 10:10 ETH replay/footprints.json')
const flow = read(visual,'flow.json','NQ 10:10 ETH replay/flow.json')
const nativeOrder=read(visual,'native-lv-order.json'), session=read(visual,'session.json'), full=read(visual,'dec4-base.json')
assert.equal(full.chartFeed,original.feed); assert.equal(session.cursor,lv.cursor)
assert.deepEqual(full.nq.slice(0,original.bars.length),original.bars)
assert.deepEqual(full.nq.filter(r=>r[0]>=later.rows[0][0] && r[0]<=later.rows.at(-1)[0]),later.rows)
assert.equal(original.feed,'cme|NQ'); assert.equal(later.feed,original.feed); assert.equal(order.feed,original.feed)
assert.equal(lv.cursor,original.bars.at(-1)[0]); assert.equal(flow.cursor,lv.cursor)
assert.deepEqual(lv.rows.map(([r])=>r),original.bars)
mkdirSync(join(out,'pack-v1'),{recursive:true})
function pack(kind,group,start,end,data) {
  const json=JSON.stringify(data), gzip=gzipSync(json,{level:9}), file=`${kind}-${start}`
  writeFileSync(join(out,`pack-v1/${file}.b64`),gzip.toString('base64'))
  chunks.push({kind,group,start,end,file,count:data.length,sha256:hash(json),gzipSha256:hash(gzip)})
}
function minutes(kind,group,rows,transform,size) {
  for(let i=0;i<rows.length;) {
    let j=i+1; while(j<rows.length && j-i<size && rows[j][0]===rows[j-1][0]+60) j++
    pack(kind,group,rows[i][0],rows[j-1][0],rows.slice(i,j).map(transform)); i=j
  }
}
const first=original.bars, second=full.nq.slice(first.length)
minutes('bars',0,first,r=>r.slice(1),1440); minutes('bars',1,second,r=>r.slice(1),1440)
const f0=lv.rows.map(([r,levels],i)=>{
  const [t,keys]=nativeOrder[i];assert.equal(t,r[0]);assert.equal(keys.length,Object.keys(levels).length)
  return [t,keys.map(p=>[Number(p),...levels[p]])]
})
const f1=cluster.map(r=>[r[0],r[8]]), hourRows=new Map(hour.bars.map(r=>[r.t,r.rows]))
for(const row of f1) {
  const originalOrder=hourRows.get(row[0]); if(!originalOrder) continue
  const byTick=new Map(row[1].map(r=>[r[0]/0.25,r])); assert.equal(byTick.size,originalOrder.length)
  row[1]=originalOrder.map(([k,v])=>{const r=byTick.get(k);assert.equal(r[1]+r[2],v);return r})
}
const minutesByTime=new Map([...first,...second].map(r=>[r[0],r]))
const fresh=file=>read(market,file,`market-inventory/${file}`)
const readHash=part=>{const data=fresh(part.file);assert.equal(inputs[`market-inventory/${part.file}`],part.sha256);return data}
const {ladder,aux,inventory}=readMarket(fresh,readHash,full.nq,new Map([...f0,...f1]),new Set([...f0.map(r=>r[0]),...hourRows.keys()]),[flow.big,order.events],session)
minutes('fp',0,ladder,r=>r[1],240)
pack('big',0,inventory.first,inventory.last,aux.big)
assert.equal(tape.base,tape.start*1000);assert.equal(tape.disorder,0)
const tapes=new Map(tape.bars.map(([t,v,d])=>{const r=minutesByTime.get(t);assert.equal(r[5],v);assert.equal(r[6],d);return [t,[]]}))
for(const [ms,size,side] of tape.ticks) {
  const minute=Math.floor(ms/60000)*60+tape.start;tapes.get(minute).push([ms%60000,size,side])
}
minutes('tape',1,[...tapes],r=>r[1],5)
// Direct aligned replay-state readout; a stale DOM legend is not evidence for a session statistic.
const snap=original.result.find(r=>r.chartEnd===lv.cursor && r.snapshotEnd===lv.cursor && r.t===lv.cursor)
assert.deepEqual(snap.eth.vwap,session.eth.vwap)
for(const kind of ['eth','rth'])minutes(kind+'Vwap',0,session[kind].vwap,r=>r[1],1440)
pack('calendar',0,inventory.first,inventory.last,[aux.days,aux.weeks])
writeFileSync(join(out,'manifest.json'),JSON.stringify({version:1,feed:'cme|NQ',timeframe:'1m',tickSize:0.25,
  closeOffset:55,visual:{origin:lv.origin,cursor:lv.cursor,observed:lv.observed},inputs,chunks,
  caveats:['Books: no genuine L2 retained. Tape: time, size and side only; 50197 of 102003 contracts across 26 minutes; no price-at-extreme COT.',
    `Footprints: ${inventory.count} market minutes; native insertion order, independently checked against older overlapping quantities and known order.`,
    'Big: confirmed older occurrences retained in newer native order. This rolling source buffer is not an exhaustive trade tape.']},null,2)+'\n')
