import { CalendarDays, ChevronLeft, ChevronRight, List, Search } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { chartTimezoneDateValue, formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { reviewDocumentKey, type ReviewTrade } from '../../review/types'
import { useReviewStore, type TradeGrade } from '../../store/review-store'
import { useUiStore } from '../../store/ui-store'
import { pnlLabel, pnlTone, rLabel } from './review-format'

interface TradesProps {
  trades: ReviewTrade[]
  selectedId: string
  onSelect: (id: string) => void
  timezone: ChartTimezone
}

const filters = ['All trades', 'Ungraded', 'Graded', 'Long', 'Short', 'Winners', 'Losers'] as const

function TradeList({ trades, selectedId, onSelect, timezone }: TradesProps): ReactElement {
  const blind = useUiStore(s => s.blindReplay)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string>(filters[0])
  const [limit, setLimit] = useState(60)
  const documents = useReviewStore(state => query.trim() || filter === 'Graded' || filter === 'Ungraded' ? state.documents : null)
  const groups = useReviewStore(state => state.tagGroups)
  const normalized = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!normalized && filter === filters[0]) return trades
    const labels = new Map(groups.flatMap(group => group.tags.map(tag => [group.id + ':' + tag.id, tag.name] as const)))
    return trades.filter(trade => {
      const doc = documents?.[reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)]
      if ((filter === 'Ungraded' && doc?.grade) || (filter === 'Graded' && !doc?.grade)) return false
      if ((filter === 'Long' || filter === 'Short') && trade.side !== filter.toLowerCase()) return false
      if ((filter === 'Winners' && trade.realizedCents <= 0) || (filter === 'Losers' && trade.realizedCents >= 0)) return false
      if (!normalized) return true
      const tags = Object.entries(doc?.tagAssignments ?? {}).flatMap(([group, ids]) =>
        [ids].flat().map(id => labels.get(group + ':' + id)))
      return [trade.symbol, trade.side, pnlLabel(trade.realizedCents), trade.exitReason, doc?.grade, ...tags, doc?.note]
        .join(' ').toLowerCase().includes(normalized)
    })
  }, [trades, normalized, filter, groups, documents])
  const current = useRef<HTMLButtonElement>(null)
  const selectedIndex = useMemo(() => filtered.findIndex(trade => trade.id === selectedId), [filtered, selectedId])
  const end = Math.max(limit, selectedIndex + 1)
  useEffect(() => { current.current?.scrollIntoView?.({ block: 'nearest' }) }, [selectedId, selectedIndex])
  return <>
    <div className="shrink-0 space-y-2 border-b border-line p-3">
      <label className="relative block">
        <span className="sr-only">Search trades</span>
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input value={query} onChange={event => { setQuery(event.target.value); setLimit(60) }} placeholder="Search trades" title="Symbol, grade, tag or note" className="field-input w-full pl-9 font-sans" />
      </label>
      <div className="flex items-center justify-between gap-2">
        <select aria-label="Filter trades" value={filter} onChange={event => { setFilter(event.target.value); setLimit(60) }} className="field-input min-w-0 flex-1 text-ellipsis font-sans">
          {filters.map(name => <option key={name}>{name}</option>)}
        </select>
        <span className="shrink-0 font-mono text-ui-meta text-muted" role="status">
          <span className="sr-only">Closed trades</span> {filtered.length} / {trades.length}
        </span>
      </div>
    </div>
    {filtered.length ? <ul className="min-h-28 flex-1 divide-y divide-line overflow-y-auto overscroll-contain" aria-label="Trade Review history">
      {filtered.slice(0, end).map(trade => <TradeRow key={trade.id} trade={trade} blind={blind} timezone={timezone}
        current={trade.id === selectedId ? current : null} onSelect={onSelect} />)}
      {filtered.length > end && <li><button type="button" className="secondary-button m-2" onClick={() => setLimit(end + 60)}>Show next 60</button></li>}
    </ul> : <div className="p-5 text-center">
      <p className="text-ui-body font-medium">No matching trades</p>
      <button type="button" className="secondary-button mt-3" onClick={() => { setQuery(''); setFilter(filters[0]) }}>Clear filters</button>
    </div>}
  </>
}

interface RowProps extends Pick<TradesProps, 'timezone' | 'onSelect'> {
  trade: ReviewTrade
  blind: boolean
  current: React.RefObject<HTMLButtonElement | null> | null
}

const TradeRow = memo(function TradeRow({ trade, blind, timezone, current, onSelect }: RowProps): ReactElement {
  const grade = useReviewStore(s => s.documents[reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)]?.grade)
  const exit = formatChartTime(trade.exitTs, timezone, !blind)
  const pnl = pnlLabel(trade.realizedCents)
  return <li>
    <button ref={current} type="button" onClick={() => onSelect(trade.id)} aria-current={current ? 'true' : undefined}
      aria-label={trade.symbol + ', ' + (trade.side === 'long' ? 'buy' : 'sell') + ', ' + pnl + ', ' + rLabel(trade) + ', ' + exit + (grade ? ', grade ' + grade : '')}
      className="w-full space-y-1 border-l-2 border-transparent px-3 py-3 text-left hover:bg-surface-2 aria-[current=true]:border-active-bright aria-[current=true]:bg-active/15">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-ui-control">
        <strong className="font-semibold [overflow-wrap:anywhere]">{trade.symbol} · {trade.side === 'long' ? 'Long' : 'Short'}</strong>
        <span className={'font-mono font-semibold ' + pnlTone(trade.realizedCents)}>{pnl}</span>
      </span>
      <span className="flex flex-wrap items-center justify-between gap-x-2 font-mono text-ui-meta text-muted">
        <time dateTime={blind ? undefined : new Date(trade.exitTs * 1000).toISOString()}>{exit}</time>
        <span>{grade && <span className="mr-2 font-sans font-semibold text-ink">{grade}</span>}{rLabel(trade)}</span>
      </span>
    </button>
  </li>
})

function shiftMonth(value: string, delta: number): string {
  const [year, month] = value.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1 + delta, 1))
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`
}

function TradeCalendar({ trades, onSelect, timezone }: { trades: ReviewTrade[]; onSelect: (id: string) => void; timezone: ChartTimezone }): ReactElement {
  const monthTitle = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long' })
  const calendarDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })
  const calendarWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' })
  const latestTs = trades[0]?.exitTs ?? Math.floor(Date.now() / 1000)
  const [month, setMonth] = useState(() => chartTimezoneDateValue(latestTs, timezone).slice(0, 7))
  useEffect(() => setMonth(chartTimezoneDateValue(latestTs, timezone).slice(0, 7)), [latestTs, timezone])
  const grouped = useMemo(() => {
    const map = new Map<number, ReviewTrade[]>()
    for (const trade of trades) {
      const date = chartTimezoneDateValue(trade.exitTs, timezone)
      if (!date.startsWith(month)) continue
      const day = Number(date.slice(8, 10))
      const entries = map.get(day)
      if (entries) entries.push(trade)
      else map.set(day, [trade])
    }
    return map
  }, [month, timezone, trades])
  const daysWithTrades = [...grouped.entries()].sort(([left], [right]) => right - left)
  const monthDate = new Date(`${month}-01T12:00:00Z`)
  return (
    <div className="flex min-h-44 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between px-3"><button type="button" onClick={() => setMonth((value) => shiftMonth(value, -1))} className="tool-button" aria-label="Previous month"><ChevronLeft size={16} /></button><strong className="text-ui-control font-semibold text-ink">{monthTitle.format(monthDate)}</strong><button type="button" onClick={() => setMonth((value) => shiftMonth(value, 1))} className="tool-button" aria-label="Next month"><ChevronRight size={16} /></button></div>
      {daysWithTrades.length ? (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line" aria-label={`Trade days in ${monthTitle.format(monthDate)}`}>
          {daysWithTrades.map(([day, dayTrades]) => {
            const date = new Date(`${month}-${String(day).padStart(2, '0')}T12:00:00Z`)
            const pnl = dayTrades.reduce((sum, trade) => sum + trade.realizedCents, 0)
            const latestTrade = dayTrades[0]
            const count = dayTrades.length + ' ' + (dayTrades.length === 1 ? 'closed trade' : 'closed trades')
            return (
              <li key={day}>
                <button type="button" onClick={() => latestTrade && onSelect(latestTrade.id)} aria-label={`${calendarDate.format(date)}, ${count}, ${pnlLabel(pnl)}`} className="grid min-h-16 w-full grid-cols-[2.875rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-surface-2">
                  <span className="row-span-2 grid h-11 place-items-center rounded-control border border-line-strong bg-surface-2"><span className="text-ui-meta text-muted">{calendarWeekday.format(date)}</span><strong className="-mt-1 font-mono text-ui-control text-ink">{day}</strong></span>
                  <span className="min-w-0"><strong className="block text-ui-body font-medium text-ink">{calendarDate.format(date)}</strong><span className="mt-0.5 block text-ui-meta text-muted">{count}</span></span>
                  <span className="flex shrink-0 items-center gap-1.5"><span className={`font-mono text-ui-meta font-semibold ${pnl >= 0 ? 'text-profit-bright' : 'text-loss-bright'}`}>{pnlLabel(pnl)}</span><ChevronRight size={14} className="text-muted" /></span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <div className="grid min-h-0 flex-1 place-items-center overflow-auto border-t border-line px-6 text-center"><div><CalendarDays size={22} className="mx-auto text-muted" /><p className="mt-3 text-ui-body font-medium text-ink">No trades this month</p><p className="mt-1 text-ui-meta text-muted">Use the arrows to review another month.</p></div></div>}
    </div>
  )
}

function DailyReportCard({ trades }: { trades: ReviewTrade[] }): ReactElement {
  const summary = useMemo(() => {
    let wins = 0
    let grossWin = 0
    let grossLoss = 0
    const keys = trades.map(trade => {
      if (trade.realizedCents > 0) {
        wins++
        grossWin += trade.realizedCents
      } else grossLoss -= trade.realizedCents
      return reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
    })
    const pf = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : grossWin > 0 ? '∞' : '—'
    const winRate = trades.length ? Math.round(wins / trades.length * 100) : 0
    return { net: grossWin - grossLoss, winRate, pf, keys }
  }, [trades])
  const grades = useReviewStore(state => {
    const counts: Record<TradeGrade, number> = { A: 0, B: 0, C: 0, F: 0 }
    for (const key of summary.keys) {
      const grade = state.documents[key]?.grade
      if (grade) counts[grade]++
    }
    return counts.A || counts.B || counts.C || counts.F
      ? 'A:' + counts.A + ' B:' + counts.B + ' C:' + counts.C + ' F:' + counts.F : ''
  })

  return (
    <section aria-label="Session report card" className="shrink-0 border-t border-line bg-surface-0 px-3 py-3 text-ui-meta">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ui-body font-semibold text-ink">Report Card</span>
        <span className={`font-mono font-semibold ${pnlTone(summary.net)}`}>{pnlLabel(summary.net)}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
        <span>Win rate <strong className="font-mono text-ink">{summary.winRate}%</strong></span>
        <span>Profit factor <strong className="font-mono text-ink">{summary.pf}</strong></span>
        <span>Trades <strong className="font-mono text-ink">{trades.length}</strong></span>
        {grades && <span>Grades <strong className="font-mono text-ink">{grades}</strong></span>}
      </div>
    </section>
  )
}

export function ReviewHistory(props: TradesProps): ReactElement {
  const blind = useUiStore(s => s.blindReplay)
  const [calendar, setCalendar] = useState(false)
  const showingCalendar = calendar && !blind
  const tab = 'flex min-h-(--ui-panel) flex-1 items-center justify-center gap-2 border-b-2 border-transparent font-medium text-muted hover:text-ink aria-pressed:border-active-bright aria-pressed:text-active-bright'
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    <nav className="flex shrink-0 border-b border-line" aria-label="Review history view">
      <button type="button" onClick={() => setCalendar(false)} aria-pressed={!showingCalendar} className={tab}><List size={16} />Trades</button>
      <button type="button" disabled={blind} onClick={() => setCalendar(true)} aria-pressed={showingCalendar} className={tab}><CalendarDays size={16} />Calendar</button>
    </nav>
    {showingCalendar ? <TradeCalendar {...props} onSelect={id => { setCalendar(false); props.onSelect(id) }} /> : <TradeList {...props} />}
    <DailyReportCard trades={props.trades} />
  </div>
}
