import { z } from 'zod'

const ticks = z.number().finite().min(0).max(1000)
const minute = z.number().int().min(0).max(1439)
export const executionModelSchema = z.strictObject({
  latency: z.enum(['instant', 'fixed', 'seeded']),
  delayBars: z.number().int().min(1).max(120),
  seed: z.number().int().min(0).max(0x7fffffff),
  volatilityPct: z.number().finite().min(0).max(100),
  spreadStartUtc: minute,
  spreadEndUtc: minute,
  spreadTicks: ticks,
  newsTimes: z.array(z.number().int().min(1).max(0xffffffff)).max(512),
  newsWindowMinutes: z.number().int().min(1).max(120),
  newsTicks: ticks,
}).refine(m => !m.spreadTicks || m.spreadStartUtc !== m.spreadEndUtc)
  .refine(m => !m.newsTicks || m.newsTimes.length > 0)
  .refine(m => m.newsTimes.every((ts, i) => !i || ts > m.newsTimes[i - 1]))

export type ExecutionModel = z.infer<typeof executionModelSchema>

export const instantModel: ExecutionModel = {
  latency: 'instant', delayBars: 1, seed: 42, volatilityPct: 0,
  spreadStartUtc: 1320, spreadEndUtc: 0, spreadTicks: 0,
  newsTimes: [], newsWindowMinutes: 5, newsTicks: 0,
}

export function hasStress(model: ExecutionModel | undefined): boolean {
  return !!model && (model.volatilityPct > 0 || model.spreadTicks > 0 || model.newsTicks > 0)
}

// Hash the deterministic order sequence, not a mutable PRNG or the journal's UUID.
// Replaying the same input prefix on a branch therefore samples the same delay.
export function orderDelay(model: ExecutionModel | undefined, sequence: number): number {
  if (!model || model.latency === 'instant') return 0
  if (model.latency === 'fixed') return model.delayBars
  let value = (model.seed + Math.imul(sequence, 0x9e3779b9)) | 0
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b)
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35)
  const unsigned = (value ^ (value >>> 16)) >>> 0
  return Math.floor(unsigned * (model.delayBars + 1) / 0x100000000)
}

// Windows are half-open in UTC. Simultaneous releases count once. Only
// scheduled timestamps enter the model, never outcomes or surprise events.
function nearRelease(model: ExecutionModel, ts: number): boolean {
  const radius = model.newsWindowMinutes * 60
  const times = model.newsTimes
  let lo = 0, hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (times[mid] <= ts - radius) lo = mid + 1
    else hi = mid
  }
  return lo < times.length && times[lo] <= ts + radius
}

export function stressTicks(model: ExecutionModel, ts: number, previousRangeTicks = 0): number {
  const { spreadStartUtc: start, spreadEndUtc: end } = model
  const minuteUtc = Math.floor(ts / 60) % 1440
  const wide = start < end ? minuteUtc >= start && minuteUtc < end : minuteUtc >= start || minuteUtc < end
  return previousRangeTicks * model.volatilityPct / 100 + (wide ? model.spreadTicks : 0)
    + (model.newsTicks && nearRelease(model, ts) ? model.newsTicks : 0)
}
