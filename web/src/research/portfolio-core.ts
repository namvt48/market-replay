import { dailyRisk } from './metrics'

export interface Close { sessionId: string; id: string; symbol: string; side: 'long' | 'short'; qty: number
  entryTs: number; exitTs: number; realizedCents: number; feesCents: number; ambiguous?: boolean }
export interface Sleeve {
  name: string; capital: number; allocation: number; total: number; trades: Close[]
  sessions: { id: string; startTs: number; cursorTs: number }[]
}
export interface PortfolioInput { sleeves: Sleeve[]; window: number; extra: number; shock: number }
interface Moment { starts: number[]; ends: number[]; closes: { source: number; index: number }[] }
interface Point {
  ts: number; equity: number; dd: number; atRisk: number; active: number; closes: Moment['closes']
}
interface Series { dates: number[]; values: number[]; under: boolean[]; worst: number; net: number; fees: number }
interface Pair { a: number; b: number; n: number; both: number; either: number; losses: number; r: number | null
  rolling: { day: number; start: number; r: number | null }[] }
const sum = (a: number[]) => a.reduce((n,v) => n+v,0)
const safe = (n: number) => {
  if (!Number.isSafeInteger(n)) throw Error('Invalid or unsafe accounting amount.')
  return n
}

// Scale cumulative net, not individual contracts. Round once at each mark,
// symmetrically, so changing the order of simultaneous fills cannot move equity.
function scale(value: number, s: Sleeve) {
  if (s.allocation === s.capital) return value
  const units = BigInt(s.capital)
  return safe(Math.sign(value)*Number((BigInt(Math.abs(value))*BigInt(s.allocation) + units/2n)/units))
}

function timeline(sleeves: Sleeve[]) {
  const owners = new Set<string>(), seen = new Set<string>(), ledgers = new Set<string>()
  const events = new Map<number,Moment>()
  function at(ts: number) {
    const saved = events.get(ts)
    if (saved) return saved
    const event: Moment = { starts:[], ends:[], closes:[] }
    events.set(ts,event)
    return event
  }
  let instantaneous = 0, ambiguous = 0
  sleeves.forEach((s,i) => {
    if (safe(s.capital) <= 0 || safe(s.allocation) <= 0 || !s.trades.length) throw Error('Each sleeve needs positive capital and eligible closes.')
    const bounds = new Map(s.sessions.map(w => [w.id,w]))
    for (const w of s.sessions) {
      if (owners.has(w.id) || safe(w.startTs) <= 0 || safe(w.cursorTs) < w.startTs || w.cursorTs > 0xffffffff) throw Error('Overlapping ownership or invalid session bounds.')
      owners.add(w.id)
    }
    const fingerprints = new Map<string,string[]>()
    s.trades.forEach((t,index) => {
      const w = bounds.get(t.sessionId), key = JSON.stringify([t.sessionId,t.id])
      if (!w || seen.has(key) || safe(t.entryTs) < w.startTs || safe(t.exitTs) > w.cursorTs || t.exitTs < t.entryTs ||
        safe(t.qty) <= 0 || safe(t.feesCents) < 0 || !Number.isSafeInteger(t.realizedCents)) throw Error('Duplicate, invalid or out-of-window trade.')
      seen.add(key)
      const journal = fingerprints.get(t.sessionId) ?? []
      journal.push(JSON.stringify([t.symbol,t.side,t.qty,t.entryTs,t.exitTs,t.realizedCents,t.feesCents]))
      fingerprints.set(t.sessionId,journal)
      if (t.ambiguous) ambiguous++
      if (t.entryTs < t.exitTs) { at(t.entryTs).starts.push(i); at(t.exitTs).ends.push(i) }
      else instantaneous++
      at(t.exitTs).closes.push({source:i,index})
    })
    for (const journal of fingerprints.values()) {
      const signature = journal.sort().join('|')
      if (ledgers.has(signature)) throw Error('Two selected replays have identical eligible fills. Remove one to avoid double counting.')
      ledgers.add(signature)
    }
  })
  return { events:[...events].sort(([a],[b]) => a-b), instantaneous, ambiguous }
}

function snapshot(s: Sleeve) {
  return { s, active:0, raw:0, fees:0, net:0, peak:0, dd:0, days:new Map<number,number>() }
}
function mark(book: ReturnType<typeof snapshot>, delta: number, day: number) {
  book.raw = safe(book.raw+delta)
  const value = scale(book.raw,book.s), change = safe(value-book.net)
  book.net = value
  book.peak = Math.max(book.peak,value)
  book.dd = Math.max(book.dd,safe(book.peak-value))
  book.days.set(day,safe((book.days.get(day) ?? 0)+change))
  return change
}
function combine(input: PortfolioInput) {
  const { sleeves, extra } = input, { events, instantaneous, ambiguous } = timeline(sleeves)
  const accounts = sleeves.map(snapshot), points: Point[] = []
  const capital = safe(sum(sleeves.map(s => s.allocation)))
  let peak = capital, equity = capital, drawdown = 0, concurrent = 0, maxActive = 0, maxCapital = 0
  for (const [ts,event] of events) {
    const previous = points.at(-1)
    if (previous && previous.active > 1) concurrent += ts-previous.ts
    // Each partial exit contributes one interval, but exposure is the union
    // of those intervals within the sleeve, not a count of exit rows.
    for (const i of event.ends) accounts[i].active--
    for (const i of event.starts) accounts[i].active++
    const delta = new Map<number,number>()
    for (const { source:i, index } of event.closes) {
      const t = sleeves[i].trades[index], stress = safe(extra*2*t.qty)
      accounts[i].fees = safe(accounts[i].fees + t.feesCents + stress)
      delta.set(i,safe((delta.get(i) ?? 0)+safe(t.realizedCents-stress)))
    }
    for (const [i,change] of delta) equity = safe(equity + mark(accounts[i],change,Math.floor(ts/86400)))
    peak = Math.max(peak,equity)
    drawdown = Math.max(drawdown,safe(peak-equity))
    let atRisk = 0, active = 0
    for (const a of accounts) if (a.active) { active++; atRisk += a.s.allocation }
    maxActive = Math.max(maxActive,active)
    maxCapital = Math.max(maxCapital,atRisk)
    points.push({ts,equity,dd:peak-equity,atRisk,active,closes:event.closes})
  }
  safe(equity-capital)
  const series = accounts.map(a => {
    let total = 0, top = 0, worst = 0
    const values = [...a.days.values()]
    const under = values.map(v => { total += v; top = Math.max(top,total); worst = Math.min(worst,v); return total < top })
    return { dates:[...a.days.keys()], values, under, worst, net:a.net, fees:scale(a.fees,a.s), dd:a.dd }
  })
  return { points,series,capital,equity,drawdown,concurrent,maxActive,maxCapital,instantaneous,ambiguous }
}

// Center both series for every window. Subtracting raw squares loses the
// variation of nearly constant strategies; zero variance remains undefined.
function moments(x: number[], y: number[], from = 0, to = x.length) {
  if (to === from) return { xy:0,yy:0,r:null }
  let xx = 0, yy = 0, xy = 0, a = 0, b = 0
  for (let i = from; i < to; i++) { a += x[i]; b += y[i] }
  a /= to-from; b /= to-from
  for (let i = from; i < to; i++) {
    const dx = x[i]-a, dy = y[i]-b
    xx += dx*dx; yy += dy*dy; xy += dx*dy
  }
  return { xy,yy,r:to-from < 3 || !xx || !yy ? null : Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))) }
}
function pair(a: number,b: number,series: Series[],window: number): Pair {
  const left = series[a], right = series[b], days: number[] = [], x: number[] = [], y: number[] = []
  let both = 0, either = 0, losses = 0, j = 0
  left.dates.forEach((day,i) => {
    while (right.dates[j] < day) j++
    if (right.dates[j] !== day) return
    days.push(day); x.push(left.values[i]); y.push(right.values[j])
    if (left.under[i] || right.under[j]) either++
    if (left.under[i] && right.under[j]) both++
    if (left.values[i] < 0 && right.values[j] < 0) losses++
  })
  const rolling: Pair['rolling'] = []
  for (let end = window; end <= days.length; end++) {
    rolling.push({ day:days[end-1], start:days[end-window], r:moments(x,y,end-window,end).r })
  }
  return { a,b,n:days.length,both,either,losses,r:moments(x,y).r,rolling }
}

function aligned(series: Series[]) {
  const lookup = series.map(s => new Map(s.dates.map((day,i) => [day,s.values[i]])))
  const dates = series[0].dates.filter(day => lookup.every(m => m.has(day)))
  const rows = lookup.map(m => dates.map(d => m.get(d)!))
  const joint = dates.map((day,i) => {
    const values = rows.map(r => r[i]), losses = values.filter(v => v < 0)
    return { day, losses:losses.length, net:safe(sum(values)) }
  })
  const daily = joint.map(d => d.net)
  const contribution = rows.map(r => {
    if (daily.length < 3) return null
    const { xy,yy } = moments(r,daily)
    return yy ? xy/yy : null
  })
  const risk = dailyRisk(daily)
  const stressDays = joint.filter(d => d.losses >= 2).sort((a,b) => a.net-b.net)
  return { days:dates.length,contribution,risk,stressDays }
}

export function portfolio(input: PortfolioInput) {
  const { window, extra, sleeves, shock } = input
  if (sleeves.length < 2 || sleeves.length > 12 || !Number.isSafeInteger(window) || window < 3 || window > 252 ||
      !Number.isSafeInteger(extra) || extra < 0 || extra > 1000000 || !Number.isSafeInteger(shock) || shock < 100 || shock > 1000) {
    throw Error('Use 2–12 strategies, a 3–252 day window, 0–1,000,000 extra cents and 100–1,000% shock.')
  }
  const ledger = combine(input), pairs: Pair[] = []
  for (let i = 0; i < sleeves.length; i++) {
    for (let j = i+1; j < sleeves.length; j++) pairs.push(pair(i,j,ledger.series,window))
  }
  const losses = ledger.series.map(s => s.worst)
  const stress = losses.every(v => v < 0) ? -Math.round(safe(-sum(losses)*shock)/100) : null
  return { ...ledger, ...aligned(ledger.series), pairs, stress }
}
export type PortfolioReport = ReturnType<typeof portfolio>
