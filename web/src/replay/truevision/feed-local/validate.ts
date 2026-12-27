import { archiveFor, nyDay, nyEpoch, previousWeekday, type SmileSnapshot } from '../options/archive'
import { packet } from '../flow/packets'
import { epoch, maxLookback, studies, symbolOK, validHeader, type Header, type Kind } from './manifest'

export const maxBytes = 8 * 1024 * 1024
const tickerFor: Record<string,string> = {NQ:'QQQ',MNQ:'QQQ',QQQ:'QQQ',ES:'SPY',MES:'SPY',SPY:'SPY',GC:'GLD',MGC:'GLD',GLD:'GLD'}
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
const quantity = (n: unknown) => Number.isSafeInteger(n) && positive(n)
function requireThat(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
export type Input = {version: 1; kind: Kind; symbol: string; dataSymbol: string; sourceSha256: string; from: number; until: number; rows: unknown[]; availableAt: number[]; bigMin?: number}
export interface Checked {header: Header; rows: unknown[][]; availableAt: number[]; smile?: SmileSnapshot; bigMin?: number}
const fields = new Set(['version','kind','symbol','dataSymbol','sourceSha256','from','until','rows','availableAt','bigMin'])
function envelope(raw: unknown): Input {
  requireThat(raw && typeof raw === 'object' && Object.keys(raw).every(k => fields.has(k)), 'Unknown pack field or invalid object')
  const p = raw as Input
  requireThat(p.version === 1 && Object.hasOwn(studies, p.kind) && symbolOK(p.symbol), 'Unsupported version, kind or symbol')
  requireThat(typeof p.sourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(p.sourceSha256), 'Missing original archive SHA-256')
  const optionSample = p.kind === 'gamma0dte' || p.kind === 'options0dte'
  if (p.kind === 'footprint' || optionSample) requireThat(p.symbol === 'NQ', 'Expected NQ sample')
  const dataSymbol = p.kind === 'vixClose' ? 'VIX' : (p.kind === 'smile' || optionSample) ? tickerFor[p.symbol] : p.symbol
  requireThat(dataSymbol && p.dataSymbol === dataSymbol, 'Source instrument does not match chart binding')
  requireThat(epoch(p.from) && epoch(p.until) && Number.isInteger(p.from) && Number.isInteger(p.until) && p.until > p.from && p.until - p.from <= 86400 && nyDay(p.from) === nyDay(p.until - 1), 'Coverage must be one bounded NY date, [from,until)')
  requireThat(Array.isArray(p.rows) && p.rows.length > 0 && p.rows.length <= 100_000 && Array.isArray(p.availableAt) && p.availableAt.length === p.rows.length, 'Invalid row or publication count')
  requireThat(p.kind === 'big' ? quantity(p.bigMin) : p.bigMin === undefined, 'Only grouped trades require an observed bigMin')
  return p
}
function eventRows(p: Input, kind: 'prints' | 'big' | 'heat') {
  const rows = packet(kind, p.rows)!
  let previous = -Infinity
  for (const [i, r] of rows.entries()) {
    requireThat(epoch(r[0]) && r[0] >= previous && r[0] >= p.from && r[0] <= p.availableAt[i] && p.availableAt[i] - r[0] < maxLookback, 'Invalid event order, period or publication')
    if (kind === 'heat') {
      requireThat(r.length === 3 && (r.slice(1) as number[][][]).every(side => side.length <= 256 && side.every(v => v.length === 2 && positive(v[0]) && quantity(v[1]))) && ((r[1] as unknown[]).length || (r[2] as unknown[]).length), 'Expected bounded complete book snapshot, not book deltas')
      const [bids,asks] = [r[1],r[2]] as number[][][]
      for (const side of [bids,asks]) requireThat(new Set(side.map(level => level[0])).size === side.length, 'Duplicate depth price on one side')
      if (bids.length && asks.length) requireThat(Math.max(...bids.map(level=>level[0])) < Math.min(...asks.map(level=>level[0])), 'Locked or crossed book')
    } else {
      requireThat(positive(r[1]) && quantity(r[2]), 'Expected positive trade price and integer size')
      requireThat(kind === 'prints' ? r.length === 4 : r.length === 8 && quantity(r[4]) && Number.isSafeInteger(r[5]) && positive(r[6]) && positive(r[7]), 'Invalid print or full grouped-event tuple')
    }
    previous = r[0]
  }
  return rows
}
function smileRow(p: Input) {
  requireThat(p.rows.length === 1, 'One published smile snapshot per pack')
  const date = nyDay(p.from), ticker = p.dataSymbol
  const archive = archiveFor({ticker, days:[{date, smiles:p.rows}]}, p.symbol)
  const s = archive?.days[0].smiles?.[0]
  requireThat(s && s.date === date && s.ticker === ticker && s.availableAt === p.availableAt[0], 'Invalid smile or publication identity')
  const start = nyEpoch(date, s.ts)
  requireThat(start % 300 === 0 && p.from >= start && p.until <= start + 300 && s.availableAt >= start, 'Smile must be inside its original five-minute slot')
  requireThat(s.exps.length <= 16 && s.exps.every(e => {
    const days = (Date.parse(e.exp+'T00:00Z') - Date.parse(date+'T00:00Z')) / 86400000
    if (e.dte !== days || e.pts.length > 2048) return false
    const near = e.pts.filter(([strike]) => Math.abs(strike/s.spot - 1) <= 0.0300000001)
    return near.length >= 7 && near[0][0] < s.spot && near.at(-1)![0] > s.spot
  }), 'Missing or inconsistent expiry/near-spot strike history')
  return s
}
function checkModel(model: unknown, spot: number) {
  requireThat(model && typeof model === 'object' && Object.keys(model).length === 3 &&
    'oi' in model && 'iv' in model && 'greeks' in model, 'Expected QQQ model fields')
  const {iv,oi,greeks} = model
  requireThat(Array.isArray(iv) && iv.length === 5 && iv.every(positive) && iv[4]<iv[2] && iv[2]<spot &&
    spot<iv[1] && iv[1]<iv[3], 'Invalid ATM IV or walls')
  const paired = new Set<number>()
  for (const rows of [oi,greeks]) {
    requireThat(Array.isArray(rows) && rows.length && rows.length <= 8192, 'Missing option ladder')
    let last = 0
    for (const row of rows) {
      requireThat(Array.isArray(row) && positive(row[0]) && row[0]>last, 'Invalid option strike order')
      last = row[0]
      if (rows === oi) {
        const valid = (x: unknown) => x === null || x === 0 || quantity(x)
        requireThat(row.length===3 && valid(row[1]) && valid(row[2]) && (row[1]!=null || row[2]!=null), 'Invalid OI')
        if (row[1]!=null && row[2]!=null && (row[1] || row[2])) paired.add(last)
      } else requireThat(row.length===4 && paired.has(last) && row.every(Number.isFinite), 'Invalid paired Greeks')
    }
  }
  return paired
}
function sampleRows(p: Input, windows: [number,number][]) {
  const fp = p.kind === 'footprint', span = fp ? 60 : 300
  requireThat(p.from % span === 0 && p.until % span === 0, 'Unaligned sample bounds')
  let previous = -Infinity
  return p.rows.map((r, i) => {
    const model = p.kind === 'options0dte'
    requireThat(Array.isArray(r) && r.length === (fp ? 7 : model ? 4 : 3), 'Invalid sample row')
    const [t, open, high, low, close, volume] = r, levels = r[fp ? 6 : 2], seen = p.availableAt[i]
    requireThat(epoch(t) && t % span === 0 && t > previous && t >= p.from && t + span <= p.until &&
      seen >= t + 55 && seen < t + span, 'Invalid sample settlement')
    if (!fp) requireThat(Array.isArray(open) && open.length === 5 && open.every(positive), 'Missing QQQ spot path')
    requireThat(Array.isArray(levels) && levels.length > 0 && levels.length <= 8192, 'Invalid ladder')
    if (model) requireThat(seen === t+55 && t >= nyEpoch(nyDay(t),'09:30') && t+span <= nyEpoch(nyDay(t),'16:00'), 'Expected closed 0DTE sample during RTH')
    const paired = model ? checkModel(r[3],open[0]) : undefined
    let price = 0, sum = 0
    for (const level of levels) {
      requireThat(Array.isArray(level) && level.length === 3 && positive(level[0]) && level[0] > price &&
        level.every(v => Number.isFinite(v) && v >= 0) && level[1] + level[2] > 0, 'Invalid price row')
      price = level[0]
      if (paired) requireThat(paired.has(price), 'Missing paired OI for gamma')
      if (fp) {
        requireThat(Number.isSafeInteger(price * 4) && Number.isSafeInteger(level[1]) && Number.isSafeInteger(level[2]), 'Invalid NQ tick')
        sum += level[1] + level[2]
      }
    }
    if (fp) {
      requireThat(t === p.from + i * span && [open,high,low,close,volume].every(quantity) && sum === volume &&
        levels[0][0] * 4 === low && price * 4 === high && levels.some(v => v[0]*4 === open) && levels.some(v => v[0]*4 === close),
      'Inconsistent footprint or missing minute')
    }
    previous = t
    // Không để mất nến đã đóng khi nến kế tiếp đang chạy; không nối qua khoảng trống.
    if (fp && i > 0) windows[i - 1][1] = seen
    windows.push([seen,t + span])
    return r
  })
}
function vixRow(p: Input) {
  const [r] = p.rows, day = nyDay(p.from), prev = previousWeekday(day)
  requireThat(p.rows.length === 1 && Array.isArray(r) && r.length === 5 && r.slice(1).every(positive) && r[2] >= Math.max(r[1],r[4]) && r[3] <= Math.min(r[1],r[4]), 'Expected one finalized close-stamped VIX OHLC row')
  requireThat(p.from >= nyEpoch(day,'09:30') && p.until <= nyEpoch(day,'16:00') && new Date(day+'T12:00Z').getUTCDay() % 6 !== 0, 'VIX gate is weekday RTH only')
  requireThat(r[0] === nyEpoch(prev,'16:15') && p.availableAt[0] === r[0], 'VIX requires the previous weekday official 16:15 NY close published at close')
  return r
}
export function validate(raw: unknown): Checked {
  const p = envelope(raw), windows: [number,number][] = []
  requireThat(p.availableAt.every((v,i,a) => epoch(v) && v < p.until && (!i || v >= a[i-1]) && (p.kind === 'vixClose' || v >= p.from)), 'Invalid ordered publication epochs')
  let rows: unknown[][] = [], smile: SmileSnapshot | undefined
  if (p.kind === 'vixClose') { rows = [vixRow(p)]; windows.push([p.from,p.until]) }
  else if (p.kind === 'smile') { smile = smileRow(p); windows.push([p.availableAt[0],p.until]) }
  else if (p.kind === 'footprint' || p.kind === 'gamma0dte' || p.kind === 'options0dte') rows = sampleRows(p,windows)
  else {
    const barClock = p.kind === 'prints5s'
    if (barClock) requireThat(p.symbol === 'NQ' && p.from % 60 === 0 && p.until % 60 === 0 && p.until-p.from <= maxLookback, 'Invalid 5s tape bounds')
    rows = eventRows(p,p.kind === 'prints5s' ? 'prints' : p.kind)
    for (const [i,published] of p.availableAt.entries()) {
      // Timestamp gốc không đổi. Nhãn của nến đã đóng là giây mở đầu, không phải giây cuối.
      const seen = barClock ? Math.floor(published / 5) * 5 : published
      const end = Math.min(p.until,(Math.floor(seen/60)+1)*60, (rows[i][0] as number)+maxLookback), last = windows.at(-1)
      if (last && last[1] >= seen) last[1] = end
      else windows.push([seen,end])
    }
  }
  const header: Header = {version:1,kind:p.kind,symbol:p.symbol,from:p.from,until:p.until,windows}
  requireThat(validHeader(header),'Invalid derived eligibility')
  return {header, rows, availableAt:p.availableAt, smile, bigMin:p.bigMin}
}
