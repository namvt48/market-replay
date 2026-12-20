import type { ExecutionModel } from './execution-model'

export interface Bar1m {
  ts: number // epoch seconds
  openTicks: number
  highTicks: number
  lowTicks: number
  closeTicks: number
  volume: number
}

export type OrderSide = 'buy' | 'sell'
export type OrderType = 'market' | 'limit' | 'stop'
export type OrderRole = 'entry' | 'stopLoss' | 'takeProfit'

export interface TradingConfig {
  symbol: string
  tickValueCents: number
  commissionPerSideCents: number
  slippageTicks: number
  /** Absent on legacy replays and the standard instant model. */
  executionModel?: ExecutionModel
  maxContracts: number
  startingEquityCents: number
}

export interface WorkingOrder {
  id: string
  side: OrderSide
  type: OrderType
  role: OrderRole
  qty: number
  priceTicks: number | null
  createdAtTs: number
  /** Last observed source-bar ordinal excluded by submission latency. */
  skipThroughBar?: number
  /** Cancel a queued market reduction/reversal if its position changes. */
  expectedPositionQty?: number
  ocoGroup: string | null
  /** Contingent TP/SL orders stay dormant until their parent entry fills. */
  active: boolean
  parentId: string | null
}

export interface Position {
  qty: number // positive long, negative short
  /** Nearest tick for chart lines and the journal, never the accounting basis. */
  avgPriceTicks: number
  /** Aggregate entry notional for the remaining contracts, including sub-tick slippage. */
  costBasisCents?: number
  entryFeesCents?: number
  /** An intrabar protection decision depended on an unknown price path. */
  ambiguous?: boolean
  entryTs: number
  mfeTicks: number
  maeTicks: number
  initialRiskTicks: number | null
  /** First protection levels attached to the position. Later edits never overwrite them. */
  initialStopTicks: number | null
  initialTakeProfitTicks: number | null
  protectionAdjustments: ProtectionAdjustment[]
}

export interface ProtectionAdjustment {
  role: 'stopLoss' | 'takeProfit'
  ts: number
  priceTicks: number
}

export type TradeExitReason = 'manual' | 'stopLoss' | 'takeProfit'

export interface EngineTrade {
  id: string
  symbol: string
  side: 'long' | 'short'
  qty: number
  entryTs: number
  entryPriceTicks: number
  exitTs: number
  exitPriceTicks: number
  fillTickValueCents?: number
  entryCostCents?: number
  initialRiskCents?: number
  stopSlippageCents?: number
  realizedCents: number
  feesCents: number
  mfeTicks: number
  maeTicks: number
  rMultiple: number | null
  initialStopTicks: number | null
  initialTakeProfitTicks: number | null
  protectionAdjustments: ProtectionAdjustment[]
  exitReason: TradeExitReason
  ambiguous?: boolean
}

export interface FillEngineState {
  config: TradingConfig
  position: Position | null
  orders: WorkingOrder[]
  trades: EngineTrade[]
  realizedCents: number
  unrealizedCents: number
  equityCents: number
  lastTs: number
  executionBar?: number
  previousRangeTicks?: number
  sequence: number
  /** Entries rejected at execution after working exposure changed. */
  rejectedOrders?: number
}

export interface PlaceOrderInput {
  side: OrderSide
  type: OrderType
  qty: number
  priceTicks?: number
  role?: OrderRole
  ocoGroup?: string
  active?: boolean
  parentId?: string
}

export interface PlaceEntryBracketInput {
  side: OrderSide
  type: OrderType
  qty: number
  priceTicks: number
  stopLossTicks?: number
  takeProfitTicks?: number
}
