import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { replayEngine } from '../replay/replay-engine'
import { captureActiveChart } from '../review/capture-chart'
import { uploadReviewImage } from '../review/image-sync'
import { dispositions, moods, type Playbook, saveRecord, loadCatalog, type Opportunity } from './records'
import './research.css'

interface Props { onClose: () => void }

export default function DecisionDialog({ onClose }: Props): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null)
  const [point] = useState(() => replayEngine.getSnapshot())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [study, setStudy] = useState('')
  const [books,setBooks] = useState<Playbook[]>([])
  const [bookId,setBookId] = useState('')
  const book = books.find(b=>b.id===bookId)
  const { sessionId, cursorTs, lastBar, fill, journal } = point
  useEffect(() => {
    const current = dialog.current!
    current.showModal()
    void loadCatalog().then(({ studies, assignments, playbooks }) => {
      setBooks(playbooks.filter(b=>b.status!=='Retired').reverse())
      const link = assignments.find(a => a.sessionId === sessionId)
      const rule = studies.find(s => s.id === link?.experimentId)
      if (rule && link) setStudy(rule.strategy + ' / ' + rule.version + ' · ' + link.phase + ' · ' + rule.entry)
    }, () => setError('Cannot load strategy rules.'))
    return () => current.close()
  }, [sessionId])
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const current = replayEngine.getSnapshot()
    if (!sessionId || !lastBar || !fill || current.cursorTs !== cursorTs || current.sessionId !== sessionId || current.fill !== fill || current.playing) {
      setError('Replay changed. Pause and open a new decision.'); return
    }
    const disposition = data.get('disposition') as Opportunity['disposition']
    if (disposition === 'Planned' && (fill.position || fill.orders.length)) {
      setError('Log a plan before placing orders, with a flat position.'); return
    }
    setBusy(true)
    try {
      const side = data.get('side') as Opportunity['side']
      const entry = Number(data.get('entryTicks'))
      const direction = side === 'long' ? 1 : -1
      const policy = data.has('policy') ? {entryTicks:entry, stopTicks:entry-direction*Number(data.get('stopDistance')),
        targetTicks:entry+direction*Number(data.get('targetDistance')), qty:Number(data.get('qty')),
        expiresTs:cursorTs + Number(data.get('expiry'))*60 } : undefined
      const captured = data.has('capture') ? await uploadReviewImage(sessionId, await captureActiveChart()) : undefined
      await saveRecord({ id: crypto.randomUUID(), type: 'opportunity', updatedAt: Date.now(), sessionId, cursorTs,
        mood:data.get('mood')==='unspecified'?undefined:String(data.get('mood')) as Opportunity['mood'], playbookId:book?.id, checks:book?.rules.map((_,i)=>data.has('rule-'+i)),
        side, policy, setup: String(data.get('setup')), thesis: String(data.get('thesis')),
        disposition, riskCents: Math.round(Number(data.get('risk')) * 100), confidence: Number(data.get('confidence')),
        symbol: fill.config.symbol, priorTrades: journal?.length ?? 0, priorNetCents: journal?.reduce((n, t) => n + t.realizedCents, 0) ?? 0,
        bar: lastBar, closeTicks: lastBar.closeTicks, cost: fill.config, captured })
      onClose()
    } catch (err) { setBusy(false); setError(err instanceof Error ? err.message : 'Could not save this decision.') }
  }
  return createPortal(<dialog ref={dialog} aria-labelledby="decision-title" className="lab decision" onCancel={e => { e.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={submit}>
      <header><h2 id="decision-title">Log decision · {fill?.config.symbol}</h2><button type="button" disabled={busy} onClick={onClose}>Cancel</button></header>
      {study && <p>{study}</p>}
      <div className="lab-grid">
        <label>Decision<select name="disposition">{dispositions.map(d => <option key={d}>{d}</option>)}</select></label>
        <label>Direction<select name="side"><option value="long">Long</option><option value="short">Short</option></select></label>
        <label>Playbook<select value={bookId} onChange={e=>setBookId(e.target.value)}><option value="">Free entry</option>{books.map(b=><option key={b.id} value={b.id}>{b.strategy} / {b.setup} · {b.version}</option>)}</select></label>
        <label>Mindset<select name="mood" defaultValue="unspecified"><option disabled value="">Select state</option>{moods.map(m=><option key={m}>{m}</option>)}<option value="unspecified">Not recorded</option></select></label>
        <label>Setup<input key={bookId} name="setup" readOnly={!!book} defaultValue={book?.setup} required maxLength={4000} /></label>
        <label>Confidence · 1–5<input type="number" min="1" max="5" name="confidence" defaultValue="3" required /></label>
        <label>Risk · USD<input type="number" name="risk" step="0.01" min="0.01" max="100000000" required /></label>
      </div>
      {book && <fieldset key={book.id}><legend>{book.strategy} · {book.version}</legend><p>Entry: {book.entry} · Avoid: {book.exclusions}</p><p>Invalidation: {book.invalidation} · Exit: {book.exit}</p>{book.rules.map((rule,i)=><label className="lab-row" key={i}><input type="checkbox" name={'rule-'+i}/>{rule}</label>)}<small>Unchecked rules count as deviations. Saving never submits an order.</small></fieldset>}
      {fill?.config.executionModel ? <p>Dynamic execution is recorded with this decision. Static shadow analysis is unavailable.</p>
        : <details><summary>Shadow trade · entry, protection and time limit</summary>
        <label className="lab-row"><input name="policy" type="checkbox" defaultChecked />Record policy for shadow analysis</label>
        <div className="lab-grid">
          <label>Entry · absolute ticks<input required name="entryTicks" type="number" defaultValue={lastBar?.closeTicks} /></label>
          <label>Stop distance · ticks<input required min="1" max="1000000" name="stopDistance" type="number" defaultValue={20} /></label>
          <label>Target distance · ticks<input required min="1" max="1000000" name="targetDistance" type="number" defaultValue={40} /></label>
          <label>Contracts<input required min="1" max={fill?.config.maxContracts ?? 100} name="qty" type="number" defaultValue={point.qty} /></label>
          <label>Expires in minutes<input required min="1" max="1440" name="expiry" type="number" defaultValue={60} /></label>
        </div><p>The stop and target follow the selected direction. This does not place an order.</p>
      </details>}
      <label>Thesis and invalidation<textarea name="thesis" rows={3} required maxLength={4000} /></label>
      <label className="lab-row"><input name="capture" type="checkbox" defaultChecked />Capture chart now</label>
      <p>Saved at this replay bar. Decisions cannot be edited or removed by rewind.</p>
      {error && <p role="alert">{error}</p>}
      <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save decision'}</button>
    </form>
  </dialog>, document.body)
}
