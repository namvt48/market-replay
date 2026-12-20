// Reproduce all four shipped, market-only files into an empty directory:
// node build-packs.mjs <native-capture-dir> <new-output-dir> <verified-archive-dir>
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const [, , captures, out, archive] = process.argv
const hashes = {
  option: 'd04b02b74a3ee98096f99a8dd6d97fadabe44c31711e11eab8f7d7e717475166',
  'option-more': 'adcf2aaeb66f7eb2aec4d06a22aac7dd97c7355f2d8d3608aa714e1977bde484',
  iv: '4f130c3f43b1413fd6d8faafca453d5ca424c4ef4b36e92be7cb73452a25f199',
  footprints: 'c429298bf4defe160dbfa46a022cabc6b1e446d4bd238af7facb0ad687d0fdd5',
  'peer-vix': '6d83b2543defb4a198b03216bf2d70311442de450830cedafb214f3c56033b92',
  'dec4-base': 'aae55e6f20de3eebab54241c50766a6c3b4911f11c06d341ff1c2e70ee3fb661',
}
function source(name) {
  const bytes = readFileSync(join(captures, name + '.json'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes[name], name)
  return JSON.parse(bytes)
}
mkdirSync(out, { recursive: true })
function pack(name, options) {
  writeFileSync(join(out, name + '-v1.json'), JSON.stringify({ version: 1, symbol: 'NQ', timeframe: '1m', ...options }) + '\n', {flag:'wx'})
}
const a = source('option'), b = source('option-more'), iv = source('iv'), vix = source('peer-vix')
const today = a.gex.date, at = a.cursor, dateTime = (date, hm) => Date.parse(`${date}T${hm}:00-05:00`) / 1000
assert.equal(today, '2026-12-02'); assert.equal(at, dateTime(today, '10:10'))
const mondayClose = dateTime(a.ivEOD.date, a.ivEOD.ts), start = dateTime(today, '09:30')
const pair = rows => ({ symbol: 'NQ', rows: rows.map(r => [r[0], r[4]]) })
const closes = source('footprints').rows.map(([bar]) => bar).filter(([t]) => t === mondayClose || (t >= start && t <= at))
assert.equal(closes.length, 42); assert.equal(iv.intraday.ts, '10:10'); assert.deepEqual(iv.archives['QQQ|2026-12-01'], a.ivEOD)
const stamped = s => ({...s, availableAt:dateTime(s.date,s.ts)+55})
// No NQ source bar near the (holiday-shortened) preceding Friday close: never convert its weekly walls with a later price.
pack('nq-20261202-options', {options:{ticker:'QQQ', conversionCloses:pair(closes), days:[
  {date:a.ivEOD.date,iv:[stamped(a.ivEOD)]},
  {date:today, surface:{slices:a.gex.slices,spot:a.gex.spot}, iv:[stamped(iv.intraday)],
    snapshots:[{at:b.quote.at,spot:b.quote.spot,qo1:b.quote.qo1}], smiles:[stamped(b.smileRef),stamped(a.smile)]},
]}})
// Preserve actual recorded OHLC. Native VIX last RTH row on Dec 1 was 16:14; source released that close at 16:15.
const prev = vix.vixRows.filter(([t])=>t<=dateTime(a.ivEOD.date,'16:15')).at(-1)
assert.equal(prev[4],vix.vixCloses.at(-1).c); assert.equal(vix.vixFeed,'vix|VIX')
const preopen = vix.vixRows.filter(([t]) => t < start).at(-1)
pack('nq-20261202-vix', {vixRows:[prev,preopen,...vix.vixRows.filter(([t])=>t>=start&&t<=at)].map(r=>r.slice(0,5))})
const d = source('dec4-base'), date=d.premiumTape.date, end=dateTime(date,'16:00'), first=dateTime(date,'09:30')
assert.equal(d.chartFeed,'cme|NQ'); assert.equal(date,'2026-12-04'); assert.equal(d.gex.date,date)
const eod=d.liveQuote
assert.equal(Date.parse(eod.spot_ts)/1000,end); assert.ok(Date.parse(eod.generated_at)/1000 > end)
pack('nq-20261204-history',{options:{ticker:'QQQ',conversionCloses:pair(d.nq.filter(([t])=>t>=first&&t<=end)),days:[{date,
  // Tape is historical cumulative premiums, not individual or signed trades. Missing call/put gamma stays missing.
  tape:d.premiumTape.tape,surface:{slices:d.gex.slices},snapshots:[{at:Date.parse(eod.generated_at)/1000,spot:eod.spot,qo1:eod.qo1}],
}]}})
const raw=readFileSync(join(archive,'verification/option-snapshot.json'))
const sourceSha256=createHash('sha256').update(raw).digest('hex')
assert.equal(sourceSha256,'117fcaa031df7af990d9cdbd0238105264dff444ae65e5010d1223c7e91bcb9a')
const q=JSON.parse(raw), x=q.anchor
assert.equal(q.symbol,'NQ'); assert.equal(q.etf,'QQQ'); assert.deepEqual(q.tf,['m',1]); assert.equal(x.close/x.spot,q.actualRatio)
pack('nq-20261204-094037',{observedAt:q.now,sourceSha256,options:{ticker:q.etf,days:[{date:q.date,
  snapshots:[{at:x.spotEpoch,spot:x.spot,conversion:{symbol:q.symbol,barAt:x.barEpoch,close:x.close}},{at:q.now,optionPack:q.optionPack}],
  surface:{slices:q.slices.map(s=>[s.hm,Object.fromEntries(s.rows.map(([k,g,d])=>[k,[g,null,null,d]]))])},
}]}})
