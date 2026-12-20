import { z } from 'zod'
import type { SymbolMeta } from '../api/types'
import type { DisplayBar } from './chart-adapter'
import { preferenceStorage } from '../store/preference-sync'

const key = 'market-replay:drawing-magnet:v1'
const schema = z.object({
  enabled: z.boolean(), ohlc: z.boolean(), swings: z.boolean(), extremes: z.boolean(), levels: z.boolean(),
  radius: z.number().int().min(1).max(24),
})
export type MagnetSettings = z.infer<typeof schema>
const defaults: MagnetSettings = { enabled: false, ohlc: true, swings: true, extremes: true, levels: true, radius: 8 }
function readPreferences(): MagnetSettings {
  const raw = preferenceStorage.getItem(key)
  if (!raw) return defaults
  try { return schema.safeParse(JSON.parse(raw)).data ?? defaults } catch { return defaults }
}
let settings = readPreferences()
const listeners = new Set<() => void>()
export const magnetSettings = {
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  getSnapshot: () => settings,
  update(patch: Partial<MagnetSettings>) {
    const next = schema.parse({ ...settings, ...patch })
    preferenceStorage.setItem(key, JSON.stringify(next))
    settings = next
    listeners.forEach(listener => listener())
  },
}

const clocks = new Map<string, Intl.DateTimeFormat>()
function sessionKey(time: number, symbol?: SymbolMeta): number {
  const zone = symbol?.sessionTz ?? 'America/New_York'
  let clock = clocks.get(zone)
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', timeZone: zone })
    clocks.set(zone, clock)
  }
  const parts = Object.fromEntries(clock.formatToParts(time * 1000).map(p => [p.type, Number(p.value)]))
  const rollover = (symbol?.kind ?? 'future') === 'future' && parts.hour >= 18 ? 1 : 0
  return Date.UTC(parts.year, parts.month - 1, parts.day + rollover)
}

function lowerBound(history: readonly DisplayBar[], time: number): number {
  let low = 0, high = history.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (history[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

// Find the exchange session boundary by civil trading date, including DST.
function sessionFirst(history: readonly DisplayBar[], end: number, symbol?: SymbolMeta): number {
  const key = sessionKey(history[end].time, symbol)
  let low = 0, high = end
  while (low < high) {
    const mid = (low + high) >>> 1
    if (sessionKey(history[mid].time, symbol) < key) low = mid + 1
    else high = mid
  }
  return low
}

interface Levels { extremes: number[]; swings: number[]; keyPrices: number[] }
function collectLevels(history: readonly DisplayBar[], end: number, symbol?: SymbolMeta): Levels {
  const first = sessionFirst(history, end, symbol)
  const swings: number[] = []
  // Two fully elapsed candles on either side; never confirm a pivot using the forming candle.
  for (let i = end - 3; i >= Math.max(2, end - 120); i--) {
    const bar = history[i]
    if (bar.high > Math.max(history[i-2].high, history[i-1].high, history[i+1].high, history[i+2].high)) swings.push(bar.high)
    if (bar.low < Math.min(history[i-2].low, history[i-1].low, history[i+1].low, history[i+2].low)) swings.push(bar.low)
  }
  const keyPrices = [history[first].open]
  if (first > 0) {
    const start = sessionFirst(history, first - 1, symbol)
    keyPrices.push(history[first - 1].close, ...sessionExtremes(history, start, first - 1))
  }
  return { extremes: sessionExtremes(history, first, end), swings, keyPrices }
}

function sessionExtremes(history: readonly DisplayBar[], start: number, end: number): number[] {
  let high = history[end].high, low = history[end].low
  for (let i = start; i < end; i++) {
    high = Math.max(high, history[i].high)
    low = Math.min(low, history[i].low)
  }
  return [high, low]
}

const cache = new WeakMap<readonly DisplayBar[], { bar: DisplayBar; first: DisplayBar; symbol?: SymbolMeta; levels: Levels }>()
function levelsAt(history: readonly DisplayBar[], bar: DisplayBar, symbol?: SymbolMeta): Levels | undefined {
  const cached = cache.get(history)
  if (cached?.bar === bar && cached.first === history[0] && cached.symbol === symbol) return cached.levels
  const end = lowerBound(history, bar.time)
  if (history[end]?.time !== bar.time) return undefined
  const levels = collectLevels(history, end, symbol)
  cache.set(history, { bar, first: history[0], symbol, levels })
  return levels
}

export function magnetPrice(bar: DisplayBar | undefined, price: number, priceToCoordinate: (price: number) => number | null,
  history: readonly DisplayBar[], symbol?: SymbolMeta): number {
  if (!settings.enabled || !bar || !Number.isFinite(price)) return price
  const y = priceToCoordinate(price)
  if (y === null) return price
  let best = price, distance = Infinity
  const consider = (candidate: number) => {
    const pixel = priceToCoordinate(candidate)
    if (pixel === null) return
    const delta = Math.abs(pixel - y)
    if (delta <= settings.radius && delta < distance) { best = candidate; distance = delta }
  }
  if (settings.ohlc) { consider(bar.open); consider(bar.high); consider(bar.low); consider(bar.close) }
  if (!settings.swings && !settings.extremes && !settings.levels) return best
  const levels = levelsAt(history, bar, symbol)
  if (levels && settings.swings) levels.swings.forEach(consider)
  if (levels && settings.extremes) levels.extremes.forEach(consider)
  if (settings.levels) {
    levels?.keyPrices.forEach(consider)
    if (symbol && symbol.tickSize > 0) {
      const step = 100 * symbol.tickSize
      consider(Number((Math.round(price / step) * step).toFixed(Math.min(100, symbol.priceDecimals))))
    }
  }
  return best
}
