import { localIndicatorCatalog, runLocalIndicator } from '../replay/local-indicator-engine'
import catalog from '../replay/truevision/catalog.json'
import { trueVisionHistory } from './truevision-history'
import { PendingReads } from '../replay/pending-reads'
import { BarSource } from '../replay/bar-source'
import { DisplayAggregator } from '../replay/aggregate'
import { marketSessionIncludes, type MarketSession } from '../replay/market-session'
import { z } from 'zod'
import { marketSchema } from '../research/market-data'
import { decodeBarFrame, type BarFrame } from './binary-frame'
import type { CalendarEntry, ChartBarTicks, ClosedTrade, EconMeta, EconWeek, EconWeekQuery, IndicatorDescriptor, IndicatorRunResult, IndicatorInputValue, PersistedDrawing, PersistedDrawingTemplate, ReplaySession, SymbolMeta, Timeframe, WorkspaceSnapshotAck, WorkspaceSnapshotEnvelope } from './types'
import { timeframeSchema } from '../replay/timeframe'

const rangeSchema = z.object({ from: z.number(), to: z.number() })
const symbolSchema = z.object({
  marketSource: z.string().optional(),
  localFootprint: z.boolean().optional(),
  symbol: z.string(), name: z.string(), kind: z.string(), tickSize: z.number().positive(),
  pointValue: z.number().positive(), currency: z.string(), priceDecimals: z.number().int().nonnegative(),
  sessionTz: z.string(), rollRule: z.string(), commissionPerSide: z.number().nonnegative(),
  defaultSlippageTicks: z.number().int().nonnegative(), ranges: z.record(z.string(), rangeSchema),
})
export const sessionSchema = z.object({
  id: z.string(), name: z.string().default(''), symbol: z.string(), tf: timeframeSchema,
  startTs: z.number(), cursorTs: z.number(), equityCents: z.number(),
  status: z.enum(['active', 'paused', 'stopped']),
  kind: z.enum(['replay', 'eval', 'live']),
  config: z.record(z.string(), z.unknown()).nullable(), createdAt: z.number(), updatedAt: z.number(),
  deletedAt: z.number().optional(),
  rewound: z.boolean().optional(),
  sealed: z.boolean().optional(), studyPhase: z.string().optional(), initialBalanceCents: z.number().optional(),
  gradedCount: z.number().int().nonnegative().optional(), tradeCount: z.number().int().nonnegative().optional(), wins: z.number().int().nonnegative().optional(),
  netCents: z.number().int().optional(), winRate: z.number().min(0).max(1).optional(),
  firstEntryTs: z.number().int().optional(), lastExitTs: z.number().int().optional(),
})
export const tradeSchema = z.object({
  context: marketSchema.optional(),
  ambiguous: z.boolean().optional(),
  id: z.string(), sessionId: z.string(), symbol: z.string(), side: z.enum(['long', 'short']),
  qty: z.number().int(), entryTs: z.number(), entryPriceTicks: z.number(), exitTs: z.number(),
  exitPriceTicks: z.number(), realizedCents: z.number(), feesCents: z.number(),
  fillTickValueCents: z.number().int().optional(), entryCostCents: z.number().int().optional(), initialRiskCents: z.number().int().optional(), stopSlippageCents: z.number().int().optional(),
  mfeTicks: z.number(), maeTicks: z.number(), rMultiple: z.number().nullable(), createdAt: z.number(),
  initialStopTicks: z.number().int().nullable().default(null),
  initialTakeProfitTicks: z.number().int().nullable().default(null),
  protectionAdjustments: z.array(z.object({
    role: z.enum(['stopLoss', 'takeProfit']), ts: z.number(), priceTicks: z.number().int(),
  })).default([]),
  exitReason: z.enum(['manual', 'stopLoss', 'takeProfit']).default('manual'),
})
const drawingSchema = z.object({
  id: z.string(), bucket: z.string(), symbol: z.string(), anchorTs: z.number(),
  createdAtCursor: z.number(), createdTf: timeframeSchema,
  payload: z.string(), deleted: z.boolean(), updatedAt: z.number(),
})
// appearance is opaque here (z.unknown()), same treatment as drawingSchema's
// payload — the drawing-templates domain module does the strict parse.
const drawingTemplateSchema = z.object({
  id: z.string(), toolType: z.string(), name: z.string(),
  appearance: z.unknown(), createdAt: z.number(), updatedAt: z.number(),
})
const chartBarSchema = z.object({
  time: z.number(), openTicks: z.number(), highTicks: z.number(), lowTicks: z.number(),
  closeTicks: z.number(), volume: z.number(),
})
const econImportanceSchema = z.enum(['none', 'low', 'medium', 'high'])
const econMetaSchema = z.object({
  available: z.boolean(), count: z.number().int().nonnegative(), firstTs: z.number().int(),
  lastTs: z.number().int(), countries: z.array(z.string()),
})
const econEventViewFields = {
  id: z.string(), ts: z.number().int().positive(), country: z.string(), currency: z.string().optional(),
  title: z.string(), importance: econImportanceSchema, forecast: z.string().optional(), previous: z.string().optional(),
}
const econEventViewSchema = z.discriminatedUnion('released', [
  z.object({ ...econEventViewFields, released: z.literal(false), actual: z.never().optional() }),
  z.object({ ...econEventViewFields, released: z.literal(true), actual: z.string().optional() }),
])
const econWeekSchema = z.object({
  weekStart: z.number().int(), weekEnd: z.number().int(), timeZone: z.string(),
  cursorTs: z.number().int(), events: z.array(econEventViewSchema),
})
const TRANSIENT_GET_RETRY_DELAYS_MS = [150, 450, 900] as const

function abortError(): DOMException {
  return new DOMException('The operation was aborted', 'AbortError')
}

function waitForRetry(delayMs: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort)
      resolve()
    }, delayMs)
    const handleAbort = (): void => {
      globalThis.clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', handleAbort, { once: true })
  })
}

function isAbortFailure(error: unknown, signal?: AbortSignal | null): boolean {
  return signal?.aborted === true || (error instanceof DOMException && error.name === 'AbortError')
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

async function checkedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const retryDelays = method === 'GET' ? TRANSIENT_GET_RETRY_DELAYS_MS : []
  for (let attempt = 0; ; attempt += 1) {
    let response: Response
    try {
      response = await fetch(input, init)
    } catch (error) {
      if (isAbortFailure(error, init?.signal) || attempt >= retryDelays.length) throw error
      await waitForRetry(retryDelays[attempt], init?.signal)
      continue
    }
    if (response.ok) return response
    if (isTransientStatus(response.status) && attempt < retryDelays.length) {
      await waitForRetry(retryDelays[attempt], init?.signal)
      continue
    }
    const detail = await response.text().catch(() => '')
    throw Object.assign(new Error(`${response.status} ${response.statusText}${detail ? ` — ${detail}` : ''}`), { status: response.status })
  }
}

/** Shared validated API transport for domain clients that keep their own Zod schemas. */
export async function fetchApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return checkedFetch(input, init)
}

export async function fetchSymbols(): Promise<SymbolMeta[]> {
  const response = await checkedFetch('/api/v1/symbols')
  return z.array(symbolSchema).parse(await response.json()) as SymbolMeta[]
}

export async function fetchBarsAt(symbol: string, tf: Timeframe, at: number, before = 1500, after = 5000, signal?: AbortSignal): Promise<BarFrame> {
  const query = new URLSearchParams({ symbol, tf, at: String(at), before: String(before), after: String(after) })
  const response = await checkedFetch(`/api/v1/bars/at?${query}`, { signal })
  const frame = decodeBarFrame(await response.arrayBuffer())
  if (signal?.aborted) throw abortError()
  if (frame.count) rememberReplayPage(symbol, tf, frame, before === 0)
  return frame
}

export async function fetchChartBarsAt(
  symbol: string,
  tf: Timeframe,
  at: number,
  before: number,
  after: number,
  to: number,
  signal?: AbortSignal,
  marketSession: MarketSession = 'eth',
): Promise<ChartBarTicks[]> {
  const query = new URLSearchParams({
    symbol, tf, at: String(at), before: String(before), after: String(after), to: String(to), session: marketSession,
  })
  const response = await checkedFetch(`/api/v1/chart-bars/at?${query}`, { signal })
  return z.array(chartBarSchema).parse(await response.json()) as ChartBarTicks[]
}

export async function fetchCalendar(symbol: string, tf: Timeframe, from: number, to: number): Promise<CalendarEntry[]> {
  const query = new URLSearchParams({ symbol, tf, from: String(from), to: String(to) })
  const response = await checkedFetch(`/api/v1/calendar?${query}`)
  const schema = z.array(z.object({ date: z.string(), firstTs: z.number(), lastTs: z.number(), bars: z.number().int() }))
  return schema.parse(await response.json())
}

export async function fetchEconMeta(signal?: AbortSignal): Promise<EconMeta> {
  const response = await checkedFetch('/api/v1/econ/meta', { signal })
  return econMetaSchema.parse(await response.json()) as EconMeta
}

export async function fetchEconWeek(query: EconWeekQuery, signal?: AbortSignal): Promise<EconWeek> {
  const params = new URLSearchParams({
    at: String(query.at), cursorTs: String(query.cursorTs), tz: query.timeZone,
  })
  if (query.minImportance) params.set('minImportance', query.minImportance)
  for (const country of query.countries ?? []) params.append('country', country)
  const response = await checkedFetch(`/api/v1/econ/week?${params}`, { signal })
  return econWeekSchema.parse(await response.json()) as EconWeek
}

export async function fetchIndicators(signal?: AbortSignal): Promise<IndicatorDescriptor[]> {
  return localIndicatorCatalog(signal)
}
// Hai trang liền nhau đủ để nối qua biên prefetch. Giữ tham chiếu RBR1,
// không sao chép cột và không đưa cả trang vào worker.
const replayPages = new Map<string, { tf: Timeframe; pages: BarSource[] }>()
const chartTails = new Map<string, { at: number; bars: ChartBarTicks[]; expires: number }>()
const indicatorBarsInFlight = new PendingReads<ChartBarTicks[]>()

function rememberReplayPage(symbol: string, tf: Timeframe, frame: BarFrame, append: boolean): void {
  const previous = replayPages.get(symbol)
  const pages = [new BarSource(frame)]
  if (append && previous?.tf === tf) pages.push(previous.pages[0])
  replayPages.delete(symbol)
  if (replayPages.size >= 16) replayPages.delete(replayPages.keys().next().value!)
  replayPages.set(symbol, { tf, pages })
}

// Chỉ tái sử dụng nến ở độ phân giải gốc. Không cắt nến 1m đã hoàn tất
// thay cho phần 5s đã trôi qua, kể cả đúng tại biên phút.
function replayRows(symbol: SymbolMeta, tf: Timeframe, at: number, count: number): ChartBarTicks[] | undefined {
  const replay = replayPages.get(symbol.symbol)
  if (replay?.tf !== tf) return
  for (const source of replay.pages) {
    if (at < source.firstTs || at > source.lastTs) continue
    const last = source.findIndex(at)
    if (last + 1 < count && source.firstTs > (symbol.ranges[tf]?.from ?? 0)) continue
    const rows: ChartBarTicks[] = []
    const frame = source.frame
    for (let i = Math.max(0, last + 1 - count); i <= last; i++) {
      rows.push({ time: frame.ts[i], openTicks: frame.open[i], highTicks: frame.high[i], lowTicks: frame.low[i], closeTicks: frame.close[i], volume: frame.volume[i] })
    }
    return rows
  }
}

// Trang lịch sử đã đóng và trang raw có giới hạn cứng, không cache OHLC tổng hợp theo thời gian tương lai.
const completedPages = new Map<string, { expires: number; bars: ChartBarTicks[] }>()

function historyPage(key: string, completed: boolean, signal: AbortSignal | undefined, load: (shared: AbortSignal) => Promise<ChartBarTicks[]>) {
  const cached = completed && completedPages.get(key)
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.bars)
  return indicatorBarsInFlight.read(key, signal, async shared => {
    const bars = await load(shared)
    if (shared.aborted) throw abortError()
    if (completed) {
      if (completedPages.size >= 32) completedPages.delete(completedPages.keys().next().value!)
      completedPages.set(key, { expires: Date.now() + 30_000, bars })
    }
    return bars
  })
}

function fetchIndicatorBarsAt(meta: SymbolMeta, tf: Timeframe, at: number, count: number, session: MarketSession,
  signal: AbortSignal | undefined, completed: boolean, replay: boolean) {
  const { symbol } = meta
  const key = JSON.stringify([symbol, tf, at, count, session])
  return historyPage(key, completed, signal, async shared => {
    const rolling = !completed && replay
    if (rolling && tf === '5s' && session === 'eth' && count === 12) {
      const rows = replayRows(meta, tf, at, count)
      if (rows) return rows
      // Mã đối chiếu SSMT có thể chưa được mở trên chart. Chỉ một trang
      // raw mỗi giờ, không chạy lại chart-bars/at cho từng mẫu 5s.
      const hour = Math.floor(at / 3600) * 3600
      const page = await fetchRawPage(symbol, tf, hour, hour + 3599, true, shared)
      const end = afterCursor(page, at)
      return page.slice(Math.max(0, end - count), end)
    }
    const tailKey = JSON.stringify([symbol, tf, count, session])
    const cached = rolling && chartTails.get(tailKey)
    let bars: ChartBarTicks[] | undefined
    let expires = Date.now() + 30_000
    if (cached && cached.expires > Date.now() && at >= cached.at && at - cached.at <= 86400) {
      if (at === cached.at) return cached.bars
      bars = await advanceStudyBars(meta, tf, cached, at, count, session, shared)
      if (bars) expires = cached.expires
    }
    if (!bars) {
      const page = await fetchChartBarsAt(symbol, tf, at, count, 0, at, shared, session)
      bars = page.every(bar => bar.time <= at) ? page : page.filter(bar => bar.time <= at)
    }
    if (rolling && !shared.aborted) {
      if (chartTails.size >= 64 && !chartTails.has(tailKey)) chartTails.delete(chartTails.keys().next().value!)
      chartTails.set(tailKey, { at, bars, expires })
    }
    return bars
  })
}

// Nối đúng phần (cursor cũ, cursor mới] vào nến cuối của server. Tua lùi
// luôn đọc lại mốc gốc, vì high/low/volume đã gộp không thể đảo ngược.
async function advanceStudyBars(meta: SymbolMeta, tf: Timeframe, cached: { at: number; bars: ChartBarTicks[] },
  at: number, count: number, session: MarketSession, signal: AbortSignal): Promise<ChartBarTicks[] | undefined> {
  const seconds = tf.endsWith('s')
  const step = seconds ? 5 : 60
  const start = (Math.floor(cached.at / step) + 1) * step
  if (start > at) return cached.bars
  const n = Math.floor((at - start) / step) + 1
  let rows = replayRows(meta, seconds ? '5s' : '1m', at, n)
  if (!rows) {
    if (seconds || !meta.ranges['1m'] || Math.floor(start / 86400) !== Math.floor(at / 86400)) return
    const day = Math.floor(at / 86400) * 86400
    const page = await fetchRawPage(meta.symbol, '1m', day, day + 86399, true, signal)
    rows = page.slice(afterCursor(page, cached.at), afterCursor(page, at))
  }
  const previous = cached.bars.at(-1)
  const aggregator = new DisplayAggregator(tf, meta, 1, session, previous && {
    time: previous.time, open: previous.openTicks, high: previous.highTicks, low: previous.lowTicks,
    close: previous.closeTicks, volume: previous.volume,
  })
  let next: ChartBarTicks[] | undefined
  for (const row of rows) {
    if (row.time < start || row.time > at || !marketSessionIncludes(row.time, session, meta)) continue
    const { forming } = aggregator.push({ ts: row.time, ...row })
    next ??= cached.bars.slice()
    const index = next.at(-1)?.time === forming.time ? next.length - 1 : next.length
    next[index] = { time: forming.time, openTicks: forming.open, highTicks: forming.high,
      lowTicks: forming.low, closeTicks: forming.close, volume: forming.volume }
  }
  if (!next) return cached.bars
  return next.length > count ? next.slice(-count) : next
}

function fetchRawPage(symbol: string, tf: '5s' | '1m', from: number, end: number, cache: boolean, signal?: AbortSignal) {
  const key = JSON.stringify([symbol, 'raw', tf, from, end])
  return historyPage(key, cache, signal, async shared => {
    const query = new URLSearchParams({ symbol, tf, from: String(from), to: String(end), limit: '10080' })
    const response = await checkedFetch(`/api/v1/bars?${query}`, { signal: shared })
    if (response.headers.get('X-Bars-Truncated') === '1') throw new Error(tf === '1m' ? 'Incomplete minute history page' : 'Incomplete 5s history page')
    const frame = decodeBarFrame(await response.arrayBuffer())
    const bars: ChartBarTicks[] = []
    for (let i = 0; i < frame.count; ++i) {
      const time = frame.ts[i]
      if (time >= from && time <= end) bars.push({ time, openTicks: frame.open[i], highTicks: frame.high[i], lowTicks: frame.low[i], closeTicks: frame.close[i], volume: frame.volume[i] })
    }
    return bars
  })
}

async function fetchMinutePage(symbol: string, from: number, to: number, completed: boolean, signal: AbortSignal | undefined, replay: boolean) {
  const end = replay && !completed ? from + 86400 - 1 : to
  const rows = await fetchRawPage(symbol, '1m', from, end, completed || replay, signal)
  return end === to || !rows.length || rows[rows.length - 1].time <= to ? rows : rows.slice(0, afterCursor(rows, to))
}

function afterCursor(rows: ChartBarTicks[], to: number): number {
  let left = 0, right = rows.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (rows[mid].time <= to) left = mid + 1
    else right = mid
  }
  return left
}


let indicatorSymbols: Promise<SymbolMeta[]> | undefined
export async function runIndicator(
  symbol: string,
  tf: Timeframe,
  script: string,
  at: number,
  inputs: Record<string, IndicatorInputValue>,
  signal?: AbortSignal,
  session: MarketSession = 'eth',
  fineCursor?: boolean,
): Promise<IndicatorRunResult> {
  if (signal?.aborted) throw abortError()
  if (!Object.hasOwn(catalog, script)) throw new Error(`Unknown local indicator: ${script}`)
  indicatorSymbols ??= fetchSymbols().catch((error: unknown) => {
    indicatorSymbols = undefined
    throw error
  })
  const symbols = await indicatorSymbols
  if (signal?.aborted) throw abortError()
  const meta = symbols.find((item) => item.symbol === symbol)
  if (!meta) throw new Error(`Unknown symbol: ${symbol}`)
  const replay = replayPages.has(symbol)
  const history = await trueVisionHistory(meta, symbols, tf, script, at, inputs, session,
    (name, frame, end, count, market, completed) => {
      const feed = name === symbol ? meta : symbols.find(s => s.symbol === name)
      if (!feed) throw new Error('Unknown chart history symbol: ' + name)
      return fetchIndicatorBarsAt(feed, frame, end, count, market, signal, completed ?? false, replay)
    },
    (name, from, end, completed) => fetchMinutePage(name, from, end, completed, signal, replay), fineCursor ?? Boolean(meta.ranges['5s']))
  if (signal?.aborted) throw abortError()
  return runLocalIndicator({ script, context: { symbol, timeframe: tf, inputs, tickSize: meta.tickSize, ...history } }, signal)
}

export async function fetchWatchlist(): Promise<string[]> {
  const response = await checkedFetch('/api/v1/watchlist')
  return z.array(z.string()).parse(await response.json())
}

export async function putWatchlist(symbols: string[]): Promise<string[]> {
  const response = await checkedFetch('/api/v1/watchlist', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(symbols),
  })
  return z.array(z.string()).parse(await response.json())
}

export async function createSession(
  symbol: string, tf: Timeframe, startTs: number,
  opts?: { kind?: 'replay' | 'eval' | 'live'; initialBalanceCents?: number; name?: string },
): Promise<string> {
  const response = await checkedFetch('/api/v1/sessions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, tf, startTs, config: {}, kind: opts?.kind, initialBalanceCents: opts?.initialBalanceCents, name: opts?.name }),
  })
  return z.object({ id: z.string() }).parse(await response.json()).id
}

export async function fetchSessions(options?: { summary?: boolean }): Promise<ReplaySession[]> {
  const response = await checkedFetch(options?.summary ? '/api/v1/sessions?summary=true' : '/api/v1/sessions')
  return z.array(sessionSchema).parse(await response.json()) as ReplaySession[]
}

export async function fetchDeletedSessions(): Promise<ReplaySession[]> {
  const response = await checkedFetch('/api/v1/sessions-deleted')
  return z.array(sessionSchema).parse(await response.json()) as ReplaySession[]
}

export async function restoreSession(id: string): Promise<void> {
  await checkedFetch(`/api/v1/sessions/${encodeURIComponent(id)}/restore`, { method: 'POST' })
}

export async function permanentlyDeleteSession(id: string): Promise<void> {
  await checkedFetch(`/api/v1/sessions/${encodeURIComponent(id)}/permanent`, { method: 'DELETE' })
}

export async function patchSession(id: string, patch: Partial<Pick<ReplaySession, 'name' | 'cursorTs' | 'equityCents' | 'status' | 'config'>> & { rewindFromTs?: number; journalAppend?: { baseCount: number; afterId: string; trades: ClosedTrade[] } }): Promise<void> {
  await checkedFetch(`/api/v1/sessions/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  })
}

export async function deleteSession(id: string): Promise<void> {
  await checkedFetch(`/api/v1/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function deleteEmptySessions(): Promise<number> {
  const response = await checkedFetch('/api/v1/sessions?empty=true', { method: 'DELETE' })
  return z.object({ deleted: z.number().int().nonnegative() }).parse(await response.json()).deleted
}

export async function fetchTrades(sessionId: string): Promise<ClosedTrade[]> {
  const response = await checkedFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/trades`)
  return z.array(tradeSchema).parse(await response.json()) as ClosedTrade[]
}

/**
 * Replaces a session's stored journal with `trades` verbatim.
 *
 * Deliberately a whole-journal write rather than a per-trade append: a
 * replay rewind shortens the journal, which an append-only endpoint cannot
 * express — it left rows behind for trades the engine had discarded, so the
 * panel and the database drifted apart permanently. Being idempotent also
 * means the caller needs no "already sent" bookkeeping.
 */
export async function putTrades(sessionId: string, trades: ClosedTrade[]): Promise<void> {
  await checkedFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/trades`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(trades),
  })
}

const journalImageMetaSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  mime: z.string(),
  size: z.number(),
  caption: z.string(),
  createdAt: z.string(),
})

export interface JournalImageMeta {
  id: string
  sessionId: string
  mime: string
  size: number
  caption: string
  createdAt: string
}

export async function uploadJournalImage(sessionId: string, file: File, timeline?: string): Promise<string> {
  const form = new FormData()
  form.append('image', file, file.name)
  if (timeline) form.append('timeline', timeline)
  const response = await checkedFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/images`, {
    method: 'POST',
    signal: timeline ? AbortSignal.timeout(15000) : undefined,
    body: form,
  })
  return z.object({ id: z.string() }).parse(await response.json()).id
}

export async function listJournalImages(sessionId: string): Promise<JournalImageMeta[]> {
  const response = await checkedFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/images`)
  return z.array(journalImageMetaSchema).parse(await response.json()) as JournalImageMeta[]
}

export async function deleteJournalImage(id: string): Promise<void> {
  await checkedFetch(`/api/v1/images/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function fetchDrawings(bucket: string, symbol: string, timeframes: Timeframe[], cursorTs?: number): Promise<PersistedDrawing[]> {
  const query = new URLSearchParams({ bucket, symbol })
  for (const tf of timeframes) query.append('createdTf', tf)
  if (cursorTs !== undefined) query.set('cursorTs', String(cursorTs))
  const response = await checkedFetch(`/api/v1/drawings?${query}`)
  return z.array(drawingSchema).parse(await response.json()) as PersistedDrawing[]
}

export async function upsertDrawings(drawings: PersistedDrawing[]): Promise<void> {
  await checkedFetch('/api/v1/drawings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(drawings),
  })
}

export async function fetchDrawingTemplates(): Promise<PersistedDrawingTemplate[]> {
  const response = await checkedFetch('/api/v1/drawing-templates')
  return z.array(drawingTemplateSchema).parse(await response.json()) as PersistedDrawingTemplate[]
}

export async function putDrawingTemplate(template: PersistedDrawingTemplate): Promise<void> {
  await checkedFetch(`/api/v1/drawing-templates/${encodeURIComponent(template.id)}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(template),
  })
}

export async function deleteDrawingTemplateRemote(id: string): Promise<void> {
  await checkedFetch(`/api/v1/drawing-templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

function workspaceSnapshotUrl(ownerType: string, ownerId: string): string {
  return `/api/v1/workspace-snapshots/${encodeURIComponent(ownerType)}/${encodeURIComponent(ownerId)}`
}

/** Gzips body via CompressionStream when the runtime supports it; null means "send uncompressed" (older browsers, or a test environment without it). */
async function gzipEncode(body: string): Promise<ArrayBuffer | null> {
  if (typeof CompressionStream === 'undefined') return null
  const stream = new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))
  return await new Response(stream).arrayBuffer()
}

/**
 * A 404 here means "no snapshot saved yet for this owner" — an expected,
 * common outcome (first-ever activation), not a failure — so this
 * bypasses checkedFetch's throw-on-any-non-ok behavior and returns null
 * instead.
 */
export async function fetchWorkspaceSnapshot(ownerType: string, ownerId: string): Promise<WorkspaceSnapshotEnvelope | null> {
  const response = await fetch(workspaceSnapshotUrl(ownerType, ownerId))
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
  return await response.json() as WorkspaceSnapshotEnvelope
}

/**
 * A 409 here means the write was rejected as stale (an older trade-close
 * arriving after a newer explicit-exit) — a meaningful, expected outcome
 * the caller reconciles against, not a transport failure — so, like
 * fetchWorkspaceSnapshot's 404, this bypasses checkedFetch's throw-on-any-
 * non-ok behavior for that one status.
 */
export async function putWorkspaceSnapshot(ownerType: string, ownerId: string, snapshot: unknown): Promise<WorkspaceSnapshotAck> {
  const body = JSON.stringify(snapshot)
  const encoded = await gzipEncode(body)
  const response = await fetch(workspaceSnapshotUrl(ownerType, ownerId), {
    method: 'PUT',
    headers: encoded ? { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } : { 'Content-Type': 'application/json' },
    body: encoded ?? body,
  })
  if (response.status !== 200 && response.status !== 409) {
    const detail = await response.text().catch(() => '')
    throw new Error(`${response.status} ${response.statusText}${detail ? ` — ${detail}` : ''}`)
  }
  const ack = await response.json() as { revision: number; capturedAt: number }
  return { ...ack, conflict: response.status === 409 }
}

export async function deleteWorkspaceSnapshotRemote(ownerType: string, ownerId: string): Promise<void> {
  await checkedFetch(workspaceSnapshotUrl(ownerType, ownerId), { method: 'DELETE' })
}
