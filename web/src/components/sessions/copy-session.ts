import { fetchApi } from '../../api/client'
import type { ReplaySession, SymbolMeta } from '../../api/types'
import { createFillEngine } from '../../fill-engine/engine'
import { replayEngine } from '../../replay/replay-engine'
import { restoreReplayIndicators, restoreReplayIndicatorsByView, restoreReplayRuntime, runtimeSymbols, serializeReplayRuntime } from '../../replay/session-state'
import { challengeRoute } from '../../research/challenge-guard'
import { isEvalActive } from '../../store/eval-store'
import { useUiStore } from '../../store/ui-store'
import { executionCostFor } from '../../store/workspace-settings-store'
import { useSealedSessions } from './session-library'

// Restore through the engine's validated runtime schema, then retain only
// execution settings. Never carry fills, orders, equity or research ownership.
function cleanFill(source: ReplaySession, meta: SymbolMeta) {
  const cost = executionCostFor(meta.symbol)
  const empty = createFillEngine({
    symbol: meta.symbol, tickValueCents: Math.round(meta.tickSize * meta.pointValue * 100),
    commissionPerSideCents: Math.round((cost?.commissionPerSide ?? meta.commissionPerSide) * 100),
    slippageTicks: cost?.spreadTicks ?? meta.defaultSlippageTicks,
    startingEquityCents: source.initialBalanceCents ?? 1_000_000,
    maxContracts: 1_000,
  })
  const { config } = restoreReplayRuntime(empty, source, [])
  return createFillEngine(config)
}

export function canChangeSession() {
  const { sessionId, replayMode, status } = replayEngine.getSnapshot()
  return !challengeRoute && !isEvalActive() && !useUiStore.getState().blindReplay && replayMode !== 'selecting' &&
    (status === 'ready' || status === 'buffering') &&
    !(sessionId && useSealedSessions.getState().has(sessionId)) && !replayEngine.hasTradingRisk()
}

export async function createReplay(name: string, timestamp: number, source?: ReplaySession) {
  if (!canChangeSession()) throw Error('Replay locked')
  const { sessionId, symbols, journal, fill, replayMode } = replayEngine.getSnapshot()
  if (!sessionId && replayMode === 'active' && (journal ?? fill?.trades)?.length &&
    !window.confirm('Start another session? Unsaved temporary trades will be lost.')) throw Error('Cancelled')
  if (!source) {
    await replayEngine.startReplaySessionAt(timestamp, name)
  } else {
    if (source.kind !== 'replay' || source.sealed || source.studyPhase) throw Error('Cannot copy research samples')
    const fills = new Map([...new Set([source.symbol, ...runtimeSymbols(source)])].map(code => {
      const meta = symbols.find(item => item.symbol === code)
      if (!meta) throw Error('Symbol unavailable')
      return [code, cleanFill(source, meta)] as const
    }))
    const fill = fills.get(source.symbol)!
    const config = serializeReplayRuntime(fill, restoreReplayIndicators(source), restoreReplayIndicatorsByView(source) ?? undefined, fills)
    if (sessionId) await replayEngine.pauseReplaySession()
    if (replayEngine.getSnapshot().sessionId || !canChangeSession()) throw Error('Cannot pause replay')
    const initialBalanceCents = fill.config.startingEquityCents
    const request = { name, symbol: source.symbol, tf: source.tf, startTs: timestamp, initialBalanceCents, config, kind: 'replay' as const }
    const response = await fetchApi('/api/v1/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) })
    const { id } = await response.json()
    if (typeof id !== 'string' || !id || !canChangeSession() || replayEngine.getSnapshot().sessionId) throw Error('Could not activate copy')
    const now = Math.floor(Date.now() / 1000)
    await replayEngine.resumeSession({ ...request, id, cursorTs: timestamp, equityCents: initialBalanceCents, status: 'active', createdAt: now, updatedAt: now })
  }
  const saved = replayEngine.getSnapshot()
  if (!saved.sessionId || saved.sessionId === sessionId || saved.sessionStatus !== 'active') throw Error('Replay session not created')
  return saved.sessionId
}
