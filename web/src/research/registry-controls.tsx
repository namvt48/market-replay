import { navigate } from '../workspace-route'
import { useState, type FormEvent, type ReactElement, type ReactNode } from 'react'
import { append, toolLink, type AuditEvent, type Entry } from './registry-history'
import type { Experiment, Phase } from './records'

export interface Scope { study: Experiment; phase: Phase; entries: Entry[] }
interface Form extends Scope {
  label: string
  children: ReactNode
  build: (data: FormData) => AuditEvent
}

export function RecordForm({ study, phase, entries, label, children, build }: Form): ReactElement {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const event = build(new FormData(e.currentTarget))
      await append(study.id, entries, event)
      const tool = event.type === 'lock' || event.type === 'move' ? 'Edge decay' : 'Experiment registry'
      await navigate(toolLink(study.id, phase, tool), true)
    } catch (err) { setError(String(err)); setBusy(false) }
  }
  return <form onSubmit={submit}>
    <div className="lab-grid">{children}</div>
    {error && <p role="alert">{error} Refresh if another tab saved first.</p>}
    <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : label}</button>
  </form>
}
