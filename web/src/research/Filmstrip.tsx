import { useMemo, useState } from 'react'
import { uiText } from '../locale/text'
import { keyOf, cash } from './ResearchTables'
import { TradeLinks } from './Similar'
import { PositionTimeline } from './Timeline'
import { stamp, signedR } from './journal-data'
import { usePositionReview } from './review-scope'
import { ReviewChart, useFilm } from './ReviewChart'
import type { Film, FilmRequest } from './film-data'
import type { Entry } from './process-data'
import type { LabProps } from './workbench'

export function Filmstrip(lab: LabProps) {
  const report = usePositionReview(lab)
  const [selected, choose] = useState('')
  const [requested] = useState(() => new URLSearchParams(location.search).get('film'))
  if (!('entries' in report)) return <p>{uiText(report.error)}</p>
  const { entries } = report
  const entry = entries.find(e => keyOf(e.row) === selected) ?? entries.find(e => e.fills.some(f => f.id === requested)) ?? entries.at(-1)!
  const { row } = entry
  return <>
    <div className="lab-row"><label>Position · UTC<select value={keyOf(row)} onChange={e => choose(e.target.value)}>
      {entries.map(({row:r}) => <option value={keyOf(r)} key={keyOf(r)}>{stamp(r.entryTs)} · {r.symbol} {r.side} · {r.plan?.setup ?? r.title}</option>)}
    </select></label><strong>{cash(row.realizedCents)} · {signedR(row.rMultiple)}</strong>
    <small>Fees {cash(row.feesCents)} · MAE {entry.fills.at(-1)!.maeTicks} · MFE {entry.fills.at(-1)!.mfeTicks} ticks</small></div>
    <Reconstruction key={keyOf(row)} entry={entry} lab={lab} />
    <TradeLinks rows={entry.fills} inspect={lab.inspect} />
    <small>{report.omitted} exits excluded by cursor, open position or partial selection.</small>
  </>
}

function Reconstruction({entry, lab}: {entry: Entry; lab: LabProps}) {
  const { row, fills } = entry
  const batch = lab.batches.find(b => b.session.id === row.sessionId)!
  const pin = lab.pins.find(p => p.sessionId === row.sessionId)
  const [minutes, setMinutes] = useState(5)
  const [compare, setCompare] = useState(false)
  const [retry, reload] = useState(0)
  const request = useMemo<FilmRequest | undefined>(() => {
    if (batch.changed) return
    const { id, symbol, startTs, cursorTs, kind, status, sealed } = batch.session
    return { session: { id, symbol, startTs, cursorTs, kind, status, sealed }, pin, symbol: row.symbol,
      event: { kind: 'trade', fills, afterMinutes: minutes } }
  }, [batch, pin, row, fills, minutes, retry])
  const film = useFilm(request)
  return <>
    <div className="lab-row"><label>After exit<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
      {[1,5,15,30,60].map(n => <option key={n} value={n}>{n} min</option>)}
    </select></label>
    <button aria-pressed={compare} onClick={() => setCompare(!compare)}>Compare saved screenshots</button></div>
    {compare && <PositionTimeline lab={lab} entry={entry} />}
    {batch.changed ? <p role="alert">Pinned data or costs changed. Reconstruction unavailable.</p>
      : film?.error ? <p role="alert">{film.error} <button onClick={() => reload(n => n+1)}>Retry</button></p>
      : film?.value ? <Scenes film={film.value} /> : <p role="status">Reconstructing trade…</p>}
    {row.ambiguous && <p className="lab-flag">Ambiguous fill path. The sequence inside a candle is unknown.</p>}
  </>
}

function Scenes({ film }: { film: Film }) {
  const [index, setIndex] = useState(0)
  const { scenes } = film, s = scenes[index], bar = s.bars.at(-1)!
  return <>
    <div className="lab-row" style={{flexWrap:'nowrap', overflowX:'auto', padding:4}} role="group" aria-label="Trade events">
      {scenes.map((scene,i) => <button key={i} aria-pressed={i===index} onClick={() => setIndex(i)}
        style={{display:'grid', flex:'0 0 166px', gap:2, textAlign:'left', justifyContent:'stretch'}}>
        <ReviewChart scene={scene} small />
        <strong>{i+1} · {uiText(scene.stage)}</strong><small>{stamp(scene.at).slice(11)} UTC</small>
      </button>)}
    </div>
    <div className="lab-row"><button disabled={!index} onClick={() => setIndex(index-1)}>Previous</button>
      <button disabled={index===scenes.length-1} onClick={() => setIndex(index+1)}>Next</button>
      <strong aria-live="polite">{uiText(s.stage)} · {stamp(s.at)} UTC</strong>
      {s.price != null && <span>{s.quantity && <>{s.quantity} × </>}{s.price} ticks</span>}
      {s.stop != null && <span className="text-loss-bright">Stop {s.stop}</span>}
      {s.target != null && <span className="text-profit-bright">Target {s.target}</span>}
    </div>
    <ReviewChart scene={s} />
    <small>{film.step}s · O {bar.openTicks} H {bar.highTicks} L {bar.lowTicks} C {bar.closeTicks} · V {bar.volume}
      {s.gap && ' · Gaps in history'}</small>
    <p>Native bars through each event, in ticks. Entry uses the recorded average. MAE and MFE mark the first observed match to the final exit’s rounded values, not exact intrabar times. Same-bar order is unknown.</p>
    {film.notes.map(note => <p key={note}>{uiText(note)}</p>)}
  </>
}
