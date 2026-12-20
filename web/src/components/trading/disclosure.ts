import { useReplaySelector } from '../../replay/use-replay'
import { useEvalStore } from '../../store/eval-store'
import { useUiStore } from '../../store/ui-store'
import { useStation } from '../../store/workstation'
import { useSealedSessions } from '../sessions/session-library'

export function useDisclosure() {
  const preferences = useStation()
  const blind = useUiStore(state => state.blindReplay)
  const { id, stopped } = useReplaySelector(s => ({ id: s.sessionId, stopped: s.sessionStatus === 'stopped' }))
  const sealed = useSealedSessions(ids => !!id && ids.has(id))
  const finished = useEvalStore(s => !!id && s.sessionId === id && (s.phase === 'failed' || s.phase === 'passed'))
  const evaluation = useEvalStore(s => s.phase === 'running' || finished ? s.sessionId ?? s.accountId : null)
  const ended = finished || stopped
  const privacy = blind || sealed ? 'hidden' : ended && preferences.privacy === 'hidden' ? 'full' : preferences.privacy
  const hideResults = privacy === 'hidden' || preferences.hideResults
  const hideBalance = hideResults || preferences.hideBalance || privacy !== 'full'
  const hideWinRate = hideResults || preferences.hideWinRate
  const message = sealed ? 'Holdout results sealed.' : blind ? 'Turn off Blind Replay to view session results.'
    : privacy === 'hidden' ? 'Results hidden until the session ends.' : hideResults ? 'Previous trade results hidden.' : null
  return { privacy, hideResults, hideBalance, hideWinRate, blind, sealed, evaluation, id, message,
    allowJournal: !hideResults && privacy === 'full' && !preferences.hideWinRate && !preferences.hideBalance }
}
