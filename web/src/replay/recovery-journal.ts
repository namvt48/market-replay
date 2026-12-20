import type { ClosedTrade } from '../api/types'
import type { EngineTrade, FillEngineState } from '../fill-engine/types'
import { toEngineTrade } from './session-state'
import type { SessionWorkspaceSnapshot } from './session-workspace-snapshot'

type Prefix = { count: number; lastId: string }

// Keep small and offline journals self-contained. Large replays keep only
// unacknowledged exits; the SQLite journal remains the durable prefix.
export function recoveryFills(states: ReadonlyMap<string, FillEngineState>, saved: EngineTrade[] | null) {
  const fills: Record<string, FillEngineState> = {}
  const journalPrefix: Record<string, Prefix> = {}
  for (const [code, state] of states) {
    const tape = state.trades
    if (tape.length <= 128 || !saved?.length) {
      fills[code] = structuredClone(state)
      continue
    }
    const known = states.size === 1 ? saved : saved.filter(t => t.symbol === code)
    let count = Math.min(tape.length, known.length)
    if (known !== tape) {
      let i = 0
      while (i < count && tape[i] === known[i]) i++
      count = i
    }
    if (count) journalPrefix[code] = { count, lastId: tape[count - 1].id }
    fills[code] = structuredClone({ ...state, trades: tape.slice(count) })
  }
  return Object.keys(journalPrefix).length ? { fills, journalPrefix } : { fills }
}

export function recoverJournal(point: SessionWorkspaceSnapshot, rows: ClosedTrade[]): SessionWorkspaceSnapshot {
  if (!point.journalPrefix) return point
  const fills = { ...point.fills }
  for (const [code, prefix] of Object.entries(point.journalPrefix)) {
    const saved = rows.filter(row => row.symbol === code)
    if (!fills[code] || saved[prefix.count - 1]?.id !== prefix.lastId) {
      // A later rewind or replacement invalidated this snapshot. Retain its
      // layout but never combine its position with a different journal.
      return { ...point, fills: {} }
    }
    const trades = saved.slice(0, prefix.count).map(toEngineTrade)
    for (const trade of fills[code].trades) trades.push(trade)
    fills[code] = { ...fills[code], trades }
  }
  return { ...point, fills }
}
