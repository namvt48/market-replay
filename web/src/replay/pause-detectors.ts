import type { Bar1m } from '../fill-engine/types'
import { addSessionCalendarDays, sessionDateValue, sessionOpenTimestamp, sessionTimeTimestamp } from './session-date'

export const conditions = {
  pdh: 'Touch PDH', pdl: 'Touch PDL', highSweep: 'Sweep PDH', lowSweep: 'Sweep PDL',
  sweep: 'Liquidity sweep · 20 bars', breakout: 'Breakout · 20 bars',
  vwap: 'Return to VWAP', above: 'Close above VWAP', below: 'Close below VWAP',
  volume: 'Volume above threshold', fvg: 'Fair value gap', bullGap: 'Bullish FVG', bearGap: 'Bearish FVG',
  before: 'Before NY open', regular: 'NY regular hours', up: 'Bullish candle', down: 'Bearish candle',
} as const
export type Condition = keyof typeof conditions
export const keys = Object.keys(conditions) as Condition[]
export interface RuleSet {
  timeframe: 'native' | '1m'
  mode: 'AND' | 'OR'
  terms: Condition[]
  volume: number
  minutes: number
  direction: 'long' | 'short'
  book?: { id: string; name: string; checks: Condition[] }
}
export const initialRule: RuleSet = { timeframe: '1m', mode: 'OR', terms: ['sweep'], volume: 1000, minutes: 5, direction: 'long' }
const usesDay = (k: Condition) => k === 'pdh' || k === 'pdl' || k === 'highSweep' || k === 'lowSweep'
const usesVwap = (k: Condition) => k === 'vwap' || k === 'above' || k === 'below'
const allTerms = (rule: RuleSet) => rule.book ? rule.terms.concat(rule.book.checks) : rule.terms
export function historySize(rule: RuleSet, step: number): number {
  const terms = allTerms(rule)
  if (terms.some(usesDay)) return 8 * 86400 / step
  if (terms.some(usesVwap)) return 86400 / step
  return (rule.timeframe === '1m' ? 60 / step : 1) * 22
}

const ny = 'America/New_York'
interface Session { open: number; regularDay: boolean; evening: number; end: number }
function session(ts: number): Session {
  const date = sessionDateValue(ts, ny)
  const next = ts >= sessionTimeTimestamp(date, 18, 0, ny)! ? addSessionCalendarDays(date, 1, false)! : date
  const open = sessionOpenTimestamp(next, ny)!
  const weekday = new Date(open * 1000).getUTCDay()
  return { open, regularDay: weekday !== 0 && weekday !== 6,
    evening: sessionTimeTimestamp(addSessionCalendarDays(next, -1, false)!, 18, 0, ny)!,
    end: sessionTimeTimestamp(next, 18, 0, ny)! }
}
interface Band { high: number; low: number; count: number; open: number }
interface Vwap { since: number; weighted: bigint; volume: bigint; side: number }
interface RangeSignals { breakout: number; sweep: number }
export interface DetectorState {
  ts: number
  clock?: Session
  reminderMinute?: number
  prior?: Band
  current?: Band
  vwap?: Vwap
  partial?: Bar1m
  window: Bar1m[]
}
export interface Hit { bar: Bar1m; side: 'long' | 'short'; reasons: (Condition | 'book')[] }
export type ScanSide = RuleSet['direction'] | 'signal'

// The cursor is the timestamp of the last processed native bar, not the
// timestamp of the start of a minute that might still be forming.
function completed(s: DetectorState, bar: Bar1m, step: number, seconds: number): Bar1m | undefined {
  if (bar.ts !== s.ts + step) { s.window.length = 0; s.partial = undefined }
  s.ts = bar.ts
  if (step === seconds) return bar
  if (bar.ts % seconds === 0) s.partial = { ...bar }
  else if (s.partial) {
    const p = s.partial
    p.ts = bar.ts
    p.highTicks = Math.max(p.highTicks, bar.highTicks)
    p.lowTicks = Math.min(p.lowTicks, bar.lowTicks)
    p.closeTicks = bar.closeTicks
    p.volume += bar.volume
  }
  if ((bar.ts + step) % seconds !== 0) return
  const result = s.partial
  s.partial = undefined
  return result
}

// Only the last observed weekday RTH is eligible. An incomplete day must
// invalidate the range, not silently substitute a more convenient older day.
function levels(s: DetectorState, bar: Bar1m, step: number) {
  if (!s.clock || bar.ts >= s.clock.end) {
    if (s.current) s.prior = s.current.count * step === 390 * 60 ? s.current : undefined
    s.current = undefined
    s.clock = session(bar.ts)
    if (s.prior && s.clock.open - s.prior.open > 7 * 86400 + 3600) s.prior = undefined
  }
  const { open, regularDay } = s.clock
  if (!regularDay || bar.ts < open || bar.ts >= open + 390 * 60) return
  const d = s.current ??= { high: bar.highTicks, low: bar.lowTicks, count: 0, open }
  d.high = Math.max(d.high, bar.highTicks)
  d.low = Math.min(d.low, bar.lowTicks)
  d.count++
}

function vwapSide(s: DetectorState, b: Bar1m, seconds: number, start: number): number | undefined {
  const clock = s.clock!
  const anchor = start < clock.open ? clock.evening : clock.open
  if (start === anchor) s.vwap = { since: anchor, weighted: 0n, volume: 0n, side: 0 }
  const v = s.vwap
  if (!v || v.since !== start || start >= clock.open + 390 * 60) { s.vwap = undefined; return }
  v.since += seconds
  v.volume += BigInt(b.volume) * 3n
  v.weighted += BigInt(b.highTicks + b.lowTicks + b.closeTicks) * BigInt(b.volume)
  if (!v.volume) return
  const prev = v.side
  const difference = BigInt(b.closeTicks) * v.volume - v.weighted
  v.side = difference > 0n ? 1 : difference < 0n ? -1 : 0
  if (prev > 0 && BigInt(b.lowTicks) * v.volume <= v.weighted) return 1
  if (prev < 0 && BigInt(b.highTicks) * v.volume >= v.weighted) return -1
  return 0
}

function rolling(window: Bar1m[], b: Bar1m) {
  if (window.length < 20) return
  let top = -Infinity, bottom = Infinity
  for (const bar of window) { top = Math.max(top, bar.highTicks); bottom = Math.min(bottom, bar.lowTicks) }
  const high = b.highTicks > top, low = b.lowTicks < bottom
  return {
    breakout: b.closeTicks > top ? 1 : b.closeTicks < bottom ? -1 : 0,
    sweep: b.closeTicks < top && b.closeTicks > bottom && high !== low ? (high ? -1 : 1) : 0,
  }
}

// Missing input is distinct from a known negative. This keeps uncovered
// intervals out of the auditable denominator, even for composite predicates.
function evaluate(key: Condition, b: Bar1m, s: DetectorState, rule: RuleSet,
  range: RangeSignals | undefined, touch: number | undefined): boolean | undefined {
  const { highTicks: h, lowTicks: l, closeTicks: c } = b
  const ref = s.window.at(-2)
  switch (key) {
    case 'pdh': return s.prior && l <= s.prior.high && h >= s.prior.high
    case 'pdl': return s.prior && l <= s.prior.low && h >= s.prior.low
    case 'highSweep': return s.prior && h > s.prior.high && c < s.prior.high
    case 'lowSweep': return s.prior && l < s.prior.low && c > s.prior.low
    case 'breakout': return range && !!range.breakout
    case 'sweep': return range && !!range.sweep
    case 'vwap': return touch === undefined ? undefined : !!touch
    case 'above': return touch === undefined ? undefined : s.vwap!.side > 0
    case 'below': return touch === undefined ? undefined : s.vwap!.side < 0
    case 'volume': return b.volume > rule.volume
    case 'fvg': return ref && (l > ref.highTicks || h < ref.lowTicks)
    case 'bullGap': return ref && l > ref.highTicks
    case 'bearGap': return ref && h < ref.lowTicks
    case 'before': return s.clock!.regularDay && Math.floor(b.ts / 60) === s.clock!.open / 60 - rule.minutes &&
      s.reminderMinute !== Math.floor(b.ts / 60)
    case 'regular': return s.clock!.regularDay && b.ts >= s.clock!.open && b.ts < s.clock!.open + 390 * 60
    case 'up': return c > b.openTicks
    case 'down': return c < b.openTicks
  }
}

export class Detector {
  readonly state: DetectorState
  readonly rule: RuleSet
  readonly seconds: number
  private readonly step: number
  private readonly side: ScanSide
  private readonly timed: boolean
  private readonly weight: boolean
  private readonly range: boolean
  evaluated = 0
  unknown = 0

  constructor(rule: RuleSet, step: number, state: DetectorState = { ts: 0, window: [] }, side: ScanSide = rule.direction) {
    this.state = state
    this.rule = rule
    this.step = step
    this.seconds = rule.timeframe === '1m' ? 60 : step
    this.side = side
    const terms = allTerms(rule)
    this.weight = terms.some(usesVwap)
    this.timed = this.weight || terms.some(k => usesDay(k) || k === 'before' || k === 'regular')
    this.range = terms.includes('breakout') || terms.includes('sweep')
  }

  // During a staged indicator batch the engine may stop before the target.
  // Only copy bounded rolling state, never the source or the session history.
  fork(): Detector {
    const s = this.state
    return new Detector(this.rule, this.step, { ...s, window: s.window.slice(), partial: s.partial && { ...s.partial },
      current: s.current && { ...s.current }, vwap: s.vwap && { ...s.vwap } }, this.side)
  }

  push(raw: Bar1m, seed = false): Hit | undefined {
    const { state: s, step, seconds } = this
    if (this.timed) levels(s, raw, step)
    const b = completed(s, raw, step, seconds)
    if (!b) return
    const touch = this.weight ? vwapSide(s, b, seconds, raw.ts + step - seconds) : undefined
    const hit = seed ? undefined : this.check(b, touch)
    if (this.timed) s.reminderMinute = Math.floor(b.ts / 60)
    if (s.window.length === 20) s.window.shift()
    s.window.push(b)
    return hit
  }

  private check(b: Bar1m, touch: number | undefined): Hit | undefined {
    const { rule, state: s } = this
    const range = this.range ? rolling(s.window, b) : undefined
    const test = (key: Condition) => evaluate(key, b, s, rule, range, touch)
    const terms = rule.terms.map(test)
    if (rule.book) {
      const checks = rule.book.checks.map(test)
      terms.push(checks.includes(false) ? false : checks.includes(undefined) ? undefined : true)
    }
    const and = rule.mode === 'AND'
    if (!terms.includes(!and) && terms.includes(undefined)) { this.unknown++; return }
    this.evaluated++
    if (and ? terms.includes(false) : !terms.includes(true)) return
    const reasons: Hit['reasons'] = []
    terms.forEach((match, i) => { if (match) reasons.push(rule.terms[i] ?? 'book') })
    let sign = rule.direction === 'long' ? 1 : -1
    if (this.side === 'signal') {
      if (rule.terms[0] === 'fvg') sign = b.lowTicks > s.window.at(-2)!.highTicks ? 1 : -1
      else if (rule.terms[0] === 'vwap') sign = touch!
      else sign = range?.sweep || range?.breakout || sign
    }
    return { bar: b, side: sign > 0 ? 'long' : 'short', reasons }
  }
}
