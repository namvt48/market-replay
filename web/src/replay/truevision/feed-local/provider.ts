import { covers, epoch, maxLookback, maxPacks, note, studies, validHeader, type Header } from './manifest'
import type { Checked } from './validate'

export type Entry = { header: Header; read: () => Promise<string>; digest: string }
async function open(e: Entry) {
  // This module is also imported by the menu: only the worker should pay for the packet schemas.
  const text = await e.read(), {validate, maxBytes} = await import('./validate')
  if (text.length > maxBytes) throw Error('Local pack exceeds byte limit')
  const bytes = new TextEncoder().encode(text)
  if (bytes.length > maxBytes) throw Error('Local pack exceeds byte limit')
  const digest = await crypto.subtle.digest('SHA-256',bytes)
  if (Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('') !== e.digest) throw Error('Local pack content digest mismatch')
  const data = validate(JSON.parse(text))
  const h = data.header, m = e.header
  if (h.from !== m.from || h.until !== m.until || h.kind !== m.kind || h.symbol !== m.symbol || JSON.stringify(h.windows) !== JSON.stringify(m.windows)) throw Error('Local pack eligibility mismatch')
  return data
}
function project(id: string, p: Checked, at: number, from: number): Record<string,unknown> | Promise<Record<string,unknown>> | undefined {
  const kind = p.header.kind, feedNote = note[kind]
  if (kind === 'smile' && p.smile) {
    const s = p.smile
    return {options:{ticker:s.ticker, days:[{date:s.date, smiles:[s]}]}, feedNote}
  }
  if (kind === 'vixClose') return {vixRows:p.rows, feedNote}
  if (kind === 'options0dte') return import('./model').then(m => m.modelFeed(id,p,at,feedNote))
  if (kind === 'footprint' || kind === 'gamma0dte') return sampleFeed(p, at, feedNote)
  // Rows are ordered by both event and availability. A late published group keeps its
  // original event time but cannot enter the packet until publication.
  const start = Math.max(from, at - maxLookback)
  let lo = 0, hi = p.rows.length
  while (lo < hi) { const m = (lo + hi) >>> 1; if ((p.rows[m][0] as number) < start) lo = m + 1; else hi = m }
  const first = lo; hi = p.availableAt.length
  const end = kind === 'prints5s' ? Math.floor(at / 5) * 5 + 5 : undefined
  while (lo < hi) {
    const m = (lo + hi) >>> 1
    if (end === undefined ? p.availableAt[m] <= at : p.availableAt[m] < end) lo = m + 1
    else hi = m
  }
  if (lo <= first) return undefined
  if (end !== undefined) return {prints:p.rows.slice(first,lo), printEndExclusive:end, feedNote}
  return kind === 'big' ? {big:p.rows.slice(first,lo), bigMin:p.bigMin, feedNote:feedNote + (id === 'TV_BIG' ? ' Reversal odds need matching minute bars.' : '')} : {[kind]:p.rows.slice(first,lo), feedNote}
}
const clock = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'})
const day = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',dateStyle:'short'})
function sampleFeed(p: Checked, at: number, feedNote: string) {
  if (p.header.kind === 'footprint') {
    const flowSourceBars = [], footprintByTime: Record<number,number[][]> = {}, deltaByTime: Record<number,number> = {}
    for (let i=0; i<p.rows.length && p.availableAt[i]<=at; i++) {
      const [time,openTicks,highTicks,lowTicks,closeTicks,volume,levels] = p.rows[i] as [number,number,number,number,number,number,number[][]]
      flowSourceBars.push({time,openTicks,highTicks,lowTicks,closeTicks,volume})
      footprintByTime[time] = levels
      deltaByTime[time] = levels.reduce((d,[,b,a]) => d+a-b,0)
    }
    return {flowSourceBars,footprintByTime,deltaByTime,flowMinute:flowSourceBars.at(-1)!.time,feedNote}
  }
  const slices = [], spot = []
  let projectionMinute = 0
  for (let i=0; i<p.rows.length && p.availableAt[i]<=at; i++) {
    const [t,path,levels] = p.rows[i] as [number,number[],number[][]]
    if (i && t !== Number(p.rows[i-1][0])+300) { slices.length=0; spot.length=0 }
    const hm = clock.format(t*1000)
    slices.push([hm,Object.fromEntries(levels.map(([k,c,v]) => [k,[c-v,null,null,null,c,-v]]))])
    for (let j=0; j<path.length && t+j*60+55<=at; j++) {
      projectionMinute = t+j*60
      spot.push([clock.format(projectionMinute*1000),path[j]])
    }
  }
  return {options:{ticker:'QQQ',days:[{date:day.format(at*1000),surface:{slices,spot}}]},projectionMinute,feedNote}
}
export function provider(entries: Entry[]) {
  if (entries.length > maxPacks || entries.some(e => !validHeader(e.header) || !/^[a-f0-9]{64}$/.test(e.digest))) throw Error('Invalid local replay manifest')
  const byStudy = new Map<string,Entry[]>()
  for (const entry of entries) for (const id of studies[entry.header.kind]) {
    const key = id + '/' + entry.header.symbol
    const group = byStudy.get(key)
    if (group) group.push(entry); else byStudy.set(key,[entry])
  }
  // Refuse ambiguous installations even if a caller bypassed the compiler.
  for (const group of byStudy.values()) {
    group.sort((a,b) => a.header.from-b.header.from)
    if (group.some((e,i) => i && group[i-1].header.until > e.header.from)) throw Error('Overlapping local replay packs')
  }
  function select(id: string, symbol: string, tf: string, at: number) {
    if (tf !== '1m' || !epoch(at)) return undefined
    return byStudy.get(id+'/'+symbol)?.find(e => covers(e.header,at))
  }
  let cached: { entry: Entry; data: Promise<Checked> } | undefined
  let options: { entry: Entry; data: Promise<Checked> } | undefined
  return {
    feedStatus(id: string,symbol: string,tf: string,at: number): 'partial' | undefined { return select(id,symbol,tf,at) ? 'partial' : undefined },
    feedExample(id: string,symbol: string,tf: string): number | undefined {
      if (tf !== '1m') return undefined
      for (const e of byStudy.get(id+'/'+symbol) ?? []) for (const [start,end] of e.header.windows) if (Math.ceil(start) < end) return Math.ceil(start)
    },
    async loadFeed(id: string,symbol: string,tf: string,at: number,from: number) {
      if (!Number.isFinite(from) || from < 0 || from > at) return undefined
      const e = select(id,symbol,tf,at)
      if (!e) return undefined
      if (e.header.kind === 'options0dte') {
        if (options?.entry !== e) options = {entry:e,data:open(e)}
        return project(id,await options.data,at,from)
      }
      if (cached?.entry !== e) cached = {entry:e,data:open(e)}
      return project(id,await cached.data,at,from)
    },
  }
}
