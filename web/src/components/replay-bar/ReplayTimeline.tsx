import { useEffect, useMemo, useState, useSyncExternalStore, type SubmitEvent } from 'react'
import { z } from 'zod'
import { fetchEconWeek } from '../../api/client'
import { uiText } from '../../locale/text'
import { replayEngine } from '../../replay/replay-engine'
import { sessionDateValue } from '../../replay/session-date'
import { useReplaySelector } from '../../replay/use-replay'
import { challengeRoute } from '../../research/challenge-guard'
import { isEvalActive } from '../../store/eval-store'
import { preferenceStorage } from '../../store/preference-sync'
import { useUiStore } from '../../store/ui-store'
import { useSealedSessions } from '../sessions/session-library'
import { useDisclosure } from '../trading/disclosure'
import { dayBounds, kinds, ledgerEvents, newsEvents, visibleEvents, zone, type HistoryResponse, type TimelineEvent } from './timeline-events'
import { TimelinePreview } from './TimelinePreview'
import './replay-controller.css'

const clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const time = (ts: number) => clock.format(ts * 1000)
const bookmarks = z.array(z.object({ id: z.string().max(64), at: z.number().int().positive(), kind: z.literal('Bookmark'),
  symbol: z.string().min(1), label: z.literal('Bookmark'), detail: z.string().max(120) }))

interface Point { session: string | null; cursor: number; start: number; symbol: string }
interface Range { from: number; to: number; cursor: number }
interface Selection { at: number; id?: string }
interface TrackProps extends Range { items: TimelineEvent[]; chosen: Selection; select: (value: Selection) => void }

function useHistory({ session, cursor }: Point) {
  const [revision, setRevision] = useState(0)
  const [history, setHistory] = useState<HistoryResponse>()
  const refresh = () => setRevision(n => n + 1)
  useEffect(() => {
    if (!session) return
    window.addEventListener('replay:frames-saved', refresh)
    return () => window.removeEventListener('replay:frames-saved', refresh)
  }, [session])
  useEffect(() => {
    if (!session) return
    let worker: Worker
    const fail = () => setHistory({ blocked: true, warning: 'Cannot verify session access. Refresh to retry.', events: [] })
    const timeout = window.setTimeout(() => { stop(); fail() }, 15000)
    function stop() { clearTimeout(timeout); worker?.terminate() }
    try {
      worker = new Worker(new URL('./timeline-worker.ts', import.meta.url), { type: 'module', name: 'replay-history' })
      worker.onmessage = ({ data }: MessageEvent<HistoryResponse>) => { stop(); setHistory(data) }
      worker.onerror = () => { stop(); fail() }
      worker.postMessage({ session, cursor })
    } catch { stop(); fail() }
    return stop
  }, [session, cursor, revision])
  return { history, refresh }
}

function useNews(from: number, cursor: number, revision: number) {
  const [result, setResult] = useState<HistoryResponse>()
  useEffect(() => {
    const request = new AbortController()
    setResult(undefined)
    void fetchEconWeek({ at: from, cursorTs: cursor, timeZone: zone }, request.signal).then(week => {
      if (!request.signal.aborted) setResult({ events: newsEvents(week.events, cursor) })
    }, () => {
      if (!request.signal.aborted) setResult({ warning: 'News unavailable. Refresh to retry.', events: [] })
    })
    return () => request.abort()
  }, [from, cursor, revision])
  return result
}

function readMarks(key: string | null) {
  try { return bookmarks.parse(JSON.parse(key && preferenceStorage.getItem(key) || '[]')) }
  catch { return null }
}

function useBookmarks(session: string | null) {
  const key = session && 'market-replay:bookmarks:v1:' + session
  const [marks, setMarks] = useState(() => readMarks(key))
  useEffect(() => {
    if (!key) return
    const reload = (event: StorageEvent) => { if (event.key === key) setMarks(readMarks(key)) }
    window.addEventListener('storage', reload)
    return () => window.removeEventListener('storage', reload)
  }, [key])
  const [error, setError] = useState('')
  function update(next: z.infer<typeof bookmarks>) {
    try {
      if (key) preferenceStorage.setItem(key, JSON.stringify(next))
      setMarks(next)
      setError('')
      return true
    } catch { setError('Could not save bookmarks on this device.'); return false }
  }
  return { marks, update, error: marks ? error : 'Could not read bookmarks on this device.' }
}

export function ReplayTimeline() {
  const { blind, sealed, evaluation, allowJournal, message } = useDisclosure()
  const point = useReplaySelector(s => ({ session: s.sessionId, start: s.replayStartTs, cursor: s.cursorTs,
    symbol: s.activeSymbol?.symbol ?? s.symbol?.symbol, playing: s.playing, mode: s.replayMode, status: s.status }))
  const locked = blind || sealed || evaluation || challengeRoute || !allowJournal || isEvalActive()
  const active = point.mode === 'active' && (point.status === 'ready' || point.status === 'buffering')
  useEffect(() => {
    if (!locked && active && point.playing) replayEngine.pause()
  }, [locked, active, point.playing])
  if (locked) return <p>{message ?? 'Timeline unavailable with current replay restrictions.'}</p>
  if (!active || !point.start || !point.cursor || !point.symbol) return <p>Start or resume a replay to inspect its timeline.</p>
  if (point.playing) return <p role="status">Pausing replay…</p>
  return <History key={JSON.stringify([point.session, point.start, point.cursor, point.symbol])} session={point.session}
    start={Math.min(point.start, point.cursor)} cursor={point.cursor} symbol={point.symbol} />
}

function History(point: Point) {
  const { history, refresh } = useHistory(point)
  if (point.session && !history) return <p role="status">Loading replay history…</p>
  if (history?.blocked) return <p role="alert">{uiText(history.warning ?? 'This replay is unavailable or sealed.')}
    <button type="button" className="secondary-button" onClick={refresh}>Refresh</button></p>
  return <Navigator {...point} history={history} refresh={refresh} />
}

interface NavigatorProps extends Point { history?: HistoryResponse; refresh: () => void }

function Navigator({ session, start, cursor, symbol, history, refresh }: NavigatorProps) {
  const [day, setDay] = useState(() => sessionDateValue(cursor, zone))
  const [revision, setRevision] = useState(0)
  const [selection, select] = useState<Selection>({ at: cursor })
  const [filter, setFilter] = useState('')
  const { marks, error, update } = useBookmarks(session)
  const { journal, position, fillSymbol } = useReplaySelector(s => ({ journal: s.journal, position: s.fill?.position,
    fillSymbol: s.fill?.config.symbol }))
  const risk = useSyncExternalStore(replayEngine.subscribe, () => replayEngine.hasTradingRisk())
  const ledger = useMemo(() => ledgerEvents(journal ?? [], position ?? null, fillSymbol ?? symbol), [journal, position, fillSymbol, symbol])
  const bounds = useMemo(() => dayBounds(day)!, [day])
  const from = Math.max(bounds.from, start), to = Math.min(bounds.to, cursor)
  const news = useNews(from, cursor, revision)
  const items = useMemo(() => visibleEvents(from, to, ledger, bounds.sessions, history?.events ?? [], marks ?? [], news?.events ?? []),
    [from, to, ledger, bounds, history, marks, news])
  const shown = filter ? items.filter(i => i.kind === filter) : items
  const event = items.find(i => i.id === selection.id)
  const selectedSymbol = event?.symbol ?? symbol
  function changeDay(value: string) {
    const next = dayBounds(value)
    if (!next || next.from > cursor || next.to < start) return
    setDay(value); select({ at: Math.min(cursor, next.to) })
  }
  function add(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    const detail = String(new FormData(e.currentTarget).get('note')).trim()
    if (!marks || !detail) return
    const id = crypto.randomUUID()
    if (update([...marks, { id, at: selection.at, kind: 'Bookmark', label: 'Bookmark', symbol: selectedSymbol, detail }])) {
      select({ id, at: selection.at }); setFilter(''); e.currentTarget.reset()
    }
  }
  return <div className="rt-navigator">
    <header><strong>Session timeline</strong><span>Paused · {time(cursor)} ET</span>
      <button type="button" className="secondary-button" onClick={() => { refresh(); setRevision(n => n + 1) }}>Refresh</button></header>
    <div className="rt-tools"><label>New York date <input type="date" className="field-input" value={day}
      min={sessionDateValue(start, zone)} max={sessionDateValue(cursor, zone)} onChange={e => changeDay(e.target.value)} /></label>
      <select aria-label="Filter events" className="field-input" value={filter} onChange={e => { setFilter(e.target.value); select({ at: selection.at }) }}>
        <option value="">All events</option>{kinds.map(k => <option key={k} value={k}>{uiText(k)}</option>)}
      </select>
      <button type="button" className="secondary-button" onClick={() => changeDay(sessionDateValue(cursor, zone))}>Current bar</button>
    </div>
    <Track from={from} to={to} cursor={cursor} items={shown} chosen={selection} select={select} />
    <Inspector items={shown} event={event} at={selection.at} symbol={selectedSymbol} session={session} risk={risk}
      loading={!news} select={select} add={marks ? add : null} remove={() => {
        if (event && marks && update(marks.filter(m => m.id !== event.id))) select({ at: event.at })
      }} />
    <p>Inspecting history does not rewind the ledger. NY open and close use regular weekday hours. Only released news is shown.</p>
    {[history?.warning, news?.warning, error].map(w => w && <p key={w} role="alert">{uiText(w)}</p>)}
  </div>
}

interface InspectorProps {
  items: TimelineEvent[]
  event?: TimelineEvent
  at: number
  symbol: string
  session: string | null
  risk: boolean
  loading: boolean
  select: (value: Selection) => void
  add: ((e: SubmitEvent<HTMLFormElement>) => void) | null
  remove: () => void
}

function Inspector({ items, event, at, symbol, session, risk, loading, select, add, remove }: InspectorProps) {
  return <div className="rt-detail">
    <div className="rt-list" role="group" aria-label="Timeline events">
      {!items.length && <p>{loading ? 'Loading news…' : 'No matching events through this bar.'}</p>}
      {items.map(i => <button type="button" key={i.id} onClick={() => select(i)} aria-pressed={event === i}>
        <time>{time(i.at)}</time><span data-kind={i.kind}>{uiText(i.kind)}</span><span>{i.symbol} {uiText(i.label)} {i.detail}</span>
      </button>)}
    </div>
    <section><div className="rt-tools"><strong>{time(at)} ET · {symbol}</strong>
      <button type="button" className="secondary-button" disabled={risk} title="Center the nearest loaded candle without changing replay time" onClick={() => focus(session, at)}>Focus chart</button></div>
      {risk && <p>Close positions and cancel working orders or tickets to move the chart.</p>}
      {event && <p>{uiText(event.label)} {event.detail}</p>}
      <TimelinePreview key={at + ':' + symbol} at={at} symbol={symbol} image={event?.image} />
      {add && <form className="rt-tools" onSubmit={add}><input name="note" className="field-input" required maxLength={120} aria-label="Bookmark note" placeholder="Bookmark note" />
        <button className="secondary-button" type="submit">Add bookmark</button>
        {event?.kind === 'Bookmark' && <button className="secondary-button" type="button" onClick={remove}>Remove bookmark</button>}
      </form>}
      <p>{session ? 'Bookmarks stay on this device. Recorded frames and decisions include prior attempts.' : 'Temporary bookmarks last until this timeline closes. Save the replay for persistent bookmarks, order frames and decisions.'}</p>
    </section>
  </div>
}

function focus(session: string | null, at: number) {
  const s = replayEngine.getSnapshot()
  if (s.sessionId !== session || s.replayMode !== 'active' || s.playing || at > s.cursorTs || replayEngine.hasTradingRisk() ||
      challengeRoute || isEvalActive() || useUiStore.getState().blindReplay || (session && useSealedSessions.getState().has(session))) return
  useUiStore.getState().setFollowLatest(false)
  replayEngine.focusTime(at)
  window.dispatchEvent(new Event('mr:close-tools'))
}

function Track({ from, to, cursor, items, chosen, select }: TrackProps) {
  const start = from, end = Math.max(from + 1, to)
  const offset = (at: number) => `${(at - start) * 100 / (end - start)}%`
  const current = items.findIndex(i => i.id === chosen.id)
  const before = current < 0 ? items.findLast(i => i.at < chosen.at) : items[current - 1]
  const after = current < 0 ? items.find(i => i.at >= chosen.at) : items[current + 1]
  return <div>
    <div className="rt-clock"><time>{time(start)}</time><time>{time(Math.floor((start + to) / 2))}</time><time>{time(to)}</time></div>
    <div className="rt-track">
      <input type="range" min={start} max={to} step="1" disabled={to === start} aria-label="Inspect replay time" value={chosen.at}
        aria-valuetext={time(chosen.at) + ' ET'} onChange={e => select({ at: e.target.valueAsNumber })} />
      <div className="rt-pins">{items.map(i => <button key={i.id} type="button" tabIndex={-1} title={time(i.at) + ' · ' + uiText(i.label)}
        aria-pressed={chosen.id === i.id} data-kind={i.kind} style={{ left: offset(i.at) }} onClick={() => select(i)} />)}
        <span className="rt-needle" style={{ left: offset(chosen.at) }} />
      </div>
    </div>
    <div className="rt-tools"><button type="button" className="secondary-button" disabled={!before} onClick={() => before && select(before)}>Previous event</button>
      <button type="button" className="secondary-button" disabled={!after} onClick={() => after && select(after)}>Next event</button>
      <span>{to === cursor ? 'Future market data hidden' : 'Earlier session day'}</span>
    </div>
  </div>
}
