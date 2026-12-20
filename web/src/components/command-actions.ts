import { fetchSessions } from '../api/client'
import { sessionDateValue } from '../replay/session-date'
import { navigate } from '../workspace-route'
import type { IndicatorDescriptor, Timeframe } from '../api/types'
import type { ChartWorkspaceContextValue } from '../chart-workspace/use-chart-workspace'
import { replayEngine } from '../replay/replay-engine'
import { replaySessionDisplayName } from '../sources/source-name'
import { useUiStore } from '../store/ui-store'
import { preferenceStorage } from '../store/preference-sync'
import { station } from '../store/workstation'
import { editStudyValue } from './indicators/indicator-parameters'
import { canChangeSession } from './sessions/copy-session'
import { useSealedSessions } from './sessions/session-library'

const key = 'market-replay:command-search:v1'
export function recentSearches(): string[] {
  try {
    const raw: unknown = JSON.parse(preferenceStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && !!s.trim() && s.length <= 80).slice(0, 5) : []
  } catch (error) {
    console.warn('Cannot read recent searches', error)
    return []
  }
}

export function saveSearches(recent: string[]) {
  try { preferenceStorage.setItem(key, JSON.stringify(recent)) }
  catch (error) { console.warn('Cannot save recent searches', error) }
}

export async function selectChart({ state, dispatch }: ChartWorkspaceContextValue, symbol: string, timeframe?: Timeframe) {
  if (!canChangeSession()) throw Error('Clear open risk or finish the locked replay first.')
  const paneId = state.activePaneId
  const snapshot = replayEngine.getSnapshot()
  if ((snapshot.activeSymbol ?? snapshot.symbol)?.symbol !== symbol) {
    if (snapshot.replayMode === 'inactive') await replayEngine.selectSymbol(symbol)
    await replayEngine.setChartViewSymbol(paneId, symbol)
    const now = replayEngine.getSnapshot()
    if (now.activeViewId !== paneId || (now.activeSymbol ?? now.symbol)?.symbol !== symbol) throw Error('Chart could not switch symbols.')
    dispatch({ type: 'set-pane-symbol', paneId, symbol })
  }
  if (timeframe) dispatch({ type: 'set-pane-timeframe', paneId, timeframe })
}

export function applyStudy(study: IndicatorDescriptor, period: number, viewId: string) {
  const field = study.inputs.find(f => f.key === 'p1')
  if (!field || period < Math.max(1, field.min ?? 1) || period > (field.max ?? 10000)) throw Error('Choose a valid period.')
  replayEngine.addIndicator(study, viewId)
  const item = replayEngine.getSnapshot().indicatorsByView[viewId]?.find(i => i.scriptId === study.id)
  if (!item) throw Error('Study unavailable on this chart.')
  const inputs = editStudyValue(study, item.inputs, field, period)
  for (const input of study.inputs) if (input.presetValues && input.key !== field.key) inputs[input.key] = 0
  replayEngine.updateIndicatorInputs(item.id, inputs, viewId)
}

async function recentSource(requireTrades: boolean) {
  const sessions = await fetchSessions({ summary: true })
  const last = sessions.filter(s => s.kind === 'replay' && !s.sealed && (!requireTrades || s.tradeCount !== 0))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
  if (!last) throw Error(requireTrades ? 'No saved trades to review.' : 'No saved replay sessions.')
  return last
}

function assertVisible(sessionId: string | null, owner: string | null) {
  const { privacy, hideBalance, hideResults, hideWinRate } = station()
  if (replayEngine.getSnapshot().sessionId !== sessionId || useUiStore.getState().blindReplay || privacy !== 'full' ||
    hideBalance || hideResults || hideWinRate || (owner && useSealedSessions.getState().has(owner))) throw Error('Review unavailable.')
}

export async function journalToday() {
  const { sessionId, replayMode, cursorTs } = replayEngine.getSnapshot()
  if (!sessionId && replayMode === 'active') throw Error('Save this replay before opening the daily journal.')
  const owner = sessionId ?? (await recentSource(false)).id
  assertVisible(sessionId, owner)
  if (replayEngine.hasTradingRisk()) throw Error('Close open risk before leaving replay.')
  const day = sessionDateValue(cursorTs || Date.now() / 1000, 'UTC')
  await navigate('/research?' + new URLSearchParams({ journal: '1', session: owner, day }))
}

export async function reviewLast() {
  const { sessionId, sessionName, journal, fill, replayMode } = replayEngine.getSnapshot()
  if (!sessionId && replayMode === 'inactive') {
    const last = await recentSource(true)
    assertVisible(sessionId, last.id)
    if (replayEngine.getSnapshot().replayMode !== replayMode) throw Error('Replay changed. Try again.')
    // Review loads this journal once, ordered newest first.
    useUiStore.getState().openReview({ id: last.id, type: 'session', title: replaySessionDisplayName(last) })
    return
  }
  assertVisible(sessionId, sessionId)
  const lastTrade = (journal ?? fill?.trades)?.at(-1)
  if (!lastTrade) throw Error('No closed trades to review.')
  replayEngine.pause()
  if (!sessionId) { window.dispatchEvent(new Event('mr:journal')); return }
  useUiStore.getState().openReview({ id: sessionId, title: sessionName ?? 'Replay', type: 'session' }, lastTrade.id)
}
