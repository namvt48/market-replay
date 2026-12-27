import { z } from 'zod'
import type { TVContext } from '../contract'
import { closedMinute } from '../feed-flow'
import { archiveFor, etfFor, nyDay, nyEpoch, previousWeekday, releasedArchive, type OptionDay, type OptionArchive, type Surface } from '../options/archive'
import { readSettings } from '../options/settings'
import { archiveKey } from './coverage'
import { readArchive, type Snapshot } from './read'

const minute = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const clock = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'})
const timestamp = z.iso.datetime({ offset:true })
const quote = z.object({ticker:z.string(), spot:z.number().positive(), spot_ts:timestamp, generated_at:timestamp, qo1:z.string()})
type Dark = NonNullable<OptionDay['darkpool']>
type Candle = Dark['px'][number]
type Signed = NonNullable<OptionDay['signed']>[number]
type Closes = NonNullable<OptionArchive['conversionCloses']>
type Frame = { ctx:TVContext; at:number; closed:number; date:string; ticker:'QQQ'|'SPY' }

function validated(ticker: string, days: unknown[], conversionCloses?: Closes) {
  const options = archiveFor({ticker, days, conversionCloses}, ticker)
  if (!options) throw Error('Invalid trtrade option archive')
  return options
}

// Một phút có thể xuất hiện trong nhiều snapshot. Giữ phiên bản đã thấy tại cursor;
// nếu chỉ có backfill, dùng bản đầu tiên, không lấy bản sửa cuối ngày.
type Version<T> = { observed:number; value:T; daily?:boolean }
function choose<T>(versions: Map<string,Version<T>>, hm: string, candidate: Version<T>, at: number) {
  const current = versions.get(hm)
  if (current) {
    const known = current.observed <= at, seen = candidate.observed <= at
    if (known !== seen) {
      if (known) return
    } else if (current.daily !== candidate.daily) {
      if (!current.daily) return
    } else if (known ? current.observed >= candidate.observed : current.observed <= candidate.observed) return
  }
  versions.set(hm,candidate)
}

function matches(data: unknown, date: string, ticker: string): data is Record<string,unknown> {
  return !!data && typeof data === 'object' && 'ticker' in data && data.ticker === ticker && 'date' in data && data.date === date
}

function addSpots(spots: Map<string,Version<number>>, data: unknown, observed: number, at: number) {
  if (!Array.isArray(data)) throw Error('Invalid trtrade spot')
  for (const row of data) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || !minute.test(row[0]) ||
        !Number.isFinite(row[1]) || row[1] <= 0) throw Error('Invalid trtrade spot row')
    choose(spots,row[0],{observed,value:row[1]},at)
  }
}

// Chỉ phân tích lại khi vừa đi qua một thời điểm thu, kể cả khi tua ngược.
const surfaces = new WeakMap<Snapshot[], { revision:number; archive:OptionArchive }>()
function surfaceArchive(rows: Snapshot[], frame: Frame) {
  const {date,ticker,at} = frame
  const revision = rows.findLastIndex(r => r.observed <= at)
  const cached = surfaces.get(rows)
  if (cached?.revision === revision) return cached.archive
  const byMinute = new Map<string,Version<Surface>>(), spots = new Map<string,Version<number>>()
  for (const {data,observed} of rows) {
    if (!matches(data,date,ticker)) continue
    if (!Array.isArray(data.slices)) throw Error('Invalid trtrade GEX slices')
    const daily = data.source === 'gexday' || data.resolution === 15 || data.spot !== undefined
    if (data.spot !== undefined) addSpots(spots,data.spot,observed,at)
    for (const row of data.slices) {
      if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string') throw Error('Invalid trtrade GEX slice')
      choose(byMinute,row[0],{observed,value:row[1],daily},at)
    }
  }
  const slices = [...byMinute.keys()].sort().map(hm => [hm,byMinute.get(hm)!.value])
  const spot = [...spots].map(([hm,v]) => [hm,v.value])
  const archive = validated(ticker,[{date,surface:{slices,spot}}])
  if (archive.days[0].surface!.slices.some(([,snap]) => !Object.keys(snap).length)) throw Error('Empty trtrade GEX slice')
  surfaces.set(rows,{revision,archive})
  return archive
}

// UW trả cả ngày, không phải delta. Ghép các phần cùng lần thu, không cộng các bản sửa.
const revisions = new WeakMap<Snapshot[], { observed: number; parts: Snapshot[] }>()
async function uwRows(ticker: string, kind: 'dark' | 'drift', date: string, at: number) {
  const rows = await readArchive(ticker,kind,date)
  if (rows.length < 2 || rows[0].observed === rows.at(-1)!.observed) return rows
  // Export sắp theo observed. Với lịch sử tải sau phiên chỉ dùng phiên bản đầu tiên.
  const observed = (rows.findLast(row => row.observed <= at) ?? rows[0]).observed
  const cached = revisions.get(rows)
  if (cached?.observed === observed) return cached.parts
  const parts = rows.filter(row => row.observed === observed)
  revisions.set(rows,{observed,parts})
  return parts
}

const prices = new WeakMap<Snapshot[], Map<number,Candle>>()
function priceMap(rows: Snapshot[], date: string) {
  const cached = prices.get(rows)
  if (cached) return cached
  const px = new Map<number,Candle>()
  for (const {data} of rows) {
    if (!data || typeof data !== 'object' || !('px' in data) || data.px == null) continue
    if (!Array.isArray(data.px)) throw Error('Invalid trtrade ETF candles')
    for (const row of data.px) {
      if (!Array.isArray(row)) throw Error('Invalid trtrade ETF candle')
      // Sau OHLC là volume và nhãn phiên dạng chuỗi, không phải giá.
      const [t,o,h,l,c] = row
      if (!Number.isSafeInteger(t) || t%60 || !(o>0 && l>0 && l<=o && o<=h && l<=c && c<=h) ||
          !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) throw Error('Invalid trtrade ETF price')
      if (nyDay(t) === date) px.set(t,[t,o,h,l,c])
    }
  }
  prices.set(rows,px)
  return px
}

async function projected(frame: Frame, day: OptionDay, id: string): Promise<OptionArchive | undefined> {
  const {ctx,closed,date,ticker} = frame
  const end = Math.min(closed,nyEpoch(date,'16:00')), native = ctx.symbol === ticker
  const spots = new Map<string,Version<number>>()
  const embedded = new Map(day.surface!.spot)
  if (!native) {
    for (const {data,observed} of await readArchive(ctx.symbol,'spot',date)) {
      if (matches(data,date,ticker)) addSpots(spots,data.spot,observed,frame.at)
    }
  }
  let px: Map<number,Candle> | undefined, dark: Map<number,Candle> | undefined
  const byTime = new Map<number,string>()
  for (const [hm] of day.surface!.slices) {
    const t = nyEpoch(date,hm)
    if (t > closed) break
    byTime.set(t,hm)
  }
  const spot: [string,number][] = [], paired = new Set<string>()
  let anchor: [number,number] | undefined
  for (const b of ctx.bars) {
    const hm = byTime.get(b.time)
    if ((!hm && b.time !== end) || b.closeTicks <= 0) continue
    const close = b.closeTicks * ctx.tickSize
    const stamp = hm ?? clock.format(b.time*1000)
    let price = native ? close : spots.get(stamp)?.value ?? embedded.get(stamp)
    if (price === undefined && ticker === 'QQQ') {
      px ??= priceMap(await uwRows(ticker,'drift',date,frame.at),date)
      price = px.get(b.time)?.[4]
      if (price === undefined) {
        dark ??= priceMap(await uwRows(ticker,'dark',date,frame.at),date)
        price = dark.get(b.time)?.[4]
      }
    }
    if (price === undefined) continue
    if (hm) paired.add(hm)
    if (b.time === end) anchor = [b.time, close]
    spot.push([stamp,price])
  }
  // Chỉ đưa vào ratioOf đúng một close ghép cặp, tránh dùng spot cũ cho nến mới.
  if (!native && !anchor) return
  const all = day.surface!.slices
  const slices = id === 'TV_GEXLV' || id === 'TV_PXGAMMA' ? all.filter(([hm])=>paired.has(hm)) : all
  if (!slices.length) return
  return {ticker, days:[{date,surface:{slices,spot}}], conversionCloses:{symbol:ctx.symbol,rows:anchor ? [anchor] : []}}
}

async function gex(frame: Frame, id: string) {
  const {ctx,closed,date} = frame
  const rows = await readArchive(ctx.symbol,'gex',date)
  if (!rows.length) return
  const archive = surfaceArchive(rows,frame)
  const first = archive.days[0]?.surface?.slices[0]
  if (!first || nyEpoch(date,first[0]) > closed) return
  if (id === 'TV_NETGEX') return archive
  return projected(frame,archive.days[0],id)
}

function publication(iso: string) {
  const second = Math.floor(Date.parse(iso)/1000)
  return {second,available:/\.\d*[1-9]/.test(iso) ? second + 1 : second}
}

async function levels({ctx,at,closed,date,ticker}: Frame) {
  const time = Math.floor(at/60)*60
  if (time > closed) return
  const bar = ctx.bars.findLast(b=>b.time === time)
  if (!bar) return
  const rows = await readArchive(ctx.symbol,'levels',date)
  for (let i=rows.length-1; i>=0; i--) {
    const q = quote.parse(rows[i].data)
    const [version,etf,day,hm] = q.qo1.split('|',4)
    if (version !== 'tr1' || etf !== ticker || q.ticker !== ticker || day !== date || !minute.test(hm) || nyEpoch(day,hm)!==time) continue
    // Date.parse bỏ phần nhỏ hơn 1 ms. API phát hành ở giây nguyên kế tiếp.
    const spot = publication(q.spot_ts), generated = publication(q.generated_at)
    const available = Math.max(spot.available,generated.available)
    if (available > at || spot.second < time || generated.second < time) continue
    const conversion = {symbol:ctx.symbol,barAt:time,close:bar.closeTicks*ctx.tickSize}
    return validated(ticker,[{date,snapshots:[{at:available,spot:q.spot,qo1:q.qo1,conversion}]}])
  }
}

function timed(rows: Snapshot[], frame: Frame, date: string) {
  const {ticker,closed,at} = frame
  const picked = new Map<string, Version<Record<string,unknown>>>()
  for (const {data,observed} of rows) {
    if (!matches(data,date,ticker) || typeof data.ts !== 'string' || !minute.test(data.ts)) continue
    const t = nyEpoch(date,data.ts)
    if (t <= closed) choose(picked,data.ts,{observed,value:{...data,availableAt:t+55}},at)
  }
  return picked
}

async function smile(frame: Frame) {
  const {ctx,at,closed,date,ticker} = frame
  const time = Math.floor(at/60)*60
  if (time > closed) return
  const picked = timed(await readArchive(ticker,'smile',date),frame,date)
  const hm = clock.format(time*1000), current = picked.get(hm), reference = picked.get('09:31')
  if (!current) return
  const smiles = reference && hm !== '09:31' ? [reference.value,current.value] : [current.value]
  const bar = ctx.bars.findLast(b=>b.time===time)
  return validated(ticker,[{date,smiles}],{symbol:ctx.symbol,rows:bar ? [[time,bar.closeTicks*ctx.tickSize]] : []})
}

async function walls(frame: Frame, id: string) {
  const {ctx,at,closed,date,ticker} = frame
  const live = id === 'TV_IVWALL' && ctx.inputs.mode === 'live'
  const minutes = ctx.supplemental?.minuteBars
  const bars = !live && Array.isArray(minutes) ? minutes : ctx.bars
  const closes: Closes = {symbol:ctx.symbol,rows:[]}
  const days = []
  let d = !live && closed < nyEpoch(date,'16:00') ? previousWeekday(date) : date
  // EOD: chỉ dùng bản 16:00 thật, có nến tương ứng. Giới hạn cả tuần trước cho ATrain.
  for (let n=0; n < (live ? 1 : 8); n++, d=previousWeekday(d)) {
    const end = nyEpoch(d,'16:00')
    if (!live && (end > closed || closed-end > 10*86400)) continue
    const picked = timed(await readArchive(ticker,'ivwalls',d),frame,d)
    const hm = live ? [...picked.keys()].sort().at(-1) : '16:00'
    if (!hm || !picked.has(hm)) continue
    const t = nyEpoch(d,hm)
    if (live && at-t >= 300) continue
    const bar = bars.findLast(b=>b.time===t)
    if (bar && Number.isSafeInteger(bar.closeTicks) && bar.closeTicks > 0) closes.rows.push([t,bar.closeTicks*ctx.tickSize])
    else if (ctx.symbol !== ticker) continue
    days.push({date:d,iv:[picked.get(hm)!.value]})
  }
  closes.rows.reverse()
  if (days.length) return validated(ticker,days.reverse(),closes)
}

type Tape = NonNullable<OptionDay['tape']>[number]
const premiumBoard = z.object({
  profile:z.object({spot:z.number().positive()}),
  premium:z.object({rows:z.array(z.tuple([z.number().positive(),z.number().nonnegative(),z.number().nonnegative()])).min(1)}),
})

function premiumMinute(value: unknown, date: string) {
  if (typeof value === 'string' && minute.test(value)) return value
  if (typeof value === 'number' && Number.isSafeInteger(value) && value%60===0 && nyDay(value) === date) {
    return clock.format(value*1000)
  }
  throw Error('Invalid trtrade premium clock')
}

async function premium(frame: Frame, id: string) {
  const {ticker,date,at,closed,ctx} = frame
  const rows = await readArchive(ticker,'premium',date)
  const tape = new Map<string,Version<Tape>>()
  const boardOnly = id === 'TV_PREMSTRIKE'
  let board: NonNullable<OptionDay['snapshots']>[number] | undefined
  for (const {data,observed} of rows) {
    if (!matches(data,date,ticker)) continue
    if (boardOnly && (observed > at || nyDay(observed) !== date || observed-observed%60 > closed)) continue
    if (!Array.isArray(data.tape)) throw Error('Invalid trtrade premium tape')
    if (!data.tape.length) continue
    let last = 0
    for (const row of data.tape) {
      if (!Array.isArray(row) || row.length !== 4) throw Error('Invalid trtrade premium row')
      const hm = premiumMinute(row[0], date), time = nyEpoch(date,hm)
      if (time <= last) throw Error('Unordered trtrade premium tape')
      last = time
      if (!boardOnly && time <= closed) choose(tape,hm,{observed,value:[hm,row[1],row[2],row[3]]},at)
    }
    // Bảng theo strike không có timestamp riêng. Không gán ngược về điểm cuối tape.
    if (!boardOnly || observed < last || observed < (board?.at ?? 0)) continue
    const barAt = observed-observed%60
    const parsed = premiumBoard.safeParse(data)
    if (!parsed.success) continue
    const bar = ctx.bars.findLast(b=>b.time===barAt)
    if (!bar || bar.closeTicks <= 0) continue
    const conversion = {symbol:ctx.symbol,barAt,close:bar.closeTicks*ctx.tickSize}
    board = {at:observed,conversion,spot:parsed.data.profile.spot,optionPack:{ticker,date,premium:parsed.data.premium}}
  }
  if (board) return validated(ticker,[{date,snapshots:[board]}])
  if (!tape.size) return
  return validated(ticker,[{date,tape:[...tape.keys()].sort().map(hm=>tape.get(hm)!.value)}])
}

function rawRows({data}:Snapshot) {
  if (!data || typeof data !== 'object' || !('rows' in data) || !Array.isArray(data.rows)) throw Error('Invalid trtrade UW rows')
  return data.rows
}

const histories = new WeakMap<Snapshot[], OptionArchive>()
function signed(rows: Snapshot[], date: string) {
  const minutes = new Map<number,Signed>()
  for (const snapshot of rows) {
    const seen = new Set<number>()
    for (const row of rawRows(snapshot)) {
      if (!Array.isArray(row) || row.length !== 10 || !Number.isSafeInteger(row[0]) || row[0]%60 ||
          !row.every(Number.isFinite)) throw Error('Invalid trtrade drift minute')
      const [t,calls,puts,delta] = row
      if (nyDay(t) !== date) continue
      // Một bản cập nhật thay thế tổng của phút cũ, không cộng dồn các snapshot.
      const prev = seen.has(t) ? minutes.get(t) : undefined
      minutes.set(t,prev ? [t,prev[1]+calls,prev[2]+puts,prev[3]+delta] : [t,calls,puts,delta])
      seen.add(t)
    }
  }
  return {date,signed:[...minutes.values()].sort((a,b)=>a[0]-b[0])}
}

function darkpool(rows: Snapshot[], date: string) {
  const px = [...priceMap(rows,date).values()].sort((a,b)=>a[0]-b[0])
  const prints: unknown[] = []
  // Cùng một giây có thể khớp nhiều lần. Lấy số lần xuất hiện lớn nhất qua các cửa sổ.
  const maximum = new Map<string,number>()
  for (const snapshot of rows) {
    const counts = new Map<string,number>()
    for (const row of rawRows(snapshot)) {
      if (!Array.isArray(row) || row.length !== 11 || !Number.isFinite(row[0]) || !Number.isSafeInteger(row[2]) ||
          row[2] <= 0 || ![-1,0,1].includes(row[4]) || ![0,1].includes(row[5]) || ![0,1].includes(row[10]) ||
          !row.every(v=>v === null || Number.isFinite(v))) throw Error('Invalid trtrade dark print')
      if (row[10] || nyDay(row[0]) !== date) continue
      if (rows.length > 1) {
        const key = JSON.stringify(row), n = (counts.get(key) ?? 0) + 1
        counts.set(key,n)
        if (n <= (maximum.get(key) ?? 0)) continue
        maximum.set(key,n)
      }
      prints.push(row)
    }
  }
  return {date,darkpool:{prints,px}}
}

async function history(frame: Frame, date: string, dark: boolean) {
  const {ctx,ticker,at,closed} = frame
  const rows = await uwRows(ticker,dark ? 'dark' : 'drift',date,at)
  if (!rows.length) return
  let archive = histories.get(rows)
  if (!archive) {
    archive = validated(ticker,[dark ? darkpool(rows,date) : signed(rows,date)])
    histories.set(rows,archive)
  }
  const day = archive.days[0]
  if (!dark) return day?.signed?.length && day.signed[0][0] <= closed ? day : undefined
  if (!day?.darkpool?.prints.length) return
  const px = priceMap(rows,date), native = ctx.symbol === ticker
  const chart = new Set(ctx.bars.filter(b=>b.time<=at && b.closeTicks>0).map(b=>b.time))
  const prints = day.darkpool.prints.filter(([t])=>{
    const start = Math.floor(t/60)*60
    return t <= at && chart.has(start) && (native || (start <= closed && px.has(start)))
  })
  if (prints.length) return {date,darkpool:{prints,px:day.darkpool.px}}
}

async function uw(frame: Frame, id: string) {
  const {ctx,ticker,at,closed} = frame, dark = id === 'TV_DARKPOOL'
  const n = Number(readSettings(id,ctx.inputs).days)
  const dates = new Set<string>()
  let previous = Infinity
  for (let i=ctx.bars.length-1; i>=0 && dates.size<n; i--) {
    const t = ctx.bars[i].time
    if (t > (dark ? at : closed) || t >= previous) continue
    const date = nyDay(t)
    previous = nyEpoch(date,'00:00')
    if (new Date(date+'T12:00Z').getUTCDay()%6) dates.add(date)
  }
  const days = (await Promise.all([...dates].reverse().map(date=>history(frame,date,dark)))).filter(d=>d!==undefined)
  if (days.length) return {ticker,days}
}

export async function trtradeOptions(id:string,ctx:TVContext):Promise<Record<string,unknown>|undefined> {
  const key = archiveKey(id,ctx.symbol), at = ctx.supplemental?.cursorTs, ticker = etfFor(ctx.symbol)
  if (!key || (ticker !== 'QQQ' && ticker !== 'SPY') || ctx.timeframe !== '1m' || !ctx.bars.length ||
      typeof at !== 'number' || !Number.isFinite(at) || at <= 0 || ctx.tickSize <= 0) return
  const frame: Frame = {ctx,at,closed:closedMinute(at),date:nyDay(at),ticker}
  let archive: OptionArchive | undefined
  switch (key.kind) {
    case 'gex': archive = await gex(frame,id); break
    case 'levels': archive = await levels(frame); break
    case 'smile': archive = await smile(frame); break
    case 'ivwalls': archive = await walls(frame,id); break
    case 'premium': archive = await premium(frame,id); break
    case 'dark': case 'drift': archive = await uw(frame,id); break
  }
  if (!archive) return
  const options = releasedArchive(archive,at,frame.closed)
  const availability = id === 'TV_PREMSTRIKE' || key.kind === 'levels' ? '' : ' · publication unverified'
  return {options,optionMinuteThrough:frame.closed,feedNote:`trtrade · ${ticker} ${key.label} · partial history${availability}`}
}
