import { useEffect, useState } from 'react'
import { fetchSessions } from '../../api/client'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { ReplaySessionDialog } from '../sessions/ReplaySessionDialog'
import { canChangeSession, createReplay } from '../sessions/copy-session'
import { useSealedSessions } from '../sessions/session-library'

export function ReplayLaunch() {
  const [query] = useState(() => new URLSearchParams(location.search))
  const [message, setMessage] = useState('')
  const [creating, setCreating] = useState(false)
  const ready = useReplaySelector(s => s.status === 'ready')
  const { state } = useChartWorkspace()
  useEffect(() => {
    if (!ready || (!query.has('resume') && !query.has('newReplay'))) return
    let cancelled = false
    async function enter() {
      await replayEngine.restoreHomeWorkspace()
      if (cancelled) return
      const id = query.get('resume')
      const sessions = id ? await fetchSessions({ summary: true }) : []
      if (cancelled) return
      const url = new URL(location.href)
      for (const key of ['newReplay','resume']) { url.searchParams.delete(key); query.delete(key) }
      history.replaceState(history.state, '', url)
      const current = replayEngine.getSnapshot()
      if (id && current.sessionId === id) return
      if (!canChangeSession() || current.sessionId || (current.replayMode === 'active' && current.journal?.length)) {
        throw Error('Finish or save the current replay before switching.')
      }
      if (!id) { setCreating(true); return }
      const session = sessions.find(s => s.id === id && s.kind === 'replay')
      if (!session || session.sealed || session.status === 'stopped') throw Error('This replay cannot be resumed.')
      useSealedSessions.setState(new Set(sessions.filter(s => s.sealed).map(s => s.id)), true)
      await replayEngine.resumeSession(session)
      const next = replayEngine.getSnapshot()
      if (next.sessionId !== id) throw Error(next.error ?? 'Could not open replay.')
    }
    void enter().catch(error => setMessage(String(error)))
    return () => { cancelled = true }
  }, [query, ready])
  if (message) return <div role="alert" className="fixed inset-x-4 top-24 z-50 mx-auto w-fit rounded-panel border border-line bg-surface-1 p-3 text-ui-body">
    {message} <button className="secondary-button" onClick={() => setMessage('')}>Dismiss</button></div>
  if (!creating) return null
  return <ReplaySessionDialog mode="new" timezone={state.timezone} onClose={() => setCreating(false)}
    onSubmit={async (name, ts) => { if (!ts) throw Error('Missing start time'); await createReplay(name, ts) }} />
}
