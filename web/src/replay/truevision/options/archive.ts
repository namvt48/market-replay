import { z } from 'zod'
import { sessionOpenTimestamp } from '../../session-date'

// Supplemental contract: options = { ticker, days: [{ date, ... }] }. Minute
// fields are NY HH:mm. Epochs are seconds. USD in tape/prints; $M in surfaces.
// Neither a day label nor the current bar establishes when a packed snapshot
// existed: spot, qo1, strikes and optionPack require an explicit capture time.
const n = z.number(), price = n.positive(), epoch = n.nonnegative().max(253402300799)
const hm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const date = z.iso.date(), ticker = z.enum(['QQQ', 'SPY', 'GLD'])
const surfaceRow = z.array(n.nullable()).min(1).max(6)
const surface = z.record(z.string().regex(/^\d+(?:\.\d+)?$/), surfaceRow)
const level = price.nullish()
const pack = z.object({
  ticker, date,
  levels: z.object({ call_wall: level, put_wall: level, flip: level }).optional(),
  maxpain: z.array(z.tuple([date, price])).optional(),
  premium: z.object({ rows: z.array(z.tuple([price, n.nonnegative(), n.nonnegative()])) }).optional(),
  hau: z.object({ rows: z.array(z.tuple([price, n, n])), flip: level, short: level, long: level }).optional(),
})
const expiry = z.object({ exp: date, dte: n.nonnegative(), atm: price.optional() })
const stamped = z.object({ ticker, date, ts: hm, spot: price, availableAt: epoch.optional() })
const iv = stamped.extend({ hv20: n.nonnegative().nullish(), exps: z.array(expiry.extend({
  walls: z.object({ '1': price, '-1': price, '2': price, '-2': price }),
})).min(1) })
const smile = stamped.extend({ exps: z.array(expiry.extend({
  pts: z.array(z.tuple([price, price])).nonempty().refine(rows => rows.every(([k], i) => !i || k > rows[i - 1][0])),
})).min(1) })
const candle = z.tuple([epoch, n, n, n, price]).rest(n)
const day = z.object({
  date,
  snapshots: z.array(z.object({ at: epoch, spot: price.optional(), qo1: z.string().optional(), optionPack: pack.optional(),
    estimated: z.array(z.object({key:z.enum(['cw','pw','gc','gp','dc','dp','flip','oic','oip','mp']),k:price})).min(1).max(10).optional(),
    // Chart minute close actually observed alongside spot, not its later settlement.
    conversion: z.object({ symbol: z.string(), barAt: epoch, close: price }).optional(),
    strikes: z.array(z.tuple([price, z.enum(['C', 'P']), n.nonnegative()])).optional(),
  })).optional(),
  surface: z.object({ slices: z.array(z.tuple([hm, surface])), spot: z.array(z.tuple([hm, price])).optional() }).optional(),
  timeline: z.object({ fields: z.array(z.string()), data: z.array(z.array(z.union([n, hm, z.null()]))) }).optional(),
  tape: z.array(z.tuple([hm, price, n.nonnegative(), n.nonnegative()])).optional(),
  signed: z.array(z.tuple([epoch, n, n, n])).optional(),
  darkpool: z.object({ prints: z.array(z.tuple([epoch, price, n.nonnegative(), n.nonnegative(), n, z.union([z.boolean(), n])]).rest(z.unknown())), px: z.array(candle) }).optional(),
  iv: z.array(iv).optional(), smiles: z.array(smile).optional(),
})
const schema = z.object({ ticker, days: z.array(day).refine(days => new Set(days.map(d => d.date)).size === days.length),
  // Historical closes paired with ETF observations, used for strike conversion only.
  conversionCloses: z.object({ symbol: z.string(), rows: z.array(z.tuple([epoch, price])) }).optional(),
})
export type OptionArchive = z.infer<typeof schema>
export type OptionDay = OptionArchive['days'][number]
export type IVSnapshot = z.infer<typeof iv>
export type SmileSnapshot = z.infer<typeof smile>
export type Surface = z.infer<typeof surface>
const validated = new WeakMap<object, OptionArchive | null>()
export function archiveFor(input: unknown, symbol: string) {
  if (!input || typeof input !== 'object') return null
  if (!validated.has(input)) {
    const parsed = schema.safeParse(input)
    validated.set(input, parsed.success ? parsed.data : null)
    if (parsed.success) validated.set(parsed.data, parsed.data)
  }
  const archive = validated.get(input), etf = etfFor(symbol)
  return archive?.ticker === etf ? archive : null
}

// Versioned replay packs use closed minutes; singleton live observations have
// an independent availability timestamp, and are never treated as earlier closes.
export function releasedArchive(a: OptionArchive, at: number, closed: number): OptionArchive {
  const days = a.days.filter(d => d.date <= nyDay(at)).map(d => {
    const started = (hm: string) => nyEpoch(d.date, hm) <= closed
    const released = (s: IVSnapshot | SmileSnapshot) => started(s.ts) && (s.availableAt ?? Infinity) <= at
    const ts = d.timeline?.fields.indexOf('ts') ?? -1
    return { ...d, snapshots: d.snapshots?.filter(s => s.at <= at && (s.at % 60 !== 0 || s.at <= closed)),
      surface: d.surface && { slices: d.surface.slices.filter(([hm]) => started(hm)), spot: d.surface.spot?.filter(([hm]) => started(hm)) },
      tape: d.tape?.filter(([hm]) => started(hm)),
      timeline: d.timeline && { fields: d.timeline.fields, data: d.timeline.data.filter(row => typeof row[ts] === 'string' && started(String(row[ts]))) },
      signed: d.signed?.filter(([t]) => t <= closed),
      darkpool: d.darkpool && { prints: d.darkpool.prints.filter(([t]) => t <= at), px: d.darkpool.px.filter(([t]) => t <= closed) },
      iv: d.iv?.filter(released), smiles: d.smiles?.filter(released),
    }
  })
  const c = a.conversionCloses
  const view = { ticker: a.ticker, days, conversionCloses: c && { symbol: c.symbol, rows: c.rows.filter(([t]) => t <= closed) } }
  validated.set(view, view)
  return view
}
export function etfFor(symbol: string) {
  const s = symbol.toUpperCase().replace(/^#/, '')
  if (/^(QQQ|SPY|GLD)/.test(s)) return s.slice(0, 3)
  return /^M?NQ/.test(s) ? 'QQQ' : /^M?ES/.test(s) ? 'SPY' : /^M?GC/.test(s) ? 'GLD' : null
}
const ny = 'America/New_York', nyDate = new Intl.DateTimeFormat('en-CA', { timeZone: ny, dateStyle: 'short' })
const openCache = new Map<string, number>()
export const nyDay = (t: number) => nyDate.format(t * 1000)
export function nyEpoch(date: string, minute: string) {
  let open = openCache.get(date)
  if (open === undefined) {
    open = sessionOpenTimestamp(date, ny)!
    if (openCache.size >= 1024) openCache.clear()
    openCache.set(date, open)
  }
  return open + (+minute.slice(0, 2) * 60 + +minute.slice(3) - 570) * 60
}
export function nyOffset(t: number) {
  const d = nyDay(t)
  return Date.parse(d + 'T12:00:00Z') / 1000 - nyEpoch(d, '12:00')
}
export function previousWeekday(date: string) {
  const d = new Date(date + 'T12:00Z')
  do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() % 6 === 0)
  return d.toISOString().slice(0, 10)
}
export function asOf<T>(rows: readonly T[], time: (r: T) => number, t: number): T | undefined {
  let lo = 0, hi = rows.length
  while (lo < hi) { const m = (lo + hi) >>> 1; if (time(rows[m]) <= t) lo = m + 1; else hi = m }
  return rows[lo - 1]
}
