import { z } from 'zod'
import { executionModelSchema } from '../fill-engine/execution-model'
import { fetchApi, fetchEconMeta, fetchEconWeek, fetchSymbols } from '../api/client'
import { decodeBarFrame } from '../api/binary-frame'
import type { SymbolMeta } from '../api/types'
import type { Bar1m } from '../fill-engine/types'
import { BarSource } from '../replay/bar-source'
import type { Assignment, Batch, Opportunity, Phase } from './records'

export type Costs = Opportunity['cost']
export interface Tape {
  batch: Batch
  symbol: string
  step: number
  bars: Bar1m[]
  gaps: number
  expected: number
  cost: Costs
  provenance: string
  zone: string
  news: number[]
  newsError?: string
}
export interface Sources { tapes: Map<string, Tape>; errors: string[] }
export const tapeKey = (session: string, symbol: string): string => JSON.stringify([session, symbol])
const saved = z.object({ config: z.object({ symbol: z.string(), tickValueCents: z.number().int().positive(),
  commissionPerSideCents: z.number().int().nonnegative(), slippageTicks: z.number().finite().nonnegative(),
  executionModel: executionModelSchema.optional() }),
  position: z.object({ entryTs: z.number().int() }).nullish() })

export function savedFill(batch: Batch, symbol: string): z.infer<typeof saved> | undefined {
  const config = batch.session.config
  const by = config?.bySymbol
  const parsed = saved.safeParse(by && typeof by === 'object' && Object.hasOwn(by, symbol)
    ? (by as Record<string, unknown>)[symbol] : config?.fill)
  if (parsed.success && parsed.data.config.symbol === symbol) return parsed.data
}

async function readBars(symbol: string, step: number, from: number, to: number, signal: AbortSignal): Promise<Bar1m[]> {
  const bars: Bar1m[] = []
  const limit = 20000
  let version: string | null = null
  for (let start = from; start <= to; start += step * limit) {
    const end = Math.min(to, start + step * (limit - 1))
    const query = new URLSearchParams({ symbol, tf: step === 5 ? '5s' : '1m', from: String(start), to: String(end), limit: String(limit) })
    const res = await fetchApi('/api/v1/bars?' + query, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
    if (res.headers.get('X-Bars-Truncated') === '1') throw new Error('Truncated bar page')
    const validator = res.headers.get('ETag')
    if (version && validator !== version) throw new Error('Feed changed or missing dataset validator')
    version = validator
    const page = new BarSource(decodeBarFrame(await res.arrayBuffer()))
    for (let i = 0; i < page.count; i++) {
      const b = page.at(i)!
      if (b.ts < start || b.ts > end || b.ts % step || b.ts <= (bars.at(-1)?.ts ?? 0) ||
          b.lowTicks > Math.min(b.openTicks, b.closeTicks) || b.highTicks < Math.max(b.openTicks, b.closeTicks)) {
        throw new Error('Invalid OHLC, timestamp or bar order')
      }
      bars.push(b)
    }
  }
  return bars
}

async function calendar(from: number, through: number, signal: AbortSignal): Promise<number[]> {
  const meta = await fetchEconMeta(AbortSignal.any([signal, AbortSignal.timeout(10000)]))
  if (!meta.available || from < meta.firstTs || through > meta.lastTs) throw new Error('Outside calendar coverage')
  const times: number[] = []
  for (let at = from; at <= through;) {
    const week = await fetchEconWeek({ at, cursorTs: from, timeZone: 'UTC', minImportance: 'high' },
      AbortSignal.any([signal, AbortSignal.timeout(10000)]))
    if (week.weekEnd <= at) throw new Error('Invalid calendar week')
    for (const e of week.events) if (e.ts > from && e.ts <= through && e.importance === 'high') times.push(e.ts)
    at = week.weekEnd
  }
  return times.sort((a, b) => a - b)
}

async function readTape(batch: Batch, meta: SymbolMeta, signal: AbortSignal, pin?: Assignment): Promise<Tape> {
  const { startTs, cursorTs } = batch.session
  const { symbol, ranges } = meta
  const recorded = savedFill(batch, symbol)?.config
  if (recorded?.executionModel || pin?.cost?.executionModel) {
    throw new Error('Dynamic execution excluded: a static counterfactual cannot reproduce the original order sequence or costs.')
  }
  if (!Number.isSafeInteger(startTs) || !Number.isSafeInteger(cursorTs) || startTs <= 0 || cursorTs < startTs || cursorTs > 0xffffffff) {
    throw new Error('Invalid session bounds')
  }
  const fine = ranges['5s']
  const step = fine && fine.from <= startTs && fine.to >= cursorTs ? 5 : 60
  const feed = step === 5 ? '5s' : '1m'
  if (pin && (pin.feed !== feed || pin.startTs !== startTs || pin.dataset === 'external')) throw new Error('No matching pinned history')
  if (!ranges[feed]) throw new Error('No confirmed local feed')
  const from = Math.ceil(startTs / step) * step
  // Replay cursors identify the last processed base bar. Never import the
  // remainder of its minute when borrowing a coarser feed for a fine cursor.
  const to = step === 60 && (fine || cursorTs % 60) ? Math.floor(cursorTs / 60) * 60 - 60 : cursorTs
  const bars = await readBars(symbol, step, from, to, signal)
  // The HTTP ETag is a stat validator, not the content digest used by pins.
  if (pin) {
    const query = new URLSearchParams({ symbol, tf: feed })
    const version = await fetchApi('/api/v1/data-version?' + query, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
    if (z.object({ tag: z.string() }).parse(await version.json()).tag !== pin.dataset) throw new Error('Dataset no longer matches pin')
  }
  const expected = Math.max(0, Math.floor((to - from) / step) + 1)
  const cost = pin?.cost ?? recorded ?? { symbol, tickValueCents: Math.round(meta.tickSize * meta.pointValue * 100),
    commissionPerSideCents: Math.round(meta.commissionPerSide * 100), slippageTicks: meta.defaultSlippageTicks }
  if (cost.symbol !== symbol || cost.tickValueCents <= 0) throw new Error('Invalid symbol costs')
  return { batch, symbol, step, bars, expected, gaps: expected - bars.length, cost, zone: meta.sessionTz, news: [],
    provenance: pin?.cost ? 'pinned' : recorded ? 'session' : 'symbol defaults' }
}

interface Scope { batches: Batch[]; pins: Assignment[]; phase: Phase; plans: Opportunity[] }
export async function loadSources(scope: Scope, includeNews: boolean, signal: AbortSignal): Promise<Sources> {
  const { batches, phase, pins, plans } = scope
  const tapes = new Map<string, Tape>()
  const errors: string[] = []
  const metadata = new Map((await fetchSymbols()).map(m => [m.symbol, m]))
  const pinned = new Map(pins.map(p => [p.sessionId, p]))
  const symbols = new Map<string, Set<string>>()
  for (const b of batches) symbols.set(b.session.id, new Set([b.session.symbol, ...b.trades.map(r => r.symbol)]))
  for (const plan of plans) symbols.get(plan.sessionId)?.add(plan.symbol)
  async function load(batch: Batch): Promise<void> {
    const s = batch.session
    const pin = pinned.get(s.id)
    if (s.sealed || pin && pin.phase !== phase || s.kind === 'live' || batch.changed) {
      errors.push((s.name || s.symbol) + ': sealed, different phase, live or changed pin. Excluded.')
      return
    }
    for (const symbol of symbols.get(s.id)!) {
      signal.throwIfAborted()
      try {
        const meta = metadata.get(symbol)
        if (!meta || pin && symbol !== s.symbol) throw new Error('No matching local symbol or pin')
        const tape = await readTape(batch, meta, signal, pin)
        if (includeNews && tape.bars.length) {
          try { tape.news = await calendar(s.startTs, s.cursorTs + 300, signal) }
          catch (error) { signal.throwIfAborted(); tape.newsError = String(error) }
        }
        tapes.set(tapeKey(s.id, symbol), tape)
      } catch (error) { signal.throwIfAborted(); errors.push((s.name || s.id) + ' · ' + symbol + ': ' + String(error)) }
    }
  }
  for (let i = 0; i < batches.length; i += 3) await Promise.all(batches.slice(i, i + 3).map(load))
  return { tapes, errors }
}
