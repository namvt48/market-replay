// Chỉ đọc Parquet cục bộ; không tải mạng và không tự cài vào bản phân phối.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { constants, openSync, fstatSync, readFileSync, closeSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { tickMinutes, top10 } from './ticks.mjs'
import { optionMinutes } from './options.mjs'

const [kind, start, length, output, source, extra, ...rest] = process.argv.slice(2)
const from = Date.parse(start) / 1000, until = from + Number(length) * 60
const ny = { timeZone: 'America/New_York' }
const day = new Intl.DateTimeFormat('en-CA', { ...ny, dateStyle: 'short' })
const clock = new Intl.DateTimeFormat('en-GB', { ...ny, hour:'2-digit', minute:'2-digit' })
const date = day.format(from * 1000)
assert(['ticks','book','options'].includes(kind) && source && !rest.length && /Z$/.test(start) && from % 60 === 0 &&
  Number.isInteger(+length) && +length > 0 && +length <= 60 && date === day.format((until-1)*1000),
  'sample.mjs ticks|book|options START_UTC MINUTES NEW_DIR PARQUET [BUY_SIDE|OI_PARQUET]')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function fileData(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    assert(stat.isFile() && stat.size > 8 && stat.size <= 64 * 1024 ** 2, 'Expected regular sample <= 64 MiB')
    const bytes = readFileSync(fd)
    assert(bytes.length === stat.size && bytes.toString('ascii',0,4) === 'PAR1' && bytes.toString('ascii',bytes.length-4) === 'PAR1')
    return { file: bytes.byteOffset===0 && bytes.byteLength===bytes.buffer.byteLength ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length), digest:sha(bytes) }
  } finally { closeSync(fd) }
}
async function readWindow({ file }, field, columns) {
  const metadata = parquetMetadata(file), rows = []
  let rowStart = 0
  for (const group of metadata.row_groups) {
    const rowEnd = rowStart + Number(group.num_rows)
    const stats = group.columns.find(c => c.meta_data.path_in_schema[0] === field)?.meta_data.statistics
    assert(stats?.min_value instanceof Date && stats.max_value instanceof Date, 'Missing dated row-group bounds')
    if (stats.max_value >= from*1000 && stats.min_value < until*1000) {
      assert(rowEnd-rowStart <= 1_100_000 && Number(group.total_byte_size) <= 128*1024**2, 'Oversized row group')
      const items = await parquetReadObjects({file,metadata,compressors,columns,rowStart,rowEnd})
      for (const row of items) {
        assert(row[field] instanceof Date && Number.isFinite(+row[field]), 'Missing timestamp')
        if (row[field] >= from*1000 && row[field] < until*1000) rows.push(row)
        assert(rows.length <= 100_000, 'Reduce sample duration')
      }
    }
    rowStart = rowEnd
  }
  assert(rows.length, 'No observations in requested interval')
  return rows
}
const primary = fileData(source), packs = []
function pack(kind, dataSymbol, rows, availableAt, first=from, end=until) {
  const p = {version:1,kind,symbol:'NQ',dataSymbol,sourceSha256:primary.digest,from:first,until:end,rows,availableAt}
  const text = JSON.stringify(p)
  assert(rows.length && Buffer.byteLength(text) <= 8*1024**2, 'Empty or oversized sample')
  packs.push({file:kind+'-'+first+'.json',text,observations:rows.length})
}
async function futures() {
  if (kind === 'book') {
    assert(/^NQ_book_1s_top10_\d{8}\.parquet$/.test(basename(source)) && !extra)
    const book = top10(await readWindow(primary,'ts'))
    pack('heat','NQ',book,book.map(([t])=>t))
    return
  }
  assert(/^NQ[HMUZ]\d{2}_(ticks|trades)\.parquet$/.test(basename(source)), 'Use one named NQ futures contract')
  const columns = ['ts','price','size','side']
  if (source.endsWith('_trades.parquet')) columns.push('sequence')
  const ticks = await readWindow(primary,'ts',columns), buy = Number(extra)
  const mins = tickMinutes(ticks,buy)
  assert(mins.length === +length && mins.every((b,i)=>b.time === from+i*60), 'Missing tick minute')
  pack('footprint','NQ',mins.map(b=>[b.time,b.openTicks,b.highTicks,b.lowTicks,b.closeTicks,b.volume,b.levels]),mins.map(b=>b.time+55))
  const prints = ticks.map(r=>[+r.ts/1000,r.price,Number(r.size),Number(r.side)===buy])
  pack('prints5s','NQ',prints,prints.map(([t])=>t))
}
async function options() {
  assert(from%300===0 && until%300===0 && extra, 'Use five-minute boundaries and a matching OI file')
  const oi = fileData(extra), meta = parquetMetadata(oi.file)
  assert(Number(meta.num_rows)<=500000 && meta.row_groups.every(g=>Number(g.total_byte_size)<=64*1024**2))
  const releases = await parquetReadObjects({file:oi.file,metadata:meta,compressors})
  const quotes = await readWindow(primary,'ts')
  const minutes = optionMinutes(quotes,releases), spots = new Map()
  for (const q of quotes) {
    const t = +q.ts / 1000, price = q.underlying_price
    if (t%60 || q.root !== 'QQQ' || !(price > 0) || !Number.isFinite(price)) continue
    assert(!spots.has(t) || spots.get(t) === price, 'Ambiguous minute spot')
    spots.set(t,price)
  }
  assert(minutes.length, 'No eligible smiles')
  const gamma = []
  for (const {time,spot,pts,gamma:levels,extra:model} of minutes) {
    const availableAt = time+55, ts = clock.format(time*1000)
    pack('smile','QQQ',[{ticker:'QQQ',date,ts,spot,availableAt,exps:[{exp:date,dte:0,pts}]}],[availableAt],time,time+300)
    if (levels.length) {
      const path = Array.from({length:5},(_,i)=>spots.get(time+i*60))
      assert(path.every(Number.isFinite) && path[0]===spot, 'Missing QQQ minute spot')
      if (model.iv && model.greeks.length) gamma.push([time,path,levels.map(([strike,,call,put])=>[strike,call,put]),model])
    }
  }
  if (gamma.length) pack('options0dte','QQQ',gamma,gamma.map(([t])=>t+55))
  return oi.digest
}
const oiSha256 = kind === 'options' ? await options() : await futures()
mkdirSync(output,{mode:0o700})
const save = (name,text) => writeFileSync(join(output,name),text,{mode:0o600,flag:'wx'})
for (const p of packs) save(p.file,p.text)
const result = {source:basename(source),sourceSha256:primary.digest,oiSha256,from,until,
  buySide:kind==='ticks'?Number(extra):undefined,packs:packs.map(({file,observations,text})=>({file,observations,sha256:sha(text)}))}
save('receipt.json',JSON.stringify(result,null,2))
console.log(JSON.stringify(result))
