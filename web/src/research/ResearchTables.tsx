import { CalendarDays, ChevronLeft, ChevronRight, Ellipsis, EyeOff, GalleryHorizontal, ListChecks, ListOrdered, NotebookPen, Table2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement } from 'react'
import { useAppearance } from '../store/appearance'
import { useEntryOrder } from './journal-hooks'
import { IntervalMark } from './IntervalMark'
import { useAdvanced } from './lab-view'
import { JournalGallery, type Practice } from './JournalGallery'
import { JournalActions, type ActiveTrade } from './JournalActions'
import { attempt, documentKey, exit, inspect, signedR as signed } from './journal-data'
import './journal-gallery.css'
import type { ReviewDocument } from '../store/review-store'
import type { Batch, Opportunity } from './records'
import { tone, weekdays } from './research-format'
import type { Row, WindowStats } from './metrics'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const cash = (cents: number | null): string => cents === null ? '—' : usd.format(cents / 100)
const net = (cents: number): string => (cents > 0 ? '+' : '') + cash(cents)
const n = (v: number | null): string => v === null ? '—' : v.toFixed(2)
const r = (v: number | null): string => v === null ? '—' : n(v) + 'R'
const date = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')
export const keyOf = documentKey
export type Criteria = Record<string, string>
interface FilterProps {
  apply: (fields: Criteria) => Promise<void>
  symbols: string[]
  criteria: Criteria
  live?: boolean
}

export function Filters({ apply, symbols, live, criteria }: FilterProps): ReactElement {
  const formRef = useRef<HTMLFormElement>(null)
  const [initial] = useState(criteria)
  // Set live values on mount so a native form reset still clears the restored filters.
  useLayoutEffect(() => {
    for (const [key, value] of Object.entries(initial)) {
      const field = formRef.current?.elements.namedItem(key)
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = value
    }
  }, [initial])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function submit(form?: HTMLFormElement): Promise<void> {
    clearTimeout(timer.current)
    setError(''); setBusy(true)
    const filters: Criteria = {}
    if (form) new FormData(form).forEach((value, key) => { if (String(value).trim()) filters[key] = String(value).trim() })
    try { await apply(filters) } catch (err) { setError(String(err)) } finally { setBusy(false) }
  }
  return <form ref={formRef} onSubmit={event => { event.preventDefault(); void submit(event.currentTarget) }} onReset={() => void submit()}
    onChange={event => {
      if (!live) return
      const form = event.currentTarget
      clearTimeout(timer.current)
      if (form.checkValidity()) timer.current = window.setTimeout(() => void submit(form), 130)
    }}>
    <div className="lab-grid">
      <label>Notes, tags or setup<input name="query" type="search" maxLength={180} /></label>
      <label>Symbol<select name="symbol"><option value="">All</option>{symbols.map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Direction<select name="side"><option value="">Both</option><option>long</option><option>short</option></select></label>
      <label>Grade<select name="grade"><option value="">Any</option>{['A','B','C','F','Ungraded'].map(g => <option key={g} value={g}>{g}</option>)}</select></label>
      <label>Outcome<select name="outcome"><option value="">All</option><option>Win</option><option>Loss</option><option>Breakeven</option></select></label>
      <label>Entry from · UTC<input type="date" name="from" /></label>
      <label>Through · UTC<input type="date" name="through" /></label>
    </div>
    <details className="lab-advanced-filters" open={!!(initial.hour || initial.weekday || initial.minR || initial.maxR || initial.stress)}>
      <summary>Advanced filters</summary>
      <div className="lab-grid">
      <label>Hour · UTC<input type="number" min="0" max="23" name="hour" /></label>
      <label>Weekday · UTC<select name="weekday"><option value="">Any</option>{weekdays.map((day,i) => <option key={day} value={i}>{day}</option>)}</select></label>
      <label>Min R<input type="number" name="minR" step="any" /></label><label>Max R<input type="number" name="maxR" step="any" /></label>
      <label>Extra cents / side / contract<input type="number" name="stress" min="1" max="1000000" /></label>
      </div>
    </details>
    <div className="lab-row"><button disabled={busy} className="primary-button">Apply filters</button><button type="reset" disabled={busy}>Reset</button>{error && <p role="alert">{error}</p>}</div>
  </form>
}

const winRate = (s: WindowStats) => s.win === null ? '—' : (s.win * 100).toFixed(1) + '%'

interface SummaryProps { stats: WindowStats; stressed?: boolean; show?: 'all' | 'primary' | 'secondary' }
export function Summary({ stats: s, stressed, show = 'all' }: SummaryProps) {
  return <dl className="lab-kpis lab-summary" data-show={show}>
    {show !== 'secondary' && <>
    <div><dt>Closed trades</dt><dd>{s.count}</dd></div>
    <div><dt>{stressed ? 'Stressed net' : 'Net P&L'}</dt><dd className={tone(s.net)}>{s.count ? net(s.net) : '—'}</dd></div>
    <div><dt>Win rate</dt><dd>{winRate(s)}</dd></div>
    </>}
    {show !== 'primary' && <>
    <div><dt>Mean R</dt><dd className={tone(s.mean)}>{signed(s.mean)}</dd></div>
    <div><dt>Max drawdown</dt><dd>{s.count ? cash(s.drawdown) : '—'}</dd></div>
    </>}
  </dl>
}

interface EvidenceProps {
  samples: [string, WindowStats][]
  active?: string
  onSelect?: (label: string) => void
}

export function EvidenceTable({ samples, active, onSelect }: EvidenceProps): ReactElement {
  const [advanced, setAdvanced] = useAdvanced()
  const columns = ['Sample','Trades','R eligible','Mean R','90% interval','Net','Win rate','Max DD']
  if (advanced) columns.push('R days','Ambiguous','Fees','PF','Sharpe','Sortino','VaR 95','CVaR 95')
  if (!samples.length) return <p>No samples to compare.</p>
  return <>
    <div className="lab-evidence-controls">
      <details><summary>Methodology</summary>
        <p>Closed trades only. Mean R omits missing risk. 2,000 resamples by UTC exit date. Unannualized daily net P/L ratios, zero target. Stress adjusts the slice, not recorded trades.</p>
      </details>
      <button aria-pressed={advanced} onClick={() => setAdvanced(!advanced)}>Advanced columns</button>
    </div>
    <div className="lab-table lab-numeric lab-cohorts"><table aria-label="Cohort comparison">
      <thead><tr>{columns.map(k => <th key={k}>{k}</th>)}</tr></thead>
      <tbody>{samples.map(([label,s]) => <tr key={label} data-active={onSelect && active === label} onClick={onSelect && (() => onSelect(label))}>
        <td>{onSelect ? <button className="lab-cell" aria-pressed={active === label} onClick={event => { event.stopPropagation(); onSelect(label) }}>{label}</button> : label}</td>
        <td>{s.count}</td><td>{s.eligible}</td><td className={tone(s.mean)}>{signed(s.mean)}</td>
        <td><IntervalMark bounds={s.interval} value={s.mean} />{s.interval ? s.interval.map(r).join(' … ') : '—'}</td><td className={tone(s.net)}>{net(s.net)}</td>
        <td>{winRate(s)}</td><td>{cash(s.drawdown)}</td>
        {advanced && <><td>{s.rDays}</td><td>{s.ambiguous}</td><td>{cash(s.fees)}</td><td>{n(s.pf)}</td>
          <td>{n(s.sharpe)}</td><td>{n(s.sortino)}</td><td>{cash(s.var95)}</td><td>{cash(s.cvar95)}</td></>}
      </tr>)}</tbody>
    </table></div>
    {samples.some(([,s]) => s.ambiguous || s.eligible < s.count) && <p className="lab-flag">Missing R or ambiguous fills in this sample. Check advanced columns before comparing.</p>}
    {samples.some(([,s]) => s.days < 20) && <p>Tail risk needs 20 active days. A dash means unavailable.</p>}
  </>
}

interface JournalRows { rows: Row[]; docs: Record<string, ReviewDocument> }
interface JournalProps extends JournalRows {
  batches?: Batch[]
  hideOutcomes: boolean
  onHideOutcomesChange: (hidden: boolean) => void
}
interface LedgerProps extends JournalRows { practiceTrade?: (row: Row) => void }
const views = [['Trades', NotebookPen], ['Calendar', CalendarDays], ['Gallery', GalleryHorizontal], ['Timeline', ListOrdered]] as const
type View = (typeof views)[number][0]

export function Journal({ rows, docs, batches, hideOutcomes, onHideOutcomesChange }: JournalProps): ReactElement {
  const [view, setView] = useState<View>(hideOutcomes ? 'Gallery' : 'Trades')
  const [initial, setInitial] = useState<string>()
  const [choices, setChoices] = useState<Practice['choices']>(() => new Map())
  const practice: Practice | undefined = hideOutcomes ? {
    choices, choose: (id, value) => setChoices(previous => new Map(previous).set(id, value)),
  } : undefined
  const { ordered, error } = useEntryOrder(rows, hideOutcomes || view === 'Timeline' || view === 'Gallery')
  function change(next: View, row?: Row): void {
    setInitial(row ? attempt(row) : undefined)
    setView(next)
  }
  function toggle(): void {
    setChoices(new Map())
    if (!hideOutcomes && view !== 'Timeline') change('Gallery')
    onHideOutcomesChange(!hideOutcomes)
  }
  const ledger = { docs, practiceTrade: hideOutcomes ? (row: Row) => change('Gallery', row) : undefined }
  return <section className="journal-feed">
    <div className="lab-row journal-views">
      <h2>{view === 'Gallery' ? 'Trade gallery' : view === 'Timeline' ? 'Trade timeline' : 'Closed trades'}</h2>
      <div className="lab-row lab-modes lab-actions" role="group" aria-label="Journal views">
        {views.map(([label, Icon]) => <button key={label} aria-pressed={view === label} onClick={() => change(label)}><Icon size={16} aria-hidden="true" />{label}</button>)}
      </div>
      <button aria-pressed={hideOutcomes} onClick={toggle}><EyeOff size={16} aria-hidden="true" />Hide outcomes</button>
    </div>
    {hideOutcomes && <p role="status">Practice · Rate each setup before revealing its result. Ratings are temporary. Turn off Hide outcomes to show all results.</p>}
    {error ? <p role="alert">{error}</p> : !ordered ? <p role="status">Ordering trades by entry…</p>
      : !rows.length ? <p className="lab-empty">No closed trades in this selection. Check the filters or choose another sample.</p>
      : view === 'Calendar' ? <JournalCalendar key={hideOutcomes ? 'entry' : rows.at(-1)!.exitTs} rows={ordered} {...ledger} />
      : view === 'Trades' ? <Ledger rows={ordered} {...ledger} />
      : <JournalGallery key={hideOutcomes ? 'practice' : 'review'} rows={ordered} docs={docs} batches={batches} timeline={view === 'Timeline'} practice={practice} initial={initial} />}
  </section>
}

const monthTitle = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const isoDay = (ts: number) => new Date(ts * 1000).toISOString().slice(0,10)

function JournalCalendar({ rows, docs, practiceTrade }: LedgerProps) {
  const time = practiceTrade ? 'entryTs' : 'exitTs'
  const [day, setDay] = useState(() => isoDay(rows.at(-1)![time]))
  const [month, setMonth] = useState(() => day.slice(0, 7))
  const { months, calendar } = useMemo(() => {
    // Both entry and exit feeds are sorted. Format each UTC date once and
    // retain slice bounds, not a second full copy of the trade history.
    const calendar = new Map<string, Map<string, { from: number; to: number; cents: number }>>()
    let last = -Infinity, group!: { from: number; to: number; cents: number }
    rows.forEach((row, i) => {
      const date = Math.floor(row[time] / 86400)
      if (date !== last) {
        const key = isoDay(row[time]), month = key.slice(0, 7)
        const days = calendar.get(month) ?? new Map()
        group = { from: i, to: i, cents: 0 }
        days.set(key, group)
        calendar.set(month, days)
        last = date
      }
      group.to++
      if (time === 'exitTs') group.cents += row.realizedCents
    })
    return { months: [...calendar.keys()], calendar }
  }, [rows, time])
  const index = months.indexOf(month)
  const cursor = index < 0 ? months.length - 1 : index
  const current = months[cursor]
  const first = new Date(current + '-01T00:00Z')
  const total = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const days = calendar.get(current)!
  const selected = days.has(day) ? day : [...days.keys()].at(-1)!
  const group = days.get(selected)!
  const trades = useMemo(() => group.to - group.from === rows.length ? rows : rows.slice(group.from, group.to), [rows, group])
  return <>
    <div className="lab-row lab-month">
      <button aria-label="Previous active month" disabled={!cursor} onClick={() => setMonth(months[cursor - 1])}><ChevronLeft size={16} /></button>
      <strong>{monthTitle.format(first)}</strong>
      <button aria-label="Next active month" disabled={cursor === months.length - 1} onClick={() => setMonth(months[cursor + 1])}><ChevronRight size={16} /></button>
      <small>{practiceTrade ? 'Entry dates · UTC' : 'Exit dates · UTC · recorded net only'}</small>
    </div>
    <div className="lab-calendar" role="group" aria-label="Trading calendar">
      {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(name => <span key={name}>{name}</span>)}
      {Array.from({ length: total }, (_, i) => {
        const key = current + '-' + String(i + 1).padStart(2, '0')
        const data = days.get(key)
        const count = data ? data.to - data.from : 0
        const amount = data && !practiceTrade ? net(data.cents) : ''
        const label = [key, count && count + ' ' + (count === 1 ? 'trade' : 'trades'), amount].filter(Boolean).join(', ')
        return <button key={key} disabled={!data} aria-label={label} title={label} aria-pressed={key === selected} onClick={() => setDay(key)}
          style={i === 0 ? { gridColumnStart: (first.getUTCDay() + 6) % 7 + 1 } : undefined}>
          <span>{i + 1}</span>
          {data && <>
            {amount && <strong className={tone(data.cents)}>
              <span className="journal-day-net">{amount}</span>
              <span className="journal-day-sign">{data.cents > 0 ? '+' : data.cents < 0 ? '−' : '='}</span>
            </strong>}
            <span className="journal-day-count">{count} {count === 1 ? 'trade' : 'trades'}</span>
          </>}
        </button>
      })}
    </div>
    <h3 aria-live="polite">{selected} · {trades.length} {practiceTrade ? 'entries' : 'closed · ' + net(group.cents)}</h3>
    <Ledger key={selected} rows={trades} docs={docs} practiceTrade={practiceTrade} />
  </>
}

function tradePosition(event: MouseEvent<HTMLElement>, row: Row): ActiveTrade {
  event.preventDefault()
  const trigger = event.currentTarget.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? event.currentTarget
  const rect = trigger.getBoundingClientRect()
  const pointer = event.type === 'contextmenu' && (event.clientX || event.clientY)
  const left = pointer ? event.clientX : rect.left
  const top = pointer ? event.clientY : rect.bottom
  return { row, trigger, left: Math.max(8, Math.min(left, window.innerWidth - 212)), top: Math.max(8, Math.min(top, window.innerHeight - 208)) }
}

const overscan = 8
function useLedgerWindow(rows: Row[]) {
  const viewport = useRef<HTMLDivElement>(null)
  const { scale } = useAppearance()
  const [tableView, setTableView] = useState(false)
  const [size, setSize] = useState({ width: 1200, height: 720 })
  const narrow = size.width < 790 * scale / 100
  const compact = narrow && !tableView
  const rowHeight = compact ? Math.ceil(98 * scale / 100) : 48
  const [first, setFirst] = useState(0)
  useLayoutEffect(() => {
    const node = viewport.current!
    node.scrollTop = 0
    setFirst(0)
    const resize = () => setSize({ width: node.offsetWidth, height: node.clientHeight })
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [rows, rowHeight])
  const count = Math.ceil(size.height / rowHeight) + overscan * 2
  const start = Math.max(0, Math.min(rows.length - count, first - overscan))
  const end = Math.min(rows.length, start + count)
  const visible = rows.slice(rows.length - end, rows.length - start).reverse()
  return { viewport, visible, start, end, narrow, compact, rowHeight, tableView, setTableView, scroll: (top: number) => setFirst(Math.floor(top / rowHeight)) }
}

export function Ledger({ rows, docs, practiceTrade }: LedgerProps): ReactElement {
  const { viewport, visible, start, end, narrow, compact, rowHeight, tableView, setTableView, scroll } = useLedgerWindow(rows)
  const [active, setActive] = useState<ActiveTrade>()
  const hasPlans = useMemo(() => rows.some(row => row.plan), [rows])
  const singleSession = useMemo(() => rows.every(row => row.sessionId === rows[0].sessionId), [rows])
  const secondary = new Set(['MAE / MFE', 'Exit'])
  if (singleSession) secondary.add('Session')
  if (!hasPlans) secondary.add('Setup¹')
  const headings = practiceTrade ? ['Entry · UTC', 'Setup¹', 'Trade', 'Practice']
    : ['Entry · UTC','Session','Setup¹','Trade','Net','R','MAE / MFE','Exit','Grade','Review']
  const spacer = (count: number) => count > 0 && <tr aria-hidden="true" className="journal-spacer"><td colSpan={headings.length} style={{ height: count * rowHeight }} /></tr>
  function actions(t: Row) {
    if (practiceTrade) return <button onClick={() => practiceTrade(t)}>Rate setup</button>
    return <div className="lab-row journal-actions">
      {t.rewoundAt ? 'Rewound' : <button type="button" onClick={() => inspect(t)}>Inspect</button>}
      <button type="button" aria-label="Trade actions" aria-haspopup="menu" aria-expanded={active?.row === t}
        onClick={e => setActive(tradePosition(e, t))}><Ellipsis size={16} /></button>
    </div>
  }
  return <>
    {narrow && <div className="lab-row journal-view-switch">
      <small>{rows.length} {rows.length === 1 ? 'trade' : 'trades'} · Entry · UTC</small>
      <button type="button" aria-label="Table view" title="Table view" aria-pressed={tableView} onClick={() => setTableView(!tableView)}>
        <Table2 size={16} aria-hidden="true" /><span>Table view</span>
      </button>
    </div>}
    <div className="lab-table lab-ledger" data-plans={hasPlans} ref={viewport} role="region" aria-label="Scroll trades" tabIndex={0}
    onScroll={event => scroll(event.currentTarget.scrollTop)}>
    {compact ? <ul aria-label="Trade journal" className="journal-list"
      style={{ paddingTop: start * rowHeight, paddingBottom: (rows.length - end) * rowHeight }}>
      {visible.map((t, i) => <li key={attempt(t)} style={{ height: rowHeight }}
        aria-posinset={start + i + 1} aria-setsize={rows.length}
        onContextMenu={practiceTrade ? undefined : e => setActive(tradePosition(e, t))}>
        <div className="journal-entry">
          <strong>{t.symbol} · {t.side}{!practiceTrade && ' × ' + t.qty}</strong>
          {!practiceTrade && <strong className={tone(t.realizedCents)}>{net(t.realizedCents)}</strong>}
        </div>
        <div className="journal-ident">
          <time>{date(t.entryTs)}</time>
          <span title={t.plan?.setup ?? (practiceTrade ? undefined : t.title)}>{t.plan ? t.plan.setup + '¹' : practiceTrade ? '—' : t.title}</span>
        </div>
        {actions(t)}
      </li>)}
    </ul> : <table key={String(singleSession) + ':' + hasPlans} aria-label="Trade journal" aria-rowcount={rows.length + 1}><thead><tr aria-rowindex={1}>{headings.map(k =>
      <th key={k} data-secondary={!practiceTrade && secondary.has(k) ? true : undefined}>{k}</th>)}</tr></thead>
    <tbody>{spacer(start)}{visible.map((t, i) => <tr key={attempt(t)} aria-rowindex={start + i + 2} style={{ height: rowHeight }} onContextMenu={practiceTrade ? undefined : e => setActive(tradePosition(e, t))}>
      <td>{date(t.entryTs)}</td>{!practiceTrade && <td className="lab-wrap" title={t.title}><span>{t.title}</span></td>}<td className="lab-wrap" title={t.plan?.setup}><span>{t.plan?.setup ?? '—'}</span></td>
      <td>{t.symbol} · {t.side}{!practiceTrade && ' × ' + t.qty}</td>
      {!practiceTrade && <>
        <td className={tone(t.realizedCents)}>{net(t.realizedCents)}</td><td>{signed(t.rMultiple)}</td><td>{Math.abs(t.maeTicks)} / {Math.abs(t.mfeTicks)}</td>
        <td>{exit[t.exitReason]}{t.ambiguous ? ' · ambiguous' : ''}</td><td>{!t.rewoundAt && docs[keyOf(t)]?.grade || '—'}</td>
      </>}
      <td>{actions(t)}</td>
    </tr>)}{spacer(rows.length - end)}</tbody></table>}
    </div>
    {!practiceTrade && active && rows.includes(active.row) && <JournalActions active={active} rows={rows} close={() => setActive(undefined)} />}
    {(!compact || hasPlans) && <p className="ledger-caption">
      {rows.length} {rows.length === 1 ? 'trade' : 'trades'}
      {hasPlans && ' · ¹ Inferred from the latest unmatched plan before entry for this symbol and direction. Not proof of compliance.'}
    </p>}</>
}

export function Decisions({ plans, expanded = false }: { plans: Opportunity[]; expanded?: boolean }): ReactElement {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(0)
  const end = Math.max(0, plans.length - Math.min(page, Math.max(0, Math.ceil(plans.length / 40) - 1)) * 40)
  const start = Math.max(0, end - 40)
  return <details className="lab-decisions" open={expanded || undefined} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><ListChecks size={16} aria-hidden />Decision log · {plans.length} {plans.length === 1 ? 'observation' : 'observations'}</summary>
    {open && !plans.length && <p>No decisions recorded.</p>}
    {open && plans.length > 0 && <><div className="lab-table"><table aria-label="Decisions"><thead><tr>{['Bar · UTC','Setup','Decision','Thesis','Risk','Confidence','Prior P/L','Capture'].map(k => <th key={k}>{k}</th>)}</tr></thead>
    <tbody>{plans.slice(start, end).reverse().map(p => <tr key={p.id}><td>{date(p.cursorTs)}</td><td>{p.symbol} · {p.side} · {p.setup}</td><td>{p.disposition}</td><td>{p.thesis}</td><td>{cash(p.riskCents)}</td><td>{p.confidence}/5</td><td>{cash(p.priorNetCents)}</td>
    <td>{p.captured && <details><summary>Chart</summary><img loading="lazy" src={p.captured} alt="Chart at decision" /></details>}</td></tr>)}</tbody></table></div>
    {plans.length > 40 && <div className="lab-row">
      <button disabled={end === plans.length} onClick={() => setPage((plans.length - end) / 40 - 1)}>Newer</button>
      <span aria-live="polite">{plans.length - end + 1}–{plans.length - start} / {plans.length}</span>
      <button disabled={!start} onClick={() => setPage((plans.length - end) / 40 + 1)}>Older</button>
    </div>}</>}</details>
}
