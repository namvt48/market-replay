// node build-delta-path.mjs tickhist-control.json.gz MARKET_INVENTORY_DIR > delta-path.json
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
const [source, directory] = process.argv.slice(2), bytes = readFileSync(source)
const sha = b => createHash('sha256').update(b).digest('hex'), tape = JSON.parse(gunzipSync(bytes))
const inventory = JSON.parse(readFileSync(join(directory,'inventory.json')))
assert.equal(tape.status,200); assert.equal(tape.symbol,'NQ'); assert.equal(tape.feed,'cme|NQ'); assert.equal(tape.feed,inventory.feed)
const bars = new Map(), path = new Map()
for (const chunk of inventory.chunks) {
  const b = readFileSync(join(directory,chunk.file)); assert.equal(sha(b),chunk.sha256)
  for (const [bar] of JSON.parse(gunzipSync(b))) bars.set(bar[0],bar)
}
let prev = -Infinity
for (const [ts,price,size,buy] of tape.rows) {
  assert(Number.isFinite(ts) && ts >= prev && ts < tape.before); prev = ts
  assert(Number.isSafeInteger(price / inventory.tick) && Number.isSafeInteger(size) && size > 0 && (buy===0 || buy===1))
  const t = Math.floor(ts/60)*60, minute = path.get(t) ?? {volume:0,delta:0,high:0,low:0}
  minute.volume+=size; minute.delta+=buy?size:-size
  minute.high=Math.max(minute.high,minute.delta); minute.low=Math.min(minute.low,minute.delta); path.set(t,minute)
}
const start=path.keys().next().value, rows=[]
for(const [t,m] of path){
  assert.equal(t,start+rows.length*60); assert(t+60<=tape.before)
  const b=bars.get(t); assert(b); assert.deepEqual([m.volume,m.delta],b.slice(5,7))
  rows.push([m.low,m.high])
}
assert(rows.length>0);console.log(JSON.stringify({feed:tape.feed,sourceSha256:sha(bytes),start,rows}))
