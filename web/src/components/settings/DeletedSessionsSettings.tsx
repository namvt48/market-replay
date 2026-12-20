import { ArchiveRestore, RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fetchDeletedSessions, permanentlyDeleteSession, restoreSession } from '../../api/client'
import type { ReplaySession } from '../../api/types'
import { intervalLabel } from '../../replay/timeframe-preferences'
import { replaySessionDisplayName } from '../../sources/source-name'
import { money } from '../sessions/session-library'

const dateTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })

interface SessionRowProps {
  session: ReplaySession
  locked: boolean
  confirm: boolean
  ask: (id: string | null) => void
  act: (action: () => Promise<void>) => void
}

function SessionRow({ session, locked, confirm, ask, act }: SessionRowProps) {
  const name = replaySessionDisplayName(session)
  return <tr className="hover:bg-surface-2">
    <td className="py-3 pr-3"><p className="max-w-48 truncate font-semibold" title={name}>{name}</p><span className="text-ui-meta text-muted">{session.id.slice(0, 10)}</span></td>
    <td className="px-2 py-3 text-muted">{dateTime.format(session.startTs * 1000)}<br />{dateTime.format(session.cursorTs * 1000)}</td>
    <td className="px-2 py-3">{session.symbol} <span className="text-muted">{intervalLabel(session.tf)}</span></td>
    <td className="px-2 py-3 text-right font-mono">{session.sealed ? 'Sealed' : money.format(session.equityCents / 100)}</td>
    <td className="px-2 py-3 text-muted">{session.deletedAt ? dateTime.format(session.deletedAt * 1000) : '—'}</td>
    <td className="py-3 pl-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {confirm ? <>
          <span className="w-full text-right text-ui-meta text-loss-bright">Delete permanently?</span>
          <button type="button" disabled={locked} onClick={() => ask(null)} className="secondary-button">Cancel</button>
          <button type="button" disabled={locked} className="secondary-button text-loss-bright" aria-label={'Confirm permanent deletion of ' + name}
            onClick={() => act(() => permanentlyDeleteSession(session.id))}>Confirm</button>
        </> : <>
          <button type="button" disabled={locked} onClick={() => act(() => restoreSession(session.id))} className="secondary-button"><ArchiveRestore size={14} />Restore</button>
          <button type="button" disabled={locked || session.sealed || !!session.studyPhase} onClick={() => ask(session.id)}
            className="tool-button hover:text-loss-bright" aria-label={'Permanently delete ' + name} title="Delete permanently"><Trash2 size={16} /></button>
        </>}
      </div>
    </td>
  </tr>
}

export function DeletedSessionsSettings() {
  const [sessions, setSessions] = useState<ReplaySession[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirm, ask] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    setLoading(true)
    ask(null)
    setError(null)
    try { setSessions(await fetchDeletedSessions()) }
    catch { setError('Deleted sessions could not be loaded. Check storage and refresh.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  async function act(action: () => Promise<void>) {
    setBusy(true)
    ask(null)
    try { await action(); await refresh() }
    catch { setError('The session action failed. Refresh the archive to check its status.') }
    finally { setBusy(false) }
  }
  return <section className="p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="deleted-sessions-title" className="text-ui-section font-semibold">Deleted sessions</h2>
      <button type="button" onClick={() => void refresh()} disabled={loading || busy} className="secondary-button"><RefreshCw size={14} />Refresh</button>
    </div>
    <p className="mt-1 text-ui-body text-muted">Restore archived sessions with their history. Permanent deletion cannot be undone.</p>
    {error ? <p role="alert" className="mt-6 text-ui-body text-loss-bright">{error}</p>
      : loading ? <p role="status" className="mt-6 text-ui-body text-muted">Loading deleted sessions…</p>
      : !sessions.length ? <div className="mt-6 border-t border-line py-12 text-center"><h3 className="text-ui-title font-medium">Archive is empty</h3>
        <p className="mt-1 text-ui-body text-muted">Sessions you delete will appear here.</p></div>
      : <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[46rem] text-left text-ui-table" aria-busy={busy}>
          <thead className="h-(--ui-row) border-y border-line text-ui-meta text-muted"><tr>
            <th>Session</th><th className="px-2">Period</th><th className="px-2">Market</th><th className="px-2 text-right">Balance</th><th className="px-2">Deleted</th><th className="text-right">Actions</th>
          </tr></thead>
          <tbody className="divide-y divide-line">{sessions.map(session => <SessionRow key={session.id} session={session}
            locked={busy} confirm={confirm === session.id} ask={ask} act={act} />)}</tbody>
        </table>
      </div>}
  </section>
}
