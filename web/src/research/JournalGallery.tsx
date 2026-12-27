import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { fetchSymbols } from '../api/client'
import type { ReplaySession, SymbolMeta } from '../api/types'
import { pnlLabel } from '../components/review/review-format'
import type { ReviewDocument } from '../store/review-store'
import { JournalMedia } from './JournalMedia'
import { attempt, documentKey, exit, inspect, outcome, signedR, stamp } from './journal-data'
import type { Row } from './metrics'
import type { Batch } from './records'
import { tone } from './research-format'

interface Choice { rating: string; revealed: boolean }
export interface Practice {
  choices: ReadonlyMap<string, Choice>
  choose: (id: string, choice: Choice) => void
}
interface Props {
  rows: Row[]; docs: Record<string, ReviewDocument>; batches?: Batch[]
  timeline: boolean; practice?: Practice; initial?: string
}
interface TradeProps {
  row: Row; doc?: ReviewDocument; session?: ReplaySession
  symbols?: SymbolMeta[]; timeline: boolean; practice?: Practice
}

function Rate({ row, practice }: { row: Row; practice: Practice }): ReactElement {
  const key = attempt(row)
  const choice = practice.choices.get(key)
  if (choice?.revealed) return <div className="lab-row">
    <strong>Your rating: {choice.rating === 'Take' ? 'Take' : 'Skip trade'}</strong>
    <button onClick={() => practice.choose(key, { ...choice, revealed: false })}>Hide result</button>
  </div>
  return <div className="lab-row journal-rating" role="group" aria-label="Rate this setup">
    <span>Would you take this trade?</span>
    {['Take', 'Pass'].map(rating => <button key={rating} aria-pressed={choice?.rating === rating}
      onClick={() => practice.choose(key, { rating, revealed: false })}>{rating === 'Take' ? 'Take' : 'Skip trade'}</button>)}
    <button className="primary-button" disabled={!choice} onClick={() => choice && practice.choose(key, { ...choice, revealed: true })}>Reveal outcome</button>
  </div>
}

function Sequence({ row, revealed }: { row: Row; revealed: boolean }): ReactElement {
  const plan = row.plan
  return <ol aria-label="Decision timeline" className="journal-sequence">
    {plan && <li><time>{stamp(plan.cursorTs)}</time><strong>Plan · {plan.confidence}/5</strong>
      <p>{plan.thesis}</p>
      {plan.mood && <small>{plan.mood}</small>}
    </li>}
    <li><time>{stamp(row.entryTs)}</time><strong>{revealed ? 'Entry' : 'Entry decision'}</strong>
      {revealed && <p>{row.qty} × {row.entryPriceTicks} ticks</p>}
    </li>
    {revealed && <>
      {row.protectionAdjustments?.map((edit, i) => <li key={i}><time>{stamp(edit.ts)}</time>
        <strong>{exit[edit.role]} changed</strong> · {edit.priceTicks} ticks</li>)}
      <li><time>{stamp(row.exitTs)}</time><strong>Exit · {exit[row.exitReason]}</strong> · {row.exitPriceTicks} ticks
        {row.ambiguous && <p>Ambiguous intrabar path</p>}
      </li>
    </>}
  </ol>
}

function Trade({ row, doc, session, symbols, timeline, practice }: TradeProps): ReactElement {
  const revealed = !practice || !!practice.choices.get(attempt(row))?.revealed
  const ready = !session || session.kind === 'live' || row.entryTs <= session.cursorTs
  const result = revealed && <strong className={'journal-result ' + tone(row.realizedCents)}>
    {outcome(row)} · {signedR(row.rMultiple)} · {pnlLabel(row.realizedCents)}
  </strong>
  return <article className="journal-trade">
    <div>
      {ready ? <JournalMedia session={session} doc={doc} practice={!!practice} row={row} meta={symbols?.find(s => s.symbol === row.symbol)} pending={!symbols} />
        : <p>Entry beyond the replay cursor.</p>}
    </div>
    <div className="journal-caption">
      <div className="lab-row"><h3>{row.symbol} · {row.side === 'long' ? 'Long' : 'Short'}</h3>{result}</div>
      <div className="journal-setup">{row.plan?.setup ?? 'No linked setup'}</div>
      <small>{stamp(row.entryTs)} UTC{revealed && ' · ' + (doc?.grade ? 'Grade ' + doc.grade : 'Ungraded')}{!!row.rewoundAt && ' · Rewound'}</small>
      {timeline && <Sequence row={row} revealed={revealed} />}
      {practice ? <>
        <Rate row={row} practice={practice} />
        {revealed && !timeline && <Sequence row={row} revealed />}
      </> : !row.rewoundAt && <button onClick={() => inspect(row)}>Inspect</button>}
    </div>
  </article>
}

interface Filter { setup: string; grade: string; result: string }
const initialFilter: Filter = { setup: '', grade: '', result: '' }
interface FiltersProps { rows: Row[]; practice: boolean; filter: Filter; change: (filter: Filter) => void }
function GalleryFilters({ rows, practice, filter, change }: FiltersProps): ReactElement {
  const setups = useMemo(() => [...new Set(rows.map(t => t.plan?.setup ?? ''))].sort(), [rows])
  return <div className="lab-row journal-filters">
    <label><span className="sr-only">Setup</span><select value={filter.setup} onChange={e => change({ ...filter, setup: e.target.value })}>
      <option value="">All setups</option>
      {setups.map(setup => <option key={setup} value={':' + setup}>{setup || 'No linked setup'}</option>)}
    </select></label>
    {!practice && <>
      <label><span className="sr-only">Execution grade</span><select value={filter.grade} onChange={e => change({ ...filter, grade: e.target.value })}>
        <option value="">All grades</option>{['A', 'B', 'C', 'F', 'Ungraded'].map(g => <option key={g} value={g}>{g}</option>)}
      </select></label>
      <label><span className="sr-only">Trade outcome</span><select value={filter.result} onChange={e => change({ ...filter, result: e.target.value })}>
        <option value="">All outcomes</option><option>Win</option><option>Loss</option><option>Breakeven</option>
      </select></label>
    </>}
    {(filter.setup || filter.grade || filter.result) && <button onClick={() => change(initialFilter)}>Clear filters</button>}
  </div>
}

function useHistory(): { symbols?: SymbolMeta[]; error: boolean; retry: () => void } {
  const [symbols, setSymbols] = useState<SymbolMeta[]>()
  const [version, setVersion] = useState(0)
  const [error, setError] = useState(false)
  useEffect(() => {
    let live = true
    void fetchSymbols().then(value => { if (live) setSymbols(value) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [version])
  return { symbols, error, retry: () => { setError(false); setVersion(version + 1) } }
}

export function JournalGallery({ rows, docs, batches, timeline, practice, initial }: Props): ReactElement {
  const [filter, setFilter] = useState(initialFilter)
  const [offset, setOffset] = useState(() => initial ? Math.max(0, rows.findIndex(row => attempt(row) === initial)) : 0)
  const { symbols, error, retry } = useHistory()
  const sessions = useMemo(() => new Map(batches?.map(b => [b.session.id, b.session])), [batches])
  const hidden = !!practice
  const matches = useMemo(() => {
    if (!filter.setup && (hidden || (!filter.grade && !filter.result))) return rows
    return rows.filter(row => {
      if (filter.setup && filter.setup !== ':' + (row.plan?.setup ?? '')) return false
      if (hidden) return true
      if (filter.grade && ((row.rewoundAt ? undefined : docs[documentKey(row)]?.grade) ?? 'Ungraded') !== filter.grade) return false
      return !filter.result || filter.result === outcome(row)
    })
  }, [rows, docs, filter, hidden])
  const size = practice ? 1 : timeline ? 6 : 12
  const start = Math.max(0, Math.floor(Math.min(offset, matches.length - 1) / size) * size)
  const page = matches.slice(start, start + size)
  const unit = practice ? 'trade' : 'page'
  return <>
    <div className="lab-row journal-toolbar">
      <GalleryFilters rows={rows} filter={filter} practice={!!practice} change={value => { setFilter(value); setOffset(0) }} />
      {!!page.length && <div className="lab-row lab-actions">
        <small aria-live="polite">{start + 1}{page.length > 1 && '–' + (start + page.length)} of {matches.length}</small>
        <button aria-label={'Previous ' + unit} disabled={!start} onClick={() => setOffset(start - size)}><ChevronLeft size={16} /></button>
        <button aria-label={'Next ' + unit} disabled={start + size >= matches.length} onClick={() => setOffset(start + size)}><ChevronRight size={16} /></button>
      </div>}
    </div>
    {error && <p role="alert">Could not load chart sources. <button onClick={retry}>Retry</button></p>}
    {!page.length ? <p className="lab-empty">No trades match these filters.</p> : <div className={timeline || practice ? 'journal-timeline' : 'journal-gallery'}>
      {page.map(row => <Trade key={attempt(row)} row={row} doc={row.rewoundAt ? undefined : docs[documentKey(row)]} session={sessions.get(row.sessionId)}
        symbols={error ? [] : symbols} timeline={timeline} practice={practice} />)}
    </div>}
    <p>Times in UTC. Setups are inferred from earlier plans. Charts use local history; gaps are not filled.</p>
  </>
}
