import { useMemo } from 'react'
import { useSealedSessions } from '../components/sessions/session-library'
import { useEvalStore } from '../store/eval-store'
import { useUiStore } from '../store/ui-store'
import { challengeRoute } from './challenge-guard'
import { reviewData } from './process-data'
import type { Catalog, Assignment } from './records'
import type { LabProps } from './workbench'

function lockedHoldout(pin: Assignment, records: Catalog['records']) {
  return pin.phase === 'Holdout' && !records.some(r => r.type === 'reveal' && r.experimentId === pin.experimentId)
}

export function useReviewLock({ batches, pins, catalog, phase }: LabProps) {
  const blind = useUiStore(s => s.blindReplay)
  const evaluating = useEvalStore(s => s.phase === 'running')
  const sealed = useSealedSessions()
  if (blind || challengeRoute || evaluating || batches.some(({ session: s }) => s.sealed || sealed.has(s.id)) ||
      pins.some(p => p.phase !== phase || lockedHoldout(p, catalog.records))) return 'Research sample locked.'
  if (batches.some(({ session: s }) => s.kind !== 'replay')) return 'Choose a saved replay session.'
  if (batches.some(({ session: s }) => s.status === 'active')) return 'Exit the replay session before reviewing trades.'
}

export function usePositionReview(lab: LabProps) {
  const locked = useReviewLock(lab)
  const { rows, all, plans, batches, catalog, phase } = lab
  return useMemo(() => {
    if (locked) return { error: locked }
    const data = reviewData({ rows, all, plans, batches, catalog, phase })
    if (data.rewound) return { error: 'Switch to the active ledger to review positions.' }
    if (!data.entries.length) return { error: 'Choose complete closed positions. Check the cursor, open exposure and filters on partial exits.' }
    return { ...data, error: undefined }
  }, [locked, rows, all, plans, batches, catalog, phase])
}
