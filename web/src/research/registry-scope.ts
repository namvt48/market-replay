import { useEvalStore } from '../store/eval-store'
import { useUiStore } from '../store/ui-store'
import { useSealedSessions } from '../components/sessions/session-library'
import { challengeRoute } from './challenge-guard'
import { comparisonSources, type ComparisonSource } from './comparison-data'
import { phases, type Catalog, type Experiment, type Phase } from './records'
import type { LabProps } from './workbench'

export function useAccess(lab: LabProps): string | undefined {
  const blind = useUiStore(s => s.blindReplay)
  const running = useEvalStore(s => s.phase === 'running')
  const sealed = useSealedSessions()
  if (blind || running || challengeRoute || lab.batches.some(({session: s}) => s.sealed || sealed.has(s.id) || s.kind === 'eval')) {
    return 'Research sample locked.'
  }
  if (lab.pins.some(p => p.phase === 'Holdout' && !lab.catalog.records.some(r => r.type === 'reveal' &&
    r.experimentId === p.experimentId && r.id === 'reveal-' + p.experimentId))) return 'Research sample locked.'
  if (lab.study && lab.catalog.assignments.some(p => p.experimentId === lab.study?.id && sealed.has(p.sessionId) &&
    !lab.catalog.sessions.some(s => s.id === p.sessionId && s.sealed))) return 'Refresh to apply the new session lock.'
  if (lab.all.some(r => r.rewoundAt)) return 'Switch to the active ledger to review this version.'
}

export function visibleSource(catalog: Catalog, study: Experiment, phase: Phase): ComparisonSource | undefined {
  if (phase === 'Holdout' && !catalog.records.some(r => r.type === 'reveal' && r.experimentId === study.id && r.id === 'reveal-' + study.id)) return
  const source = comparisonSources(catalog, phase, 'studies').find(s => s.id === study.id)
  if (!source || source.sessions.some(s => s.kind !== 'replay' || s.status === 'active' || useSealedSessions.getState().has(s.id))) return
  return source
}

export function ordered(catalog: Catalog, study: Experiment): boolean {
  let previous = -1
  const byId = new Map(catalog.sessions.map(s => [s.id, s]))
  for (const phase of phases) {
    const pins = catalog.assignments.filter(p => p.experimentId === study.id && p.phase === phase).sort((a,b) => a.startTs - b.startTs)
    for (const pin of pins) {
      const s = byId.get(pin.sessionId)
      if (!s || s.startTs !== pin.startTs || Math.floor(s.startTs / 86400) <= previous) return false
      previous = Math.floor(s.cursorTs / 86400)
    }
  }
  return true
}
