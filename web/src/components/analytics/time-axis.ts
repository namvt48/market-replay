const HOUR = 3_600_000
const DAY = 24 * HOUR

export interface TimeTick { time: number; label: string }

/** Only emit distinct local labels. Short sessions need seconds; long ones need a year. */
export function timeTicks(min: number, max: number, count = 7, timeZone = 'UTC', plotWidth = Infinity): TimeTick[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return []
  const span = max - min
  const steps = Math.max(1, count - 1)
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, day: '2-digit', month: 'short', year: span > 300 * DAY ? '2-digit' : undefined,
    hourCycle: 'h23', hour: span / steps < DAY ? '2-digit' : undefined,
    minute: span / steps < DAY ? '2-digit' : undefined, second: span / steps < 60_000 ? '2-digit' : undefined,
  })
  const seen = new Set<string>()
  const ticks: TimeTick[] = []
  for (let i = 0; i <= (span > 0 ? steps : 0); i++) {
    const time = min + span * i / steps
    const label = formatter.format(time).replace(',', '')
    if (!seen.has(label)) ticks.push({ time, label })
    seen.add(label)
  }
  // A short session can put two full timestamps on an axis narrower than
  // their combined labels. The inspector still reports the complete date.
  if (ticks.length === 2 && (ticks[0].label.length + ticks[1].label.length) * 7.3 + 8 > plotWidth) {
    const clocks = ticks.map(tick => tick.label.split(' ').at(-1) ?? '')
    if (clocks[0] !== clocks[1] && clocks.every(clock => clock.includes(':'))) {
      return ticks.map((tick, i) => ({ ...tick, label: clocks[i] }))
    }
  }
  return ticks
}

export function formatFullTime(time: number, timeZone = 'UTC'): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(time)
}

/** Pick a tick count that leaves roughly `spacing` px between labels. */
export function tickCountForWidth(plotWidth: number, spacing = 164): number {
  return Math.max(2, Math.min(10, Math.floor(plotWidth / spacing) + 1))
}

/** Index of the last point whose time <= target (step semantics); 0 if before the first. */
export function indexAtOrBefore(times: readonly number[], target: number): number {
  let low = 0
  let high = times.length - 1
  let result = 0
  while (low <= high) {
    const mid = (low + high) >> 1
    if ((times[mid] ?? 0) <= target) { result = mid; low = mid + 1 } else high = mid - 1
  }
  return result
}

/** Fill nulls/NaN with neighbouring times and enforce monotonic order. */
export function normalizeTimes(raw: ReadonlyArray<number | null>): number[] {
  const firstKnown = raw.find((value): value is number => value !== null && Number.isFinite(value))
  let last = firstKnown ?? 0
  return raw.map((value) => {
    if (value !== null && Number.isFinite(value)) last = Math.max(last, value)
    return last
  })
}
