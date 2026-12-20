import type { EngineTrade } from '../../fill-engine/types'

// Engine journals normally arrive ordered. Older imports may not; preserve the
// original order of ties, including multiple fills on the same bar.
export function byExit(trades: EngineTrade[]): EngineTrade[] {
  for (let i = 1; i < trades.length; i++) {
    if (trades[i].exitTs < trades[i - 1].exitTs) return trades.toSorted((a, b) => a.exitTs - b.exitTs)
  }
  return trades
}

const emptyOutcome = { total: 0, extremeCents: 0, sumCents: 0, seconds: 0, runs: 0, streak: 0, maximumStreak: 0 }

export interface OutcomeSummary {
  total: number
  extremePercent: number | null
  averagePercent: number | null
  averageDuration: number | null
  maximumStreak: number
  averageStreak: number | null
}

function summarize(outcome: typeof emptyOutcome, startCents: number): OutcomeSummary {
  const { total, extremeCents, sumCents, seconds, runs, maximumStreak } = outcome
  const percent = (cents: number) => startCents > 0 ? cents / startCents * 100 : 0
  return {
    total,
    extremePercent: total ? percent(extremeCents) : null,
    averagePercent: total ? percent(sumCents) / total : null,
    averageDuration: total ? seconds / total : null,
    maximumStreak,
    averageStreak: runs ? total / runs : null,
  }
}

export function sessionProgress(trades: EngineTrade[], startCents: number) {
  const winners = { ...emptyOutcome }
  const losers = { ...emptyOutcome }
  let previous: typeof emptyOutcome | null = null
  let drawdown = 0
  let riskCount = 0
  for (const trade of byExit(trades)) {
    if (trade.initialStopTicks !== null) {
      const risk = Math.abs(trade.entryPriceTicks - trade.initialStopTicks)
      if (risk > 0) {
        drawdown += trade.maeTicks / risk
        riskCount++
      }
    }
    const cents = trade.realizedCents
    const current = cents > 0 ? winners : cents < 0 ? losers : null
    if (current) {
      if (current !== previous) {
        current.runs++
        current.streak = 0
      }
      current.streak++
      current.maximumStreak = Math.max(current.maximumStreak, current.streak)
      current.total++
      current.sumCents += cents
      current.seconds += Math.max(0, trade.exitTs - trade.entryTs)
      if (Math.abs(cents) > Math.abs(current.extremeCents)) current.extremeCents = cents
    }
    previous = current
  }
  return {
    winners: summarize(winners, startCents),
    losers: summarize(losers, startCents),
    drawdownR: riskCount ? drawdown / riskCount : null,
  }
}
