import type { ChartBarTicks } from '../../../api/types'
import captured from './days.json'

/** ETH OHLC from native days; volume is the sum of that day's native price profile. */
export function referenceDays(local: ChartBarTicks[], at: number): ChartBarTicks[] {
  const cut = at - 23 * 3600, recorded = captured.filter(day => day.time <= cut)
  const last = recorded.at(-1)?.time ?? -Infinity
  return [...recorded, ...local.filter(day => day.time > last && day.time <= cut)]
}

type WeeklyPrice = Omit<ChartBarTicks, 'volume'>
// From levels-profiles-inputs/session.json.gz at 1796224200, in NQ ticks. Its fifth (active)
// week has a noncausal high and is deliberately not stored. Native weeks have no volume field.
const settled: WeeklyPrice[] = [
  [1793919600,106561,109700,105466,108430], [1794178800,107514,114788,107005,111709],
  [1794783600,112250,113117,99906,101164], [1795388400,102246,108548,100110,107025],
].map(([time,openTicks,highTicks,lowTicks,closeTicks])=>({time,openTicks,highTicks,lowTicks,closeTicks}))

export function referenceWeeks(local: WeeklyPrice[], at: number): WeeklyPrice[] {
  const closed = settled.filter(w => w.time + 119 * 3600 <= at)
  const last = closed.at(-1)?.time ?? -Infinity
  return [...closed, ...local.filter(w => w.time > last && w.time <= at)]
}
