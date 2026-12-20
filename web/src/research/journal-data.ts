import type { ChartBarTicks } from '../api/types'
import { journalKey, journalType } from './journal-query'
import { useUiStore } from '../store/ui-store'
import type { Row } from './metrics'

export const typeOf = journalType
export const documentKey = journalKey
export const attempt = (row: Row): string => documentKey(row) + ':' + (row.rewoundAt ?? 0)
export const stamp = (time: number): string => new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ')
export const outcome = (row: Row): string => row.realizedCents > 0 ? 'Win' : row.realizedCents < 0 ? 'Loss' : 'Breakeven'
export const exit = { manual: 'Manual', stopLoss: 'Stop loss', takeProfit: 'Take profit' }
export const signedR = (v: number | null): string => v === null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + 'R'

export function inspect(row: Row): void {
  if (!row.rewoundAt) useUiStore.getState().openReview({ type: typeOf(row), id: row.sessionId, title: row.title }, row.id)
}

// Bar timestamps are opens. Rounding entry - 1 down still includes the live
// bucket for an intraminute fill. Bound the request AND the rendered sample.
export function entryWindow(entry: number, seconds: number): number {
  return Math.floor(entry / seconds) * seconds - seconds
}

export function completedBars(bars: ChartBarTicks[], entry: number, seconds: number): ChartBarTicks[] {
  const completed = bars.filter(bar => bar.time + seconds <= entry)
  if (completed.some((bar, i) => bar.time % seconds || (i > 0 && completed[i - 1].time >= bar.time))) {
    throw new Error('Invalid bar timestamps')
  }
  return completed
}
