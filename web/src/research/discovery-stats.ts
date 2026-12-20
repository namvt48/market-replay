import type { Row } from './metrics'

export interface Sample {
  blocks: Map<number, Block>
  count: number
  eligible: number
  wins: number
  drawdown: number
  mean: number | null
  stressed: number | null
  ambiguous: number
}
interface Block { n: number; sum: number }
export interface Contrast {
  lift: number | null
  stressLift: number | null
  early: number | null
  late: number | null
  otherDays: number
  interval: [number, number] | null
  adjustedP: number | null
  status: string
}
export interface Design { minDays: number; extraCents: number; familySize: number; splitDay: number }

// Same eligible R and round-trip cost convention as measure. Never compare
// stressed means with a different denominator from the observed means.
export function summarize(rows: Row[], extraCents: number): Sample {
  const blocks = new Map<number, Block>()
  let eligible = 0, sum = 0, stressed = 0, risks = 0, ambiguous = 0
  let wins = 0, net = 0, peak = 0, drawdown = 0
  for (const row of rows) {
    net += row.realizedCents
    peak = Math.max(peak, net)
    drawdown = Math.max(drawdown, peak - net)
    if (row.realizedCents > 0) wins++
    if (row.ambiguous) ambiguous++
    const r = row.rMultiple
    if (r === null) continue
    const day = Math.floor(row.exitTs / 86400)
    const block = blocks.get(day)
    if (block) { block.n++; block.sum += r }
    else blocks.set(day, { n: 1, sum: r })
    eligible++
    sum += r
    const risk = row.initialRiskCents ?? (r ? row.realizedCents / r : 0)
    if (risk > 0) {
      stressed += (row.realizedCents - 2 * row.qty * extraCents) / risk
      risks++
    }
  }
  return { count: rows.length, eligible, wins, drawdown, ambiguous, blocks,
    mean: eligible ? sum / eligible : null, stressed: risks && risks === eligible ? stressed / risks : null }
}

// Two-sided Student tail for positive integer df. With t = sqrt(df) tan θ,
// integrate cos^(df-1) θ by parts, starting at df 1 or 2. Keep the tail
// directly, and do not treat cancellation at machine precision as p = 0.
function tail(t: number, df: number): number {
  const angle = Math.atan(t / Math.sqrt(df))
  const x = Math.sin(angle), square = Math.cos(angle) ** 2
  let p = df % 2 ? 1 - 2 * angle / Math.PI : 1 - x
  let term = df % 2 ? 2 * x * Math.cos(angle) / Math.PI : x * square / 2
  for (let d = df % 2 ? 1 : 2; d < df; d += 2) {
    p -= term
    term *= square * (d + 1) / (d + 2)
  }
  return Math.max(1e-12, p)
}

export function criticalValue(df: number, family: number): number {
  const alpha = 0.05 / family
  if (df < 1 || !Number.isInteger(df) || !Number.isSafeInteger(family) || family < 1 || alpha <= 1e-12) {
    throw new RangeError('Unsupported degrees of freedom or family size for the Student approximation.')
  }
  let low = 0, high = 2
  while (tail(high, df) > alpha) high *= 2
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2
    if (tail(mid, df) > alpha) low = mid
    else high = mid
  }
  return high
}

interface Period { sum: number; n: number; matchSum: number; matched: number; days: number; otherDays: number }
function period(): Period {
  return { sum: 0, n: 0, matchSum: 0, matched: 0, days: 0, otherDays: 0 }
}
function periodLift(p: Period): number | null {
  return p.matched && p.n > p.matched ? p.matchSum / p.matched - p.sum / p.n : null
}

// Each matched sample is nested in its reference. Remove the SAME date
// from both ratios, including dates with no matches, preserving covariance.
function jointDays(match: Sample, base: Sample, splitDay: number) {
  const early = period(), late = period()
  let n = 0, average = 0, m2 = 0
  for (const [day, block] of base.blocks) {
    const hit = match.blocks.get(day)
    const count = hit?.n ?? 0, sum = hit?.sum ?? 0
    const p = day < splitDay ? early : late
    p.n += block.n
    p.sum += block.sum
    p.matchSum += sum
    p.matched += count
    if (hit) p.days++
    if (block.n > count) p.otherDays++
    if (match.eligible === count || base.eligible === block.n) continue
    const without = (match.mean! * match.eligible - sum) / (match.eligible - count)
      - (base.mean! * base.eligible - block.sum) / (base.eligible - block.n)
    const delta = without - average
    average += delta / ++n
    m2 += delta * (without - average)
  }
  const se = n === base.blocks.size && n > 1 ? Math.sqrt((n - 1) / n * m2) : 0
  return { early, late, se }
}

export function compare(match: Sample, base: Sample, design: Design, cutoffs: Map<number, number>): Contrast {
  const { minDays, familySize, splitDay } = design
  const { early, late, se } = jointDays(match, base, splitDay)
  const result: Contrast = {
    lift: match.mean === null || base.mean === null ? null : match.mean - base.mean,
    stressLift: match.stressed === null || base.stressed === null ? null : match.stressed - base.stressed,
    early: periodLift(early), late: periodLift(late), otherDays: early.otherDays + late.otherDays,
    interval: null, adjustedP: null, status: 'Insufficient days',
  }
  const support = Math.min(match.blocks.size, result.otherDays)
  if (result.lift === null || support < Math.max(2, minDays)) return result
  if (!(se > 1e-12)) return { ...result, status: 'No measurable variation' }
  // Conservative reference df: the smaller support, not the trade count.
  const df = support - 1
  let critical = cutoffs.get(df)
  if (critical === undefined) {
    critical = criticalValue(df, familySize)
    cutoffs.set(df, critical)
  }
  const margin = critical * se
  result.interval = [result.lift - margin, result.lift + margin]
  result.adjustedP = Math.min(1, tail(Math.abs(result.lift) / se, df) * familySize)
  if (base.eligible !== base.count || base.ambiguous) result.status = 'Incomplete R or ambiguous fills'
  else if (Math.min(early.days, late.days, early.otherDays, late.otherDays) < Math.ceil(minDays / 3)) result.status = 'Sparse half'
  else if (result.lift <= 0 || match.mean! <= 0) result.status = 'Nonpositive mean or lift'
  else if (result.early! <= 0 || result.late! <= 0) result.status = 'Unstable'
  else if (result.stressLift === null) result.status = 'Missing stress risk'
  else if (result.stressLift <= 0 || match.stressed! <= 0) result.status = 'Cost sensitive'
  else result.status = result.interval[0] > 0 ? 'Discovery candidate' : 'Inconclusive'
  return result
}
