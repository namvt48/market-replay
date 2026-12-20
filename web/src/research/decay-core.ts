import { measure, type Row, type WindowStats } from './metrics'
import { changePoint } from './risk-inference'
import type { Policy } from './registry-history'
import type { Phase } from './records'

export type Label = Phase | 'Live' | 'Journal'
export interface Cohort { label: Label; rows: Row[]; notes: string[]; prospective?: Row[]; independent?: boolean }
export interface DecayInput { cohorts: Cohort[]; policy?: Policy }
export const widths = [20, 50, 100] as const

export function checkRows(rows: Row[]): void {
  let bound = 0, previous = 0
  const keys = new Set<string>()
  for (const t of rows) {
    const key = JSON.stringify([t.sessionId, t.id])
    bound += Math.abs(t.realizedCents) + t.feesCents + (t.stopSlippageCents ?? 0)
    if (!Number.isSafeInteger(t.realizedCents) || !Number.isSafeInteger(t.feesCents) || t.feesCents < 0 ||
      !Number.isSafeInteger(t.stopSlippageCents ?? 0) || (t.stopSlippageCents ?? 0) < 0 || !Number.isSafeInteger(bound) ||
      !Number.isSafeInteger(t.qty) || t.qty <= 0 || (t.rMultiple !== null && !Number.isFinite(t.rMultiple)) ||
      t.rewoundAt || !Number.isSafeInteger(t.exitTs) || !Number.isSafeInteger(t.entryTs) || t.entryTs <= 0 ||
      t.entryTs > t.exitTs || t.exitTs < previous || t.exitTs > 8640000000000 || keys.has(key)) {
      throw new Error('Invalid trade, duplicate exit or unsafe cost total. Refresh the ledger.')
    }
    previous = t.exitTs
    keys.add(key)
  }
}

interface Counter { wins: number; gains: number; losses: number; fees: number; stop: number; unknown: number; risk: number; sum: number }
function counter(): Counter { return { wins: 0, gains: 0, losses: 0, fees: 0, stop: 0, unknown: 0, risk: 0, sum: 0 } }
function include(c: Counter, t: Row, sign: number) {
  if (t.realizedCents > 0) { c.wins += sign; c.gains += sign * t.realizedCents }
  else c.losses -= sign * t.realizedCents
  c.fees += sign * t.feesCents
  if (t.exitReason === 'stopLoss') {
    if (t.stopSlippageCents == null) c.unknown += sign
    else c.stop += sign * t.stopSlippageCents
  }
  if (t.rMultiple !== null) { c.risk += sign; c.sum += sign * t.rMultiple }
}

// Disjoint adjacent windows. Group ties before evaluating the two empirical CDFs.
function distance(rows: Row[], end: number, n: number): number | null {
  if (end < 2 * n) return null
  const changes = new Map<number, number>()
  for (let i = end - 2 * n; i < end; i++) {
    const x = rows[i].realizedCents
    changes.set(x, (changes.get(x) ?? 0) + (i < end - n ? 1 : -1))
  }
  let diff = 0, max = 0
  for (const x of [...changes.keys()].sort((a, b) => a - b)) {
    diff += changes.get(x)!
    max = Math.max(max, Math.abs(diff))
  }
  return max / n
}

export interface Rolling extends Counter { width: number; from: number; to: number; shift: number | null }
export function windowAt(rows: Row[], end: number, width: number): Rolling | null {
  if (end < width || end > rows.length || !Number.isInteger(end) || !Number.isInteger(width) || width <= 0) return null
  const c = counter()
  for (let i = end - width; i < end; i++) include(c, rows[i], 1)
  return { width, ...c, shift: distance(rows, end, width), from: rows[end - width].exitTs, to: rows[end - 1].exitTs }
}

function alarms(c: Counter, p: Policy, shift: number | null, cusum: number) {
  const flags: string[] = []
  if (c.gains - c.losses < p.minMean * p.width) flags.push('Expectancy')
  if (c.wins * 100 < p.minWin * p.width) flags.push('Win rate')
  if (c.losses && c.gains < p.minPF * c.losses) flags.push('Profit factor')
  if (c.fees + c.stop > p.maxCost * p.width) flags.push('Execution cost')
  if (shift !== null && shift >= p.shift) flags.push('Distribution shift')
  if (cusum >= p.limit) flags.push('CUSUM')
  return flags
}

// One-sided Page CUSUM starts at zero and never reads the eventual sample mean.
function monitor(rows: Row[], p: Policy): Monitor {
  const c = counter(), width = p.width
  let cusum = 0, peak = 0, windowCount = 0, flagged = 0, first = 0, last = 0
  let current: string[] = [], firstFlags: string[] = [], shift: number | null = null
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    cusum = Math.max(0, cusum + p.minMean - p.allowance - row.realizedCents)
    if (!Number.isSafeInteger(cusum)) throw new Error('CUSUM exceeds safe cents precision.')
    peak = Math.max(peak, cusum)
    if (i >= width) include(c, rows[i - width], -1)
    include(c, row, 1)
    if (i + 1 >= width) {
      shift = distance(rows, i + 1, width)
      current = alarms(c, p, shift, cusum)
      windowCount++
    } else current = cusum >= p.limit ? ['CUSUM'] : []
    if (current.length) {
      if (!flagged) { first = row.exitTs; firstFlags = current }
      flagged++
      last = row.exitTs
    }
  }
  return { count: rows.length, windowCount, flagged, first, firstFlags, last, current, cusum, peak,
    partial: !windowCount || shift === null || !!c.unknown || (!c.gains && !c.losses),
    latest: windowAt(rows, rows.length, width) }
}
interface Monitor {
  count: number; windowCount: number; flagged: number; first: number; firstFlags: string[]; last: number
  current: string[]; cusum: number; peak: number; partial: boolean; latest: Rolling | null
}
export interface PhaseReport {
  label: Label
  stats: WindowStats
  notes: string[]
  alarm?: Monitor
  point: { day: number; score: number; p: number; candidates: number } | null
}

export function decay({ cohorts, policy }: DecayInput): PhaseReport[] {
  return cohorts.map(({ label, rows, notes, prospective }) => {
    checkRows(rows)
    const stats = measure(rows)
    const point = stats.rDays >= 10 && stats.eligible === stats.count ? changePoint(rows) : null
    const alarm = policy && prospective?.length ? monitor(prospective, policy) : undefined
    return { label, stats, notes, alarm, point }
  })
}
