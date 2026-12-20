import { z } from 'zod'
import { executionModelSchema } from '../fill-engine/execution-model'
import type { ActiveIndicator, ClosedTrade, ReplaySession } from '../api/types'
import type { EngineTrade, FillEngineState } from '../fill-engine/types'
import { withoutRetiredInstances } from './retired-indicators'

const orderSchema = z.object({
  id: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['market', 'limit', 'stop']),
  role: z.enum(['entry', 'stopLoss', 'takeProfit']),
  qty: z.number().int().positive(),
  priceTicks: z.number().int().nullable(),
  createdAtTs: z.number(),
  skipThroughBar: z.number().int().nonnegative().optional(),
  expectedPositionQty: z.number().int().optional(),
  ocoGroup: z.string().nullable(),
  active: z.boolean().default(true),
  parentId: z.string().nullable().default(null),
})

const positionSchema = z.object({
  qty: z.number().int(),
  avgPriceTicks: z.number().int(),
  costBasisCents: z.number().int().optional(),
  entryFeesCents: z.number().int().nonnegative().optional(),
  ambiguous: z.boolean().optional(),
  entryTs: z.number(),
  mfeTicks: z.number(),
  maeTicks: z.number(),
  initialRiskTicks: z.number().nullable(),
  initialStopTicks: z.number().int().nullable().default(null),
  initialTakeProfitTicks: z.number().int().nullable().default(null),
  protectionAdjustments: z.array(z.object({
    role: z.enum(['stopLoss', 'takeProfit']), ts: z.number(), priceTicks: z.number().int(),
  })).default([]),
}).nullable()

const indicatorColorSchema = z.object({
  r: z.number().int().min(0).max(255), g: z.number().int().min(0).max(255),
  b: z.number().int().min(0).max(255), a: z.number().min(0).max(1),
})
const indicatorInputValueSchema = z.union([z.string(), z.number(), z.boolean(), indicatorColorSchema])
const activeIndicatorSchema = z.object({
  id: z.string(), scriptId: z.string(), name: z.string(), visible: z.boolean(),
  inputs: z.record(z.string(), indicatorInputValueSchema),
})

const persistedFill = z.object({
  config: z.object({
    symbol: z.string().min(1), tickValueCents: z.number().positive(), commissionPerSideCents: z.number().int().nonnegative(),
    executionModel: executionModelSchema.optional(),
    slippageTicks: z.number().finite().nonnegative(), maxContracts: z.number().int().positive(), startingEquityCents: z.number().int(),
  }).optional(),
  rejectedOrders: z.number().int().nonnegative().optional(),
  executionBar: z.number().int().nonnegative().optional(),
  previousRangeTicks: z.number().int().nonnegative().optional(),
  position: positionSchema,
  orders: z.array(orderSchema),
  realizedCents: z.number(), unrealizedCents: z.number(), equityCents: z.number(),
  lastTs: z.number(), sequence: z.number().int().nonnegative(),
})

const runtimeSchema = z.object({
  version: z.literal(1),
  fill: persistedFill,
  bySymbol: z.record(z.string(), persistedFill).optional(),
  indicators: z.preprocess(withoutRetiredInstances, z.array(activeIndicatorSchema)).optional(),
  indicatorsByView: z.record(z.string(), z.preprocess(withoutRetiredInstances, z.array(activeIndicatorSchema))).optional(),
})

/** Stable, compact display id. The canonical UUID remains the API identity. */
export function shortReplaySessionHash(sessionId: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < sessionId.length; index += 1) {
    hash ^= sessionId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(-6)
}

export function serializeReplayRuntime(fill: FillEngineState, indicators: ActiveIndicator[] = [], indicatorsByView?: Record<string, ActiveIndicator[]>, fills?: ReadonlyMap<string, FillEngineState>): Record<string, unknown> {
  return {
    version: 1,
    fill: compactFill(fill),
    bySymbol: fills && Object.fromEntries(Array.from(fills, ([symbol, state]) => [symbol, compactFill(state)])),
    indicators: withoutRetiredInstances(indicators),
    ...(indicatorsByView ? { indicatorsByView: Object.fromEntries(Object.entries(indicatorsByView).map(([id, list]) => [id, withoutRetiredInstances(list)])) } : {}),
  }
}

function compactFill(fill: FillEngineState) {
  const { config, position, orders, realizedCents, unrealizedCents, equityCents, lastTs, sequence, rejectedOrders } = fill
  return { config, position, orders, realizedCents, unrealizedCents, equityCents, lastTs, sequence, rejectedOrders,
    executionBar: fill.executionBar, previousRangeTicks: fill.previousRangeTicks }
}

export function runtimeSymbols(session: ReplaySession): string[] {
  const parsed = runtimeSchema.safeParse(session.config)
  return parsed.success ? Object.keys(parsed.data.bySymbol ?? {}) : []
}

export function restoreReplayIndicators(session: ReplaySession): ActiveIndicator[] {
  const parsed = runtimeSchema.safeParse(session.config)
  return parsed.success ? parsed.data.indicators ?? [] : []
}

export function restoreReplayIndicatorsByView(session: ReplaySession): Record<string, ActiveIndicator[]> | null {
  const parsed = runtimeSchema.safeParse(session.config)
  return parsed.success ? parsed.data.indicatorsByView ?? null : null
}

export function toEngineTrade(trade: ClosedTrade): EngineTrade {
  return {
    id: trade.id,
    symbol: trade.symbol,
    side: trade.side,
    qty: trade.qty,
    entryTs: trade.entryTs,
    entryPriceTicks: trade.entryPriceTicks,
    exitTs: trade.exitTs,
    exitPriceTicks: trade.exitPriceTicks,
    entryCostCents: trade.entryCostCents,
    fillTickValueCents: trade.fillTickValueCents,
    initialRiskCents: trade.initialRiskCents,
    stopSlippageCents: trade.stopSlippageCents,
    realizedCents: trade.realizedCents,
    feesCents: trade.feesCents,
    mfeTicks: trade.mfeTicks,
    maeTicks: trade.maeTicks,
    rMultiple: trade.rMultiple,
    initialStopTicks: trade.initialStopTicks,
    initialTakeProfitTicks: trade.initialTakeProfitTicks,
    protectionAdjustments: trade.protectionAdjustments,
    exitReason: trade.exitReason,
    ambiguous: trade.ambiguous,
  }
}

export function restoreReplayRuntime(base: FillEngineState, session: ReplaySession, trades: ClosedTrade[]): FillEngineState {
  const parsed = runtimeSchema.safeParse(session.config)
  const journal = trades.map(toEngineTrade)
  const saved = parsed.success ? (parsed.data.bySymbol?.[base.config.symbol] ?? parsed.data.fill) : null
  const realizedCents = journal.reduce((sum, trade) => sum + trade.realizedCents, 0)
  // A legacy runtime cannot inherit latency or stress from today's preferences.
  const legacy = base.config.executionModel ? { ...base.config, executionModel: undefined } : base.config
  if (!saved || (saved.config?.symbol ?? session.symbol) !== base.config.symbol) {
    return {
      ...base, config: legacy, executionBar: undefined, previousRangeTicks: undefined, trades: journal, realizedCents,
      equityCents: base.config.startingEquityCents + realizedCents,
      sequence: Math.max(base.sequence, journal.length * 2),
    }
  }
  const config = saved.config ?? legacy
  return { ...base, ...saved, config, trades: journal, realizedCents,
    executionBar: saved.executionBar, previousRangeTicks: saved.previousRangeTicks,
    equityCents: config.startingEquityCents + realizedCents + saved.unrealizedCents }
}
