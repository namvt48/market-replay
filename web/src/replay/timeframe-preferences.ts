import { z } from 'zod'
import { preferenceStorage } from '../store/preference-sync'
import type { Timeframe } from '../api/types'
import { normalizeTimeframe, sortTimeframes, timeframeSchema } from './timeframe'

const STORAGE_KEY = 'market-replay:timeframe-preferences'
// Only time bars backed by local history, in the native picker's group order.
export const INTERVAL_GROUPS = [
  { title: 'Minutes', unit: 'm', values: ['1m', '2m', '3m', '5m', '9m', '10m', '15m', '21m', '30m'] },
  { title: 'Hours', unit: 'h', values: ['1h', '2h', '4h', '7h'] },
  { title: 'Days', unit: 'd', values: ['1d'] },
  { title: 'Seconds', unit: 's', values: ['5s', '15s', '30s'] },
] as const satisfies ReadonlyArray<{ title: string; unit: string; values: readonly Timeframe[] }>
const BUILT_INS = new Set<Timeframe>(INTERVAL_GROUPS.flatMap<Timeframe>((group) => group.values))
const DEFAULT_STARRED: Timeframe[] = ['1m', '5m', '15m', '1h']

const preferenceSchema = z.object({
  version: z.literal(1),
  starredTimeframes: z.array(timeframeSchema),
  customTimeframes: z.array(timeframeSchema),
  manualOrder: z.boolean().optional(),
  calendarPins: z.array(timeframeSchema).optional(),
})

export interface TimeframePreferences {
  version: 1
  starredTimeframes: Timeframe[]
  customTimeframes: Timeframe[]
  manualOrder?: boolean
  calendarPins?: Timeframe[]
}

export type PreferenceResult = { ok: true; value: Timeframe } | { ok: false; error: string }

export function parseChartInterval(input: string, hasSecondsData: boolean): PreferenceResult {
  const match = /^(\d*)\s*(s|S|m|min|h|H|d|D)$/.exec(input.trim())
  const value = match && normalizeTimeframe(`${match[1] || 1}${match[2] === 'min' ? 'm' : match[2]}`)
  if (!value) return { ok: false, error: 'Use 5–55s (multiples of 5), 1–1440m, 1–12h, or 1–365d.' }
  if (value.endsWith('s') && !hasSecondsData) return { ok: false, error: 'Seconds require 5-second history for this symbol.' }
  return { ok: true, value }
}

export const DEFAULT_TIMEFRAME_PREFERENCES: TimeframePreferences = {
  version: 1,
  starredTimeframes: DEFAULT_STARRED,
  customTimeframes: [],
}

function unique(values: Timeframe[]): Timeframe[] {
  return [...new Set(values)]
}

export function loadTimeframePreferences(storage: Pick<Storage, 'getItem'> = preferenceStorage): TimeframePreferences {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_TIMEFRAME_PREFERENCES, starredTimeframes: [...DEFAULT_STARRED] }
    const parsed = preferenceSchema.parse(JSON.parse(raw))
    return {
      version: 1,
      manualOrder: parsed.manualOrder,
      calendarPins: parsed.calendarPins,
      starredTimeframes: parsed.manualOrder ? unique(parsed.starredTimeframes) : sortTimeframes(unique(parsed.starredTimeframes)),
      customTimeframes: sortTimeframes(unique(parsed.customTimeframes).filter((timeframe) => !BUILT_INS.has(timeframe))),
    }
  } catch {
    return { ...DEFAULT_TIMEFRAME_PREFERENCES, starredTimeframes: [...DEFAULT_STARRED] }
  }
}

export class TimeframePreferenceStore {
  private snapshot: TimeframePreferences
  private listeners = new Set<() => void>()
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'>

  constructor(storage: Pick<Storage, 'getItem' | 'setItem'> = preferenceStorage) {
    this.storage = storage
    this.snapshot = loadTimeframePreferences(storage)
  }

  getSnapshot = (): TimeframePreferences => this.snapshot
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }

  reload(): void { this.snapshot = loadTimeframePreferences(this.storage); this.emit() }

  applyInterval(input: string, hasSecondsData: boolean): PreferenceResult {
    const result = parseChartInterval(input, hasSecondsData)
    if (result.ok && !BUILT_INS.has(result.value) && !this.snapshot.customTimeframes.includes(result.value)) {
      this.commit({ ...this.snapshot, customTimeframes: sortTimeframes([...this.snapshot.customTimeframes, result.value]) })
    }
    return result
  }

  movePin(source: Timeframe, target: Timeframe): void {
    const current = this.snapshot.starredTimeframes
    const from = current.indexOf(source)
    const to = current.indexOf(target)
    if (from < 0 || to < 0 || from === to) return
    const ordered = current.filter(item => item !== source)
    ordered.splice(to, 0, source)
    this.commit({ ...this.snapshot, starredTimeframes: ordered, manualOrder: true })
  }

  toggleStar(timeframe: Timeframe): void {
    const starred = visiblePins(this.snapshot, true).includes(timeframe)
      ? this.snapshot.starredTimeframes.filter((item) => item !== timeframe)
      : unique([...this.snapshot.starredTimeframes, timeframe])
    const calendarPins = starred.filter(item => /[wM]$/.test(item) &&
      (item === timeframe || this.snapshot.calendarPins?.includes(item)))
    this.commit({ ...this.snapshot, calendarPins,
      starredTimeframes: this.snapshot.manualOrder ? starred : sortTimeframes(starred) })
  }

  private commit(next: TimeframePreferences): void {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(next))
    this.snapshot = next
    this.emit()
  }

  private emit(): void { this.listeners.forEach((listener) => listener()) }
}

export function visiblePins(prefs: TimeframePreferences, seconds: boolean): Timeframe[] {
  return prefs.starredTimeframes.filter(value => {
    if (value.endsWith('s')) return seconds
    // Old lists stored unsupported calendar pins. Never re-enable those implicitly.
    return !/[wM]$/.test(value) || prefs.calendarPins?.includes(value)
  })
}

export function intervalLabel(value: string): string {
  return value.replace(/[dw]$/, unit => unit.toUpperCase())
}

export const timeframePreferenceStore = new TimeframePreferenceStore()
