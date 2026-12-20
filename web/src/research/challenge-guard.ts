import { fetchApi } from '../api/client'
import type { ReplaySession } from '../api/types'
import { cancelAllOrders, flattenPosition, stepFillEngine } from '../fill-engine/engine'
import type { Bar1m, FillEngineState, WorkingOrder } from '../fill-engine/types'

export const challengeRoute = typeof location !== 'undefined' && location.pathname === '/' && new URLSearchParams(location.search).has('challenge')

// Two decimal places in percent = integer basis points. A basis point of
// the locked $50,000 reference account is 500 cents.
export function percentCents(percent: number): number {
  const basisPoints = Math.round(percent * 100)
  return basisPoints * (5_000_000 / 10_000)
}

export interface LockedDay {
  id: string
  session: ReplaySession
  end: number
  revision: number
  rules: { symbol: string; maxTrades: number; riskCents: number; lossCents: number }
}

let run: LockedDay | undefined
let acknowledged = 0
let revision = 0

export function installChallenge(day: LockedDay): void {
  run = day
  revision = day.revision
  acknowledged = day.session.tradeCount ?? 0
}

export function challengeAllows(sessionId: string | null, ts: number): boolean {
  return !!run && sessionId === run.session.id && ts >= run.session.cursorTs && ts <= run.end
}

function failure(message: string): never {
  throw new Error('Challenge: ' + message)
}

function checkRisk(state: FillEngineState, qty: number, adverse: number): void {
  if (!run) failure('No active day.')
  const { tickValueCents, commissionPerSideCents, slippageTicks } = state.config
  const friction = 2 * qty * commissionPerSideCents + Math.round(slippageTicks * qty * tickValueCents)
  const risk = adverse + friction
  if (!Number.isSafeInteger(risk) || risk > run.rules.riskCents) failure('Stop risk including costs exceeds the trade limit.')
  if (risk > run.rules.lossCents + state.realizedCents) failure('Not enough daily loss budget for this stop.')
}

function checkEntry(state: FillEngineState, entry: WorkingOrder, stop: WorkingOrder, quote: number): void {
  if (!run || state.trades.length >= run.rules.maxTrades) failure('Daily trade limit reached.')
  if (state.realizedCents <= -run.rules.lossCents) failure('Daily loss limit reached.')
  if (stop.active || stop.parentId !== entry.id || stop.qty !== entry.qty || stop.side === entry.side || stop.priceTicks == null) {
    failure('Attach one protective stop to the entire entry.')
  }
  const distance = (quote - stop.priceTicks) * (entry.side === 'buy' ? 1 : -1)
  if (distance <= 0) failure('Stop is not on the adverse side of the entry.')
  const tick = entry.qty * state.config.tickValueCents
  checkRisk(state, entry.qty, distance * tick + (entry.type === 'limit' ? 0 : Math.round(tick * state.config.slippageTicks)))
}

// One fully protected position at a time. A market flatten is reduce-only;
// allowing a reversal or scale-in here would avoid both entry and risk limits.
export function checkChallengeOrder(state: FillEngineState, lastClose: number | undefined): void {
  if (!run || state.config.symbol !== run.rules.symbol || state.lastTs >= run.end) failure('Trading window closed.')
  const { position, orders } = state
  if (!position && !orders.length) return
  const entries = orders.filter(o => o.role === 'entry')
  const stops = orders.filter(o => o.role === 'stopLoss')
  if (entries.length > 1 || stops.length !== 1 || stops[0].priceTicks == null) failure('Use one entry with a protective stop.')
  const entry = entries[0], stop = stops[0]
  if (!position) {
    const quote = entry?.priceTicks ?? lastClose
    if (!entry || quote == null) failure('Entry quote unavailable.')
    checkEntry(state, entry, stop, quote)
    return
  }
  const qty = Math.abs(position.qty)
  if (!stop.active || stop.qty !== qty || (stop.side === 'sell') !== (position.qty > 0)) failure('Keep a full protective stop.')
  if (entry && (entry.side !== stop.side || entry.qty !== qty || entry.type !== 'market')) failure('Flatten before another entry.')
  const tick = qty * state.config.tickValueCents
  const basis = position.costBasisCents ?? position.avgPriceTicks * tick
  checkRisk(state, qty, Math.sign(position.qty) * (basis - stops[0].priceTicks * tick))
}

// Reprice at the actual open before matching: a gap may invalidate the stop
// or budget. No high/low/close from the execution bar informs admission.
function executable(state: FillEngineState, open: number): boolean {
  const entry = state.orders.find(o => o.role === 'entry')
  const stop = state.orders.find(o => o.role === 'stopLoss')
  if (!entry || !stop) return false
  const above = (entry.type === 'stop') === (entry.side === 'buy')
  const quote = entry.priceTicks == null ? open : above ? Math.max(open, entry.priceTicks) : Math.min(open, entry.priceTicks)
  try {
    checkEntry(state, entry, stop, quote)
    return true
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('Challenge:')) throw error
    return false
  }
}

export function stepChallenge(state: FillEngineState, bar: Bar1m): FillEngineState {
  if (!run || state.config.symbol !== run.rules.symbol || bar.ts > run.end) return state
  if (bar.ts === run.end) return stepFillEngine(flattenPosition(cancelAllOrders(state)), bar)
  if (!state.position && state.orders.length && !executable(state, bar.openTicks)) {
    return stepFillEngine({ ...cancelAllOrders(state), rejectedOrders: (state.rejectedOrders ?? 0) + 1 }, bar)
  }
  return stepFillEngine(state, bar)
}

async function patchDay(day: LockedDay, patch: Record<string, unknown>): Promise<void> {
  await fetchApi('/api/v1/challenges/' + encodeURIComponent(day.id), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ sessionId: day.session.id, revision, ...patch }),
  })
  revision++
}

// The engine serializes these writes. Only acknowledged ledger rows form
// the prefix; the server commits new rows, cursor and runtime atomically.
export async function saveChallenge(sessionId: string, cursorTs: number, fill: FillEngineState,
  status: ReplaySession['status'], config: Record<string, unknown>): Promise<void> {
  if (!run || !challengeAllows(sessionId, cursorTs) || fill.trades.length < acknowledged) failure('Checkpoint no longer current.')
  const trades = fill.trades.slice(acknowledged).map(t => ({ ...t, sessionId, createdAt: t.exitTs }))
  await patchDay(run, { baseCount: acknowledged, cursorTs, status, trades, config: { ...config, bySymbol: undefined } })
  acknowledged = fill.trades.length
}

export async function finishChallengeDay(): Promise<void> {
  if (!run) failure('No active day.')
  await patchDay(run, { finish: true })
  run = undefined
}
