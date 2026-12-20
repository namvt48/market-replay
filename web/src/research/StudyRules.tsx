import { useState, type FormEvent, type ReactElement } from 'react'
import { useResearchDefaults } from '../store/research-defaults'
import { enroll, phases, saveRecord, type Catalog, type Experiment, type Phase } from './records'
import { replaySessionDisplayName } from '../sources/source-name'

interface Reload { onSaved: (id: string, phase?: Phase) => void }

const textFields = [['hypothesis', 'Hypothesis'], ['entry', 'Entry rule'], ['invalidation', 'Invalidation / stop'], ['exit', 'Exit rule'], ['exclusions', 'Exclusions']] as const

export function NewStudy({ previous, onSaved }: Reload & { previous?: Experiment }): ReactElement {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const defaults = useResearchDefaults()
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const id = crypto.randomUUID()
    setBusy(true)
    try {
      const field = (key: string) => String(data.get(key)).trim()
      await saveRecord({ id, updatedAt: Date.now(), type: 'experiment', strategy: field('strategy'), version: field('version'),
        hypothesis: field('hypothesis'), entry: field('entry'), invalidation: field('invalidation'), exit: field('exit'), exclusions: field('exclusions'),
        minDays: Number(data.get('minDays')), minR: Number(data.get('minR')), maxDrawdownCents: Math.round(Number(data.get('drawdown')) * 100) })
      onSaved(id)
    } catch (err) { setBusy(false); setError(String(err)) }
  }
  return <form className="lab-study" onSubmit={submit}>
    <h2>{previous ? 'New version' : 'New strategy'}</h2>
    <p>Set rules and thresholds before selecting sessions. Saving locks this version; a change starts a separate sample.</p>
    <div className="lab-grid">
      <label>Strategy<input required name="strategy" maxLength={100} defaultValue={previous?.strategy} /></label>
      <label>Version<input required name="version" maxLength={32} placeholder="v1" /></label>
      <label>Minimum active days<input required name="minDays" type="number" min={2} defaultValue={previous?.minDays ?? defaults.minDays} /></label>
      <label>Net expectancy above · R<input required name="minR" type="number" step="0.01" min="0" defaultValue={previous?.minR ?? defaults.minR} /></label>
      <label>Max closed drawdown · USD<input required name="drawdown" type="number" min="0.01" step="0.01" defaultValue={previous && previous.maxDrawdownCents / 100} /></label>
      {textFields.map(([key, label]) => <label key={key} className={key === 'hypothesis' ? 'wide' : ''}>{label}<textarea rows={2} name={key} required maxLength={4000} defaultValue={previous?.[key]} /></label>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="primary-button" disabled={busy}>Lock version</button>
  </form>
}

export function RuleSheet({ study, catalog, onSaved }: Reload & { study: Experiment; catalog: Catalog }): ReactElement {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const assigned = new Set(catalog.assignments.map(a => a.sessionId))
  const available = catalog.sessions.filter(s => !assigned.has(s.id) && s.kind === 'replay')
  const sealed = catalog.records.some(r => r.type === 'reveal' && r.experimentId === study.id)
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const session = available.find(s => s.id === data.get('session'))
    if (!session) return
    setBusy(true)
    try {
      await enroll(session, study, data.get('phase') as Phase)
      onSaved(study.id, data.get('phase') as Phase)
    } catch (err) { setBusy(false); setError(String(err)) }
  }
  return <details className="lab-rules"><summary>Rules and enrollment</summary>
      <h2>{study.hypothesis}</h2>
      <p>Locked {new Date(study.updatedAt).toISOString().slice(0, 10)} · Net expectancy &gt; {study.minR}R · At least {study.minDays} days · Max drawdown ${study.maxDrawdownCents / 100}</p>
      {textFields.slice(1).map(([key, label]) => <p key={key}><strong className="text-ink">{label}:</strong> {study[key]}</p>)}
      <p>Each session belongs to one version. Enroll an untouched saved replay for validation, holdout or forward. Historical sessions belong in Discovery. Grades and notes are retrospective.</p>
      {!available.length ? <p>No unassigned replay. <a href="/">Create a named session on the chart</a></p> : <form className="lab-row" onSubmit={submit}>
        <label>Unassigned session<select name="session">{available.map(s => <option key={s.id} value={s.id}>{replaySessionDisplayName(s)} · {s.symbol} · {s.tradeCount} trades</option>)}</select></label>
        <label>Phase<select name="phase" defaultValue={sealed ? 'Forward' : 'Discovery'}>{phases.map(p => <option key={p} disabled={sealed && p !== 'Forward'}>{p}</option>)}</select></label>
        <button disabled={busy} className="primary-button">{busy ? 'Pinning…' : 'Pin session'}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
  </details>
}
