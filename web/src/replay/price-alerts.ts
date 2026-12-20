import type { Bar1m } from '../fill-engine/types'

type Watch = (bars: readonly Bar1m[]) => void
const watchers = new Map<string, Set<Watch>>()

// Inspect only newly committed source bars, never viewport history. A single
// replay step may span many bars and end back on the original side of a level.
export function publishAlertBars(symbol: string, bars: readonly Bar1m[]) {
  watchers.get(symbol)?.forEach(check => check(bars))
}

export function watchPrice(symbol: string, ticks: number, lastClose: number | undefined, fire: () => void) {
  const group = watchers.get(symbol) ?? new Set<Watch>()
  const cancel = () => {
    group.delete(check)
    if (!group.size && watchers.get(symbol) === group) watchers.delete(symbol)
  }
  function check(bars: readonly Bar1m[]) {
    for (const bar of bars) {
      const hit = bar.lowTicks <= ticks && ticks <= bar.highTicks
      const gap = lastClose !== undefined && (lastClose < ticks ? bar.lowTicks > ticks : lastClose > ticks && bar.highTicks < ticks)
      if (hit || gap) {
        cancel()
        fire()
        return
      }
      lastClose = bar.closeTicks
    }
  }
  group.add(check)
  watchers.set(symbol, group)
  return cancel
}
