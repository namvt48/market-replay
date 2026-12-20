import type { EngineTrade } from './types'

export interface TradeStats {
  trades: number
  ambiguousTrades?: number
  winRate: number
  netCents: number
  expectancyCents: number
  averageR: number | null
  profitFactor: number | null
}

export function calculateTradeStats(trades: EngineTrade[]): TradeStats {
  let ambiguousTrades = 0
  let wins = 0
  let netCents = 0
  let grossProfit = 0
  let grossLoss = 0
  let rTotal = 0
  let rCount = 0
  for (const trade of trades) {
    if (trade.ambiguous) ambiguousTrades += 1
    netCents += trade.realizedCents
    if (trade.realizedCents > 0) {
      wins += 1
      grossProfit += trade.realizedCents
    } else {
      grossLoss += Math.abs(trade.realizedCents)
    }
    if (trade.rMultiple !== null && Number.isFinite(trade.rMultiple)) {
      rTotal += trade.rMultiple
      rCount += 1
    }
  }
  return {
    trades: trades.length,
    ambiguousTrades,
    winRate: trades.length ? wins / trades.length : 0,
    netCents,
    expectancyCents: trades.length ? netCents / trades.length : 0,
    averageR: rCount > 0 ? rTotal / rCount : null,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
  }
}
