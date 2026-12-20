import { useMemo, useState, type SubmitEvent } from 'react'
import { uiText } from '../locale/text'
import { stamp, signedR } from './journal-data'
import { cash } from './ResearchTables'
import { ReviewChart, useFilm } from './ReviewChart'
import { TradeLinks } from './Similar'
import { useReviewLock } from './review-scope'
import { reviewData } from './process-data'
import { compareDecision, decisionSchema, saveAnswer, schedule, type Card, type Progress } from './practice-schedule'
import type { FilmRequest } from './film-data'
import type { LabProps } from './workbench'

export function PracticeQueue(lab: LabProps) {
  const lock = useReviewLock(lab)
  if (lock || lab.all.some(t => t.rewoundAt)) return <p>{uiText(lock ?? 'Switch to the active ledger to practice.')}</p>
  return <Queue key={JSON.stringify(lab.batches.map(b => [b.session.id,b.session.cursorTs]))} lab={lab} />
}

function Queue({ lab }: { lab: LabProps }) {
  const [version, refresh] = useState(0)
  const [progress, advance] = useState(0)
  const { catalog, plans, batches } = lab
  const queue = useMemo(() => {
    const cursors = new Map(batches.map(b => [b.session.id, b.session.cursorTs]))
    return schedule(catalog, plans.filter(p => p.cursorTs <= (cursors.get(p.sessionId) ?? -1)))
  }, [catalog, plans, batches, version])
  const card = queue.due[0]
  function next() { advance(n => n+1); refresh(n => n+1) }
  return <>
    <div className="lab-row"><h2>Setup practice</h2><span>{queue.due.length} due in this source</span>
      <button className="lab-actions" onClick={() => { advance(0); refresh(n => n+1) }}>Refresh queue</button></div>
    {queue.error ? <p role="alert">{uiText(queue.error)}</p> : !card ? <>
      {queue.next ? <p>Up to date. Next review: {stamp(queue.next / 1000)} UTC</p>
        : <p>Log a decision on the chart, then exit the replay. Rule violation records have no clear take or pass choice and are excluded.</p>}
      <a href="/home">Research home</a></> : progress >= 10 ? <p>Ten reviews complete. Refresh the queue to start another round.</p>
      : <Practice key={card.plan.id} card={card} lab={lab} next={next} />}
    <details><summary>How scheduling works</summary>
      <p>Match the original choice, direction and all recorded levels exactly. Skipped, missed and invalidated decisions count as passes. Missing levels do not count. Agreement measures recall, not whether a trade was wise.</p>
      <p>Differences return in ten minutes. Matches return after 1, 3, 7, 14, 30 or 60 days, divided by one plus previous misses, with a one-day minimum. Progress and the latest answer stay in this browser.</p>
    </details>
  </>
}

interface Question { card: Card; lab: LabProps; next: () => void }
function Practice({ card, lab, next }: Question) {
  const { plan } = card
  const batch = lab.batches.find(b => b.session.id === plan.sessionId)!
  const pin = lab.pins.find(p => p.sessionId === plan.sessionId)
  const [result, setResult] = useState<Progress>()
  const [error, setError] = useState('')
  const input = useMemo<FilmRequest | undefined>(() => {
    if (batch.changed) return
    const { id, symbol, startTs, kind, status, sealed } = batch.session
    return { session: { id, symbol, startTs, cursorTs: plan.cursorTs, kind, status, sealed }, pin, symbol: plan.symbol,
      event: { kind: 'decision', at: plan.cursorTs, bar: { ...plan.bar, closeTicks: plan.closeTicks } } }
  }, [batch, pin, plan])
  const film = useFilm(input)
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const value = (key: string) => data.get(key) ? Number(data.get(key)) : NaN
    const parsed = decisionSchema.safeParse({ choice: data.get('choice'), side: data.get('side'),
      entry: value('entry'), stop: value('stop'), target: value('target') })
    if (!parsed.success) { setError('Choose a decision and direction, then enter three whole tick levels.'); return }
    try { setResult(saveAnswer(card, parsed.data)) }
    catch (cause) { setError(String(cause)) }
  }
  return <>
    <strong>{plan.symbol} · {stamp(plan.bar.ts)} UTC</strong>
    {film?.value ? <><ReviewChart scene={film.value.scenes[0]} />
      <small>{film.value.step}s{film.value.scenes[0].gap && ' · Gaps in history'}</small></>
      : !input || film?.error ? <p role="alert">{film?.error ?? 'Source changed.'} Only the saved decision bar is shown.</p>
        : <p role="status">Reading decision bars…</p>}
    <p>Absolute ticks · O {plan.bar.openTicks} H {plan.bar.highTicks} L {plan.bar.lowTicks} C {plan.closeTicks} · V {plan.bar.volume}</p>
    {result ? <Comparison card={card} lab={lab} result={result} next={next} /> : <form onSubmit={submit}>
      <p>Even if you pass, mark the setup you would evaluate. This does not place orders.</p>
      <div className="lab-grid"><label>Decision<select name="choice" required defaultValue=""><option value="" disabled>Choose</option><option value="Take">Take</option><option value="Pass">Pass</option></select></label>
        <label>Direction<select name="side" required defaultValue=""><option value="" disabled>Choose</option><option value="long">Long</option><option value="short">Short</option></select></label>
        <label>Entry · ticks<input type="number" required name="entry" /></label>
        <label>Invalidation · ticks<input type="number" required name="stop" /></label>
        <label>Target · ticks<input type="number" required name="target" /></label></div>
      {error && <p role="alert">{uiText(error)}</p>}<button className="primary-button">Save and compare</button>
    </form>}
  </>
}

function Comparison({ lab, card, result, next }: Question & { result: Progress }) {
  const { plan } = card
  const data = useMemo(() => reviewData({ ...lab, rows: lab.all }), [lab])
  const linked = data.entries.filter(e => e.row.plan?.id === plan.id)
  const entry = linked.length === 1 ? linked[0] : undefined
  const rewound = lab.batches.some(b => b.session.id === plan.sessionId && (b.session.rewound || b.rewound.length))
  return <>
    <h3>{plan.setup} · {uiText(plan.disposition)}</h3><p>{plan.thesis}</p>
    <div className="lab-table"><table aria-label="Practice comparison"><thead><tr><th>Field</th><th>Your decision</th><th>Original</th><th>Match</th></tr></thead>
      <tbody>{compareDecision(plan, result.answer).map(c => <tr key={c.field}><td>{uiText(c.field)}</td><td>{uiText(c.yours)}</td>
        <td>{uiText(c.original ?? 'Not recorded')}</td><td>{c.same === undefined ? '—' : c.same ? 'Yes' : 'No'}</td></tr>)}</tbody>
    </table></div>
    {rewound ? <p>Replay rewound. The original outcome cannot be linked reliably.</p>
      : linked.length > 1 ? <p>Multiple entries match this plan. No unique outcome can be assigned.</p>
      : entry ? <><p>Inferred actual position · {cash(entry.row.realizedCents)} net · {signedR(entry.row.rMultiple)} · fees {cash(entry.row.feesCents)}</p>
        <TradeLinks rows={entry.fills} inspect={lab.inspect} /></> : <p>No complete linked position in this sample. No P&amp;L assumed.</p>}
    <p role="status">{result.matched ? 'Matched' : 'Different decision'} · {result.misses} misses / {result.attempts} reviews · Next review: {stamp(result.due/1000)} UTC</p>
    <button className="primary-button" onClick={next}>Next setup</button>
  </>
}
