import { fetchChartBarsAt, fetchSymbols } from '../api/client'
import type { ChartBarTicks } from '../api/types'
import type { ReviewTrade } from './types'

export type Stage = 'Before' | 'Entry' | 'Midpoint' | 'Exit'

// Never seek, change panes or fetch a partially elapsed minute when a 5s
// source was used. A before-entry view excludes the entire execution bar.
export async function inspectionWindow(trade: ReviewTrade, stage: Stage, signal: AbortSignal): Promise<ChartBarTicks[]> {
  const meta = (await fetchSymbols()).find((item) => item.symbol === trade.symbol)
  if (!meta) throw new Error('No local data')
  const seconds = meta.ranges['5s'] ? 5 : 60
  const entry = trade.entryTs ?? trade.exitTs
  const at = { Before: entry - 1, Entry: entry, Midpoint: Math.floor((entry + trade.exitTs) / 2), Exit: trade.exitTs }[stage]
  const until = Math.floor(at / seconds) * seconds
  const bars = await fetchChartBarsAt(trade.symbol, seconds === 5 ? '5s' : '1m', until, 84, 0, until, signal)
  return bars.filter((bar) => bar.time <= until)
}
