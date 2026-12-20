import type { EngineTrade, FillEngineState } from '../fill-engine/types'
import { calculateTradeStats, type TradeStats } from '../fill-engine/stats'

const stats = new WeakMap<EngineTrade[], TradeStats>()
export function journalStats(trades: EngineTrade[]): TradeStats {
  const hit = stats.get(trades)
  if (hit) return hit
  const result = calculateTradeStats(trades)
  stats.set(trades, result)
  return result
}

// The pure fill engine deliberately replays sequence numbers. Identity is
// assigned at the simulation boundary so another attempt cannot inherit notes.
export function identifyExecutions(before: FillEngineState, after: FillEngineState): FillEngineState {
  if (before.trades === after.trades || before.trades.length >= after.trades.length) return after
  const trades = after.trades.map((trade, i) => i < before.trades.length ? trade : { ...trade, id: crypto.randomUUID() })
  return { ...after, trades }
}

export class SessionJournal {
  private parts: EngineTrade[][] = []
  private merged: EngineTrade[] = []

  collect(fills: ReadonlyMap<string, FillEngineState>): EngineTrade[] {
    let i = 0
    for (const { trades } of fills.values()) {
      if (this.parts[i++] !== trades) return this.rebuild(fills)
    }
    return i === this.parts.length ? this.merged : this.rebuild(fills)
  }

  private rebuild(fills: ReadonlyMap<string, FillEngineState>): EngineTrade[] {
    this.parts = Array.from(fills.values(), (fill) => fill.trades)
    this.merged = this.parts.length === 1 ? this.parts[0] : this.parts.flat().sort((a, b) => a.exitTs - b.exitTs)
    return this.merged
  }
}
