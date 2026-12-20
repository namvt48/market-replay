import { executionModelSchema, orderDelay, stressTicks } from './execution-model'
import type {
  Bar1m,
  EngineTrade,
  FillEngineState,
  PlaceEntryBracketInput,
  PlaceOrderInput,
  Position,
  TradingConfig,
  WorkingOrder,
} from './types'

export function createFillEngine(config: TradingConfig): FillEngineState {
  if (!Number.isSafeInteger(config.tickValueCents) || config.tickValueCents <= 0
    || !Number.isSafeInteger(config.commissionPerSideCents) || config.commissionPerSideCents < 0
    || !Number.isFinite(config.slippageTicks) || config.slippageTicks < 0
    || !Number.isSafeInteger(config.maxContracts) || config.maxContracts < 1) {
    throw new Error('Invalid tick value, trading costs or contract limit')
  }
  return {
    config: config.executionModel ? { ...config, executionModel: executionModelSchema.parse(config.executionModel) } : config,
    position: null,
    orders: [],
    trades: [],
    realizedCents: 0,
    unrealizedCents: 0,
    equityCents: config.startingEquityCents,
    lastTs: 0,
    sequence: 0,
  }
}

export function placeOrder(state: FillEngineState, input: PlaceOrderInput): FillEngineState {
  if (!Number.isSafeInteger(input.qty) || input.qty < 1 || input.qty > state.config.maxContracts) {
    throw new Error(`Quantity must be between 1 and ${state.config.maxContracts}`)
  }
  // An implicit stop/target placed while flat can only belong to a single
  // matching pending entry. It must never become a naked opening order.
  if (!state.position && input.role && input.role !== 'entry' && input.active !== false) {
    const parents = state.orders.filter(o => o.active && o.role === 'entry' && o.side !== input.side && o.qty === input.qty)
    const parent = parents.length === 1 ? parents[0] : undefined
    if (!parent || state.orders.some(o => o.parentId === parent.id && o.role === input.role)) {
      throw new Error('Protection requires a position or one unambiguous pending entry')
    }
    return submitOrder(state, { ...input, active: false, parentId: parent.id, ocoGroup: 'bracket-' + parent.id })
  }
  return submitOrder(state, input)
}

function submitOrder(state: FillEngineState, input: PlaceOrderInput): FillEngineState {
  if (input.type !== 'market' && !Number.isSafeInteger(input.priceTicks)) {
    throw new Error(`${input.type} orders require a price in ticks`)
  }
  if ((input.role ?? 'entry') === 'entry') {
    // A working order on the other side is not guaranteed to execute.
    let exposure = (state.position?.qty ?? 0) * (input.side === 'buy' ? 1 : -1)
    for (const order of state.orders) {
      if (order.active && order.role === 'entry' && order.side === input.side) exposure += order.qty
    }
    if (exposure + input.qty > state.config.maxContracts) {
      throw new Error(`Position size cannot exceed ${state.config.maxContracts} contracts`)
    }
  } else if (input.active !== false) {
    const qty = state.position?.qty ?? 0
    if ((input.side === 'buy' ? -qty : qty) < input.qty) throw new Error('Protection must reduce the open position')
  }
  const sequence = state.sequence + 1
  // The bracket travels with its parent. Exchange-side protection is never
  // held back once activated. A queued manual exit cannot reopen a stopped trade.
  const delay = !input.role || input.role === 'entry' ? orderDelay(state.config.executionModel, sequence) : 0
  const closing = delay && input.type === 'market' && state.position && (input.side === 'sell') === (state.position.qty > 0)
  const order: WorkingOrder = {
    id: `order-${sequence}`,
    side: input.side,
    type: input.type,
    role: input.role ?? 'entry',
    qty: input.qty,
    priceTicks: input.priceTicks ?? null,
    createdAtTs: state.lastTs,
    ...(delay ? { skipThroughBar: (state.executionBar ?? 0) + delay } : {}),
    ...(closing ? { expectedPositionQty: state.position!.qty } : {}),
    ocoGroup: input.ocoGroup ?? null,
    active: input.active ?? true,
    parentId: input.parentId ?? null,
  }
  return { ...state, sequence, orders: [...state.orders, order] }
}

export function cancelOrder(state: FillEngineState, orderId: string): FillEngineState {
  return { ...state, orders: state.orders.filter((order) => order.id !== orderId && order.parentId !== orderId) }
}

export function cancelAllOrders(state: FillEngineState): FillEngineState {
  return state.orders.length === 0 ? state : { ...state, orders: [] }
}

export function amendOrder(state: FillEngineState, orderId: string, priceTicks: number): FillEngineState {
  if (!Number.isSafeInteger(priceTicks)) throw new Error('Order price must be an integer tick value')
  const original = state.orders.find((order) => order.id === orderId)
  if (!original) throw new Error(`Order ${orderId} was not found`)
  if (original.type === 'market') throw new Error('Market orders cannot be amended')
  if (original.priceTicks === priceTicks) return state
  const model = state.config.executionModel
  if (original.role === 'entry' && model && model.latency !== 'instant') {
    const sequence = state.sequence + 1
    const skipThroughBar = (state.executionBar ?? 0) + orderDelay(model, sequence)
    const orders = state.orders.map(order => order === original ? { ...order, priceTicks, skipThroughBar } : order)
    return { ...state, orders, sequence }
  }
  const orders = state.orders.map((order) => order === original ? { ...original, priceTicks } : order)
  const position = state.position
  const adjustedRole = original.role
  if (!position || !original.active || adjustedRole === 'entry') return { ...state, orders }
  const lastAdjustment = position.protectionAdjustments.at(-1)
  const duplicate = lastAdjustment?.role === adjustedRole
    && lastAdjustment.ts === state.lastTs
    && lastAdjustment.priceTicks === priceTicks
  return {
    ...state,
    orders,
    position: duplicate ? position : {
      ...position,
      protectionAdjustments: [...position.protectionAdjustments, { role: adjustedRole, ts: state.lastTs, priceTicks }],
    },
  }
}

export function flattenPosition(state: FillEngineState): FillEngineState {
  if (!state.position) return state
  return placeOrder(state, {
    side: state.position.qty > 0 ? 'sell' : 'buy',
    type: 'market',
    qty: Math.abs(state.position.qty),
  })
}

export function reversePosition(state: FillEngineState): FillEngineState {
  if (!state.position) return state
  // An atomic reversal can trade up to twice the limit without ever
  // holding more than the limit. The net exposure check still applies.
  return submitOrder(state, {
    side: state.position.qty > 0 ? 'sell' : 'buy',
    type: 'market',
    qty: Math.abs(state.position.qty) * 2,
  })
}

function basis(position: Position, config: TradingConfig): number {
  // Old workspaces only persisted a rounded average and the cost model.
  return position.costBasisCents ?? position.avgPriceTicks * Math.abs(position.qty) * config.tickValueCents
}

function entryFees(position: Position, config: TradingConfig): number {
  return position.entryFeesCents ?? Math.abs(position.qty) * config.commissionPerSideCents
}

function updateExcursion(position: Position, config: TradingConfig, low: number, high = low): Position {
  const average = basis(position, config) / (Math.abs(position.qty) * config.tickValueCents)
  const favorable = position.qty > 0 ? high - average : average - low
  const adverse = position.qty > 0 ? average - low : high - average
  if (favorable <= position.mfeTicks && adverse <= position.maeTicks) return position
  return { ...position, mfeTicks: Math.max(position.mfeTicks, favorable), maeTicks: Math.max(position.maeTicks, adverse) }
}

// Allocate partial closes to the nearest cent. Subtract that exact amount
// from the remaining basis so even a non-divisible last cent is conserved.
function allocate(total: number, qty: number, size: number): number {
  if (qty === size) return total
  const whole = Math.trunc(total / size)
  return whole * qty + Math.round((total % size) * qty / size)
}

interface Execution {
  order: WorkingOrder
  priceTicks: number
  notionalCents: number
  stopSlipTicks: number
  ts: number
  ambiguous: boolean
}

function closeTrade(state: FillEngineState, current: Position, fill: Execution, qty: number): EngineTrade {
  const { config } = state
  const { order } = fill
  const size = Math.abs(current.qty)
  const proceeds = allocate(fill.notionalCents, qty, order.qty)
  const cost = allocate(basis(current, config), qty, size)
  const feesCents = allocate(entryFees(current, config), qty, size) + qty * config.commissionPerSideCents
  const realizedCents = (current.qty > 0 ? proceeds - cost : cost - proceeds) - feesCents
  const riskCents = (current.initialRiskTicks ?? 0) * qty * config.tickValueCents
  const excursion = updateExcursion(current, config, proceeds / (qty * config.tickValueCents))
  return {
    id: `trade-${state.sequence + 1}`,
    symbol: config.symbol,
    side: current.qty > 0 ? 'long' : 'short',
    qty,
    entryTs: current.entryTs,
    entryPriceTicks: current.avgPriceTicks,
    entryCostCents: cost,
    fillTickValueCents: config.tickValueCents,
    initialRiskCents: Math.round(riskCents),
    stopSlippageCents: Math.round(fill.stopSlipTicks * qty * config.tickValueCents),
    exitTs: fill.ts,
    exitPriceTicks: fill.priceTicks,
    realizedCents,
    feesCents,
    mfeTicks: Math.round(excursion.mfeTicks),
    maeTicks: Math.round(excursion.maeTicks),
    rMultiple: riskCents > 0 ? realizedCents / riskCents : null,
    initialStopTicks: current.initialStopTicks,
    initialTakeProfitTicks: current.initialTakeProfitTicks,
    protectionAdjustments: current.protectionAdjustments,
    exitReason: order.role === 'entry' ? 'manual' : order.role,
    ambiguous: Boolean(current.ambiguous || fill.ambiguous),
  }
}

function reducePosition(current: Position, config: TradingConfig, qty: number): Position {
  const size = Math.abs(current.qty)
  const cost = basis(current, config)
  const fees = entryFees(current, config)
  const costBasisCents = cost - allocate(cost, qty, size)
  return {
    ...current,
    qty: Math.sign(current.qty) * (size - qty),
    avgPriceTicks: Math.round(costBasisCents / ((size - qty) * config.tickValueCents)),
    costBasisCents,
    entryFeesCents: fees - allocate(fees, qty, size),
  }
}

function openPosition(state: FillEngineState, fill: Execution, closed: number): Position {
  const { config, orders } = state
  const { order } = fill
  const current = closed ? null : state.position
  const direction = order.side === 'buy' ? 1 : -1
  const added = order.qty - closed
  const size = Math.abs(current?.qty ?? 0) + added
  const addedCost = fill.notionalCents - allocate(fill.notionalCents, closed, order.qty)
  const costBasisCents = (current ? basis(current, config) : 0) + addedCost
  const average = costBasisCents / (size * config.tickValueCents)
  const stop = orders.find((item) => item.parentId === order.id && item.role === 'stopLoss')?.priceTicks
  const target = orders.find((item) => item.parentId === order.id && item.role === 'takeProfit')?.priceTicks
  const initialStopTicks = current?.initialStopTicks ?? stop ?? null
  // R uses the original adverse stop, not a later trail or a stop that
  // was already on the profitable side of a gapped entry.
  const addedStop = stop ?? initialStopTicks
  const newRisk = addedStop === null ? 0 : direction * (addedCost - addedStop * added * config.tickValueCents)
  const oldSize = Math.abs(current?.qty ?? 0)
  const oldRisk = current?.initialRiskTicks != null
    ? current.initialRiskTicks * oldSize * config.tickValueCents
    : current && initialStopTicks !== null ? direction * (basis(current, config) - initialStopTicks * oldSize * config.tickValueCents) : 0
  const risk = newRisk > 0 && (!current || oldRisk > 0) ? (oldRisk + newRisk) / (size * config.tickValueCents) : null
  return {
    qty: direction * size,
    avgPriceTicks: Math.round(average),
    costBasisCents,
    entryFeesCents: (current ? entryFees(current, config) : 0) + config.commissionPerSideCents * added,
    entryTs: current?.entryTs ?? fill.ts,
    mfeTicks: current?.mfeTicks ?? 0,
    maeTicks: current?.maeTicks ?? 0,
    initialRiskTicks: risk,
    initialStopTicks,
    initialTakeProfitTicks: current?.initialTakeProfitTicks ?? target ?? null,
    protectionAdjustments: current?.protectionAdjustments ?? [],
    ambiguous: Boolean(current?.ambiguous || fill.ambiguous),
  }
}

// Keep dormant families independent of the net position. Active protection
// is reduce-only, even after scaling out or reversing through zero.
function remainingOrders(state: FillEngineState, order: WorkingOrder, position: Position | null, opened: boolean): WorkingOrder[] {
  const orders: WorkingOrder[] = []
  const size = Math.abs(position?.qty ?? 0)
  const reversed = position && state.position && Math.sign(position.qty) !== Math.sign(state.position.qty)
  // A protective fill can make a pending market reduction unsafe. Prune its
  // whole family in the same pass without rescanning each dormant child.
  let stale: Set<string> | undefined
  if (state.config.executionModel) {
    for (const pending of state.orders) {
      if (pending !== order && pending.expectedPositionQty != null && pending.expectedPositionQty !== position?.qty) {
        (stale ??= new Set()).add(pending.id)
      }
    }
  }
  let stops = size
  let targets = size
  for (const item of state.orders) {
    if (item === order) continue
    if (stale && (stale.has(item.id) || item.parentId && stale.has(item.parentId))) continue
    const sibling = order.ocoGroup !== null && item.ocoGroup === order.ocoGroup
    // A scale-in can inherit a wider stop but carry a separate target.
    // Only cancel the quantity covered by the executed OCO leg.
    if (sibling && (item.role === 'entry' || item.qty <= order.qty)) continue
    const child = item.parentId === order.id
    if (child && !opened) continue
    if (item.role === 'entry' || (!child && !item.active)) {
      orders.push(item)
      continue
    }
    if (!position || (reversed && !child) || (item.side === 'buy') === (position.qty > 0)) continue
    const available = item.role === 'stopLoss' ? stops : targets
    if (available === 0) continue
    const qty = Math.min(available, sibling ? item.qty - order.qty : item.qty)
    if (item.role === 'stopLoss') stops -= qty
    else targets -= qty
    orders.push(child || qty !== item.qty ? { ...item, qty, active: true, parentId: null } : item)
  }
  if (opened) {
    // A scale-in without its own bracket inherits the existing protection.
    for (const role of ['stopLoss', 'takeProfit'] as const) {
      const extra = role === 'stopLoss' ? stops : targets
      if (!extra || extra === size) continue
      const index = orders.findLastIndex((item) => item.active && item.role === role)
      const item = orders[index]
      orders[index] = { ...item, qty: item.qty + extra }
    }
  }
  return orders
}

function applyFill(state: FillEngineState, fill: Execution): FillEngineState {
  const { order } = fill
  const current = state.position
  const delta = order.side === 'buy' ? order.qty : -order.qty
  const remainder = (current?.qty ?? 0) + delta
  if (Math.abs(remainder) > state.config.maxContracts || (order.role !== 'entry'
    && (!current || Math.sign(current.qty) === Math.sign(delta) || order.qty > Math.abs(current.qty)))) {
    return { ...cancelOrder(state, order.id), rejectedOrders: (state.rejectedOrders ?? 0) + 1 }
  }
  const closed = current && Math.sign(current.qty) !== Math.sign(delta) ? Math.min(Math.abs(current.qty), order.qty) : 0
  const opened = order.qty > closed
  const position = opened ? openPosition(state, fill, closed)
    : current && remainder ? reducePosition(current, state.config, closed) : null
  const orders = remainingOrders(state, order, position, opened)
  if (!closed || !current) return { ...state, position, orders }
  const trade = closeTrade(state, current, fill, closed)
  return {
    ...state,
    sequence: state.sequence + 1,
    position,
    orders,
    trades: [...state.trades, trade],
    realizedCents: state.realizedCents + trade.realizedCents,
  }
}

interface PricePath {
  quote: number
  low: number
  high: number
}

function triggersAbove(order: WorkingOrder): boolean {
  return (order.type === 'stop') === (order.side === 'buy')
}

function priority(order: WorkingOrder): number {
  if (order.type === 'market') return 0
  if (order.role === 'stopLoss') return 1
  return order.role === 'takeProfit' ? 2 : 3
}

// At the open (or at a newly activated order's first quote), executable
// orders precede every later touch. Otherwise cross the nearest level in
// the chosen direction, with stops winning an unknowable two-sided race.
function nextTrigger(state: FillEngineState, bar: Bar1m, path: PricePath): { order: WorkingOrder | null; ambiguous: boolean } {
  let immediate: WorkingOrder | null = null
  let up: WorkingOrder | null = null
  let down: WorkingOrder | null = null
  let uncertain = false
  for (const order of state.orders) {
    if (!order.active || order.createdAtTs >= bar.ts) continue
    if (state.executionBar !== undefined && order.skipThroughBar !== undefined && order.skipThroughBar >= state.executionBar) continue
    const price = order.priceTicks
    const above = triggersAbove(order)
    if (order.type === 'market' || (price !== null && (above ? price <= path.quote : price >= path.quote))) {
      if (!immediate || priority(order) < priority(immediate)) immediate = order
      continue
    }
    if (price === null || (above ? price > bar.highTicks : price < bar.lowTicks)) continue
    if (above ? price > path.high : price < path.low) {
      // This extreme could predate an intrabar entry. Do not award a
      // speculative profit; do assume a possible adverse stop was hit.
      uncertain = true
      if (order.role === 'takeProfit') continue
    }
    const nearest = above ? up : down
    const level = nearest?.priceTicks
    if (nearest && level != null && ((above ? level < price : level > price)
      || (level === price && priority(nearest) <= priority(order)))) continue
    if (above) up = order
    else down = order
  }
  if (immediate) return { order: immediate, ambiguous: false }
  if (!up || !down) return { order: up ?? down, ambiguous: uncertain }
  const preferUp = state.position ? state.position.qty < 0 : priority(up) < priority(down)
  return { order: preferUp ? up : down, ambiguous: true }
}

function execute(state: FillEngineState, order: WorkingOrder, quote: number, ambiguous: boolean): FillEngineState {
  const { config, position } = state
  const direction = order.side === 'buy' ? 1 : -1
  const stopSlipTicks = config.slippageTicks + (config.executionModel
    ? stressTicks(config.executionModel, state.lastTs, state.previousRangeTicks) : 0)
  const slip = order.type === 'limit' ? 0 : stopSlipTicks
  // Price fields remain on the exchange grid. Only the ledger applies
  // fractional friction, rounded once per fill to the nearest cent.
  const tickCents = config.tickValueCents * order.qty
  const notionalCents = quote * tickCents + direction * Math.round(slip * tickCents)
  if (!Number.isSafeInteger(notionalCents)) throw new Error('Fill exceeds safe accounting precision')
  const before = position ? updateExcursion(position, config, quote) : null
  return applyFill(before === position ? state : { ...state, position: before }, {
    order, ts: state.lastTs, ambiguous, notionalCents, stopSlipTicks, priceTicks: Math.round(notionalCents / tickCents),
  })
}

function matchOrders(state: FillEngineState, bar: Bar1m): FillEngineState {
  let next = state
  const path: PricePath = { quote: bar.openTicks, low: bar.lowTicks, high: bar.highTicks }
  // Each execution removes at least one order. Rescan the live list, not
  // a stale sorted copy: children can activate and quantities can shrink.
  while (next.orders.length) {
    const { order, ambiguous } = nextTrigger(next, bar, path)
    if (!order) {
      if (ambiguous && next.position && !next.position.ambiguous) {
        next = { ...next, position: { ...next.position, ambiguous: true } }
      }
      break
    }
    const price = order.priceTicks ?? path.quote
    const quote = order.type === 'market' ? path.quote : triggersAbove(order) ? Math.max(price, path.quote) : Math.min(price, path.quote)
    const previous = next.position?.qty ?? 0
    next = execute(next, order, quote, ambiguous)
    const qty = next.position?.qty ?? 0
    const added = qty !== 0 && (Math.sign(previous) !== Math.sign(qty) || Math.abs(qty) > Math.abs(previous))
    // Beyond an intrabar entry only the continuation extreme and close
    // are certain. Do not import an earlier high/low into a new position.
    if (added && quote > path.quote) path.low = Math.min(quote, bar.closeTicks)
    if (added && quote < path.quote) path.high = Math.max(quote, bar.closeTicks)
    path.quote = quote
    if (added && next.position) {
      const marked = updateExcursion(next.position, next.config, quote)
      if (marked !== next.position) next = { ...next, position: marked }
    }
  }
  if (!next.position) return next
  const position = updateExcursion(next.position, next.config, path.low, path.high)
  return position === next.position ? next : { ...next, position }
}

export function stepFillEngine(state: FillEngineState, bar: Bar1m): FillEngineState {
  const { config, position } = state
  if (bar.ts <= state.lastTs) return state
  const model = config.executionModel
  const executionBar = model && model.latency !== 'instant' ? (state.executionBar ?? 0) + 1 : undefined
  const previousRangeTicks = model?.volatilityPct ? bar.highTicks - bar.lowTicks : undefined
  if (!position && state.orders.length === 0) return model
    ? { ...state, lastTs: bar.ts, executionBar, previousRangeTicks } : { ...state, lastTs: bar.ts }
  const working = state.orders.length > 0
  const marked = !position ? null : working ? updateExcursion(position, config, bar.openTicks)
    : updateExcursion(position, config, bar.lowTicks, bar.highTicks)
  // Match before publishing this bar's range: its high/low are unknown at the open.
  const next = working ? matchOrders({ ...state, lastTs: bar.ts, position: marked, executionBar }, bar) : state
  const remaining = working ? next.position : marked
  let unrealizedCents = 0
  if (remaining) {
    const mark = bar.closeTicks * config.tickValueCents * Math.abs(remaining.qty)
    const cost = basis(remaining, config)
    unrealizedCents = (remaining.qty > 0 ? mark - cost : cost - mark) - entryFees(remaining, config)
  }
  return {
    ...next,
    lastTs: bar.ts,
    ...(model ? { executionBar, previousRangeTicks } : {}),
    position: remaining,
    unrealizedCents,
    equityCents: config.startingEquityCents + next.realizedCents + unrealizedCents,
  }
}

export function placeBracket(
  state: FillEngineState,
  stopTicks: number,
  targetTicks: number,
): FillEngineState {
  if (!state.position) throw new Error('A position is required before placing a bracket')
  if (state.position.qty > 0 ? stopTicks >= targetTicks : stopTicks <= targetTicks) {
    throw new Error('Stop and target are on the wrong sides of the bracket')
  }
  const side = state.position.qty > 0 ? 'sell' : 'buy'
  const qty = Math.abs(state.position.qty)
  const group = `bracket-${state.sequence + 1}`
  const risk = Math.sign(state.position.qty) * (basis(state.position, state.config) - stopTicks * qty * state.config.tickValueCents)
    / (qty * state.config.tickValueCents)
  let next: FillEngineState = {
    ...state,
    orders: state.orders.filter((item) => item.role === 'entry' || !item.active),
    position: {
      ...state.position,
      initialRiskTicks: state.position.initialStopTicks === null && risk > 0 ? risk : state.position.initialRiskTicks,
      initialStopTicks: state.position.initialStopTicks ?? stopTicks,
      initialTakeProfitTicks: state.position.initialTakeProfitTicks ?? targetTicks,
    },
  }
  next = placeOrder(next, { side, type: 'stop', role: 'stopLoss', qty, priceTicks: stopTicks, ocoGroup: group })
  return placeOrder(next, { side, type: 'limit', role: 'takeProfit', qty, priceTicks: targetTicks, ocoGroup: group })
}

export function placeEntryBracket(state: FillEngineState, input: PlaceEntryBracketInput): FillEngineState {
  if (!Number.isSafeInteger(input.priceTicks)) throw new Error('Entry price must be an integer tick value')
  const entryInput: PlaceOrderInput = {
    ...input,
    priceTicks: input.type === 'market' ? undefined : input.priceTicks,
  }
  if (input.stopLossTicks === undefined && input.takeProfitTicks === undefined) {
    return placeOrder(state, entryInput)
  }
  const isBuy = input.side === 'buy'
  if (input.stopLossTicks !== undefined && (isBuy ? input.stopLossTicks >= input.priceTicks : input.stopLossTicks <= input.priceTicks)) {
    throw new Error(`Stop loss must be ${isBuy ? 'below' : 'above'} the entry price`)
  }
  if (input.takeProfitTicks !== undefined && (isBuy ? input.takeProfitTicks <= input.priceTicks : input.takeProfitTicks >= input.priceTicks)) {
    throw new Error(`Take profit must be ${isBuy ? 'above' : 'below'} the entry price`)
  }

  const withEntry = placeOrder(state, entryInput)
  const entry = withEntry.orders.at(-1)
  if (!entry) return withEntry
  const exitSide = isBuy ? 'sell' : 'buy'
  const ocoGroup = `bracket-${entry.id}`
  let next = withEntry
  if (input.stopLossTicks !== undefined) {
    next = placeOrder(next, {
      side: exitSide, type: 'stop', role: 'stopLoss', qty: input.qty,
      priceTicks: input.stopLossTicks, ocoGroup, active: false, parentId: entry.id,
    })
  }
  if (input.takeProfitTicks !== undefined) {
    next = placeOrder(next, {
      side: exitSide, type: 'limit', role: 'takeProfit', qty: input.qty,
      priceTicks: input.takeProfitTicks, ocoGroup, active: false, parentId: entry.id,
    })
  }
  return next
}
