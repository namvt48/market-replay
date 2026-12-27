import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo, useState, type ChangeEvent, type ReactElement } from 'react'
import type { CalendarDatum } from './analytics-view-model'
import './performance-calendar.css'

type CalendarMetric = 'dollar' | 'percent' | 'riskReward'
type CalendarView = 'month' | 'year'

interface PerformanceCalendarProps {
  entries: CalendarDatum[]
  initialDate: string
  context?: string
  onSelectDate?: (date: string) => void
}

interface CalendarCursor {
  year: number
  month: number
}

interface MonthCell {
  date: string
  day: number
  outside: boolean
  entry: CalendarDatum | null
}

const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const percentage = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 })

function parseDateKey(value: string): CalendarCursor {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(value)
  if (!match) {
    const now = new Date()
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() }
  }
  return { year: Number(match[1]), month: Number(match[2]) - 1 }
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function buildMonthCells(year: number, month: number, entries: Map<string, CalendarDatum>): MonthCell[] {
  const first = new Date(Date.UTC(year, month, 1))
  const mondayOffset = (first.getUTCDay() + 6) % 7
  const start = new Date(Date.UTC(year, month, 1 - mondayOffset))
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const weeks = Math.max(5, Math.ceil((mondayOffset + days) / 7))
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const date = new Date(start)
    date.setUTCDate(start.getUTCDate() + index)
    const key = dateKey(date)
    return {
      date: key,
      day: date.getUTCDate(),
      outside: date.getUTCMonth() !== month,
      entry: entries.get(key) ?? null,
    }
  })
}

function metricValue(entry: CalendarDatum, metric: CalendarMetric): string {
  if (metric === 'percent') return entry.pnlPercent === null ? '—' : `${percentage.format(entry.pnlPercent)}%`
  if (metric === 'riskReward') return entry.riskReward === null ? '—' : `${entry.riskReward.toFixed(2)} RR`
  return currency.format(entry.pnl)
}

function reading(entry: CalendarDatum, metric: CalendarMetric): number | null {
  if (metric === 'percent') return entry.pnlPercent
  if (metric === 'riskReward') return entry.riskReward
  return entry.pnl
}

function compactMetricValue(value: number | null, metric: CalendarMetric): string {
  if (value === null) return '—'
  const number = compactNumber.format(Math.abs(value))
  const amount = metric === 'dollar' ? '$' + number : number + (metric === 'percent' ? '%' : 'R')
  return value < 0 ? '−' + amount : amount
}

function cellTone(entry: CalendarDatum | null, outside: boolean, metric: CalendarMetric = 'dollar'): string {
  if (outside) return 'outside border-transparent text-dim'
  if (!entry) return 'border-line bg-surface-0 text-muted'
  const value = reading(entry, metric)
  if (value === null) return 'border-line bg-surface-2 text-muted'
  if (value > 0) return 'border-profit/60 bg-profit/15 text-profit-bright'
  if (value < 0) return 'border-loss/60 bg-loss/15 text-loss-bright'
  return 'border-caution/70 bg-caution/15 text-caution-bright'
}

function tradeLabel(trades: number): string {
  return `${trades} ${trades === 1 ? 'trade' : 'trades'}`
}

interface MonthGridProps {
  year: number
  month: number
  entries: Map<string, CalendarDatum>
  metric: CalendarMetric
  onSelectDate?: (date: string) => void
}

function MonthGrid({ year, month, entries, metric, onSelectDate }: MonthGridProps): ReactElement {
  const cells = useMemo(() => buildMonthCells(year, month, entries), [entries, month, year])
  const tradedDays = cells.filter(cell => !cell.outside && cell.entry)
  return (
    <div role="group" aria-label={`${monthNames[month]} ${year}`}>
      <div className="calendar-month">
        {weekDays.map(day => <div key={day} className="calendar-weekday">{day}</div>)}
        {cells.map(({ date, day, outside, entry }) => {
          const tone = cellTone(entry, outside, metric)
          const style = `calendar-day rounded-control border ${tone}`
          if (outside || !entry) {
            return <div key={date} aria-hidden={outside} className={style}><span>{day}</span></div>
          }
          const exact = metricValue(entry, metric)
          const value = reading(entry, metric)
          const label = `${date}, ${tradeLabel(entry.trades)}, ${metric === 'dollar' ? 'profit' : metric === 'percent' ? 'profit percent' : 'risk reward'} ${exact}`
          return (
            <button key={date} type="button" disabled={!onSelectDate} onClick={() => onSelectDate?.(date)}
              title={label} aria-label={onSelectDate ? `Open ${label}` : label} className={style}>
              <span className="calendar-day-heading">
                <span>{day}</span>
                <span className="calendar-volume">{tradeLabel(entry.trades)}</span>
              </span>
              <strong className="calendar-value" data-long={exact.length > 12}>
                <span className="calendar-exact">{exact}</span>
                <span className="calendar-short">{compactMetricValue(value, metric)}</span>
                <span className="calendar-sign">{value === null ? '—' : value > 0 ? '+' : value < 0 ? '−' : '0'}</span>
              </strong>
            </button>
          )
        })}
      </div>
      {tradedDays.length > 0 && <ul className="calendar-daily-list">
        {tradedDays.map(({ date, day, entry }) => entry && (
          <li key={date}>
            <button type="button" disabled={!onSelectDate} onClick={() => onSelectDate?.(date)}>
              <time dateTime={date}>{day}</time>
              <span>{tradeLabel(entry.trades)}</span>
              <strong className={cellTone(entry, false, metric)}>{metricValue(entry, metric)}</strong>
            </button>
          </li>
        ))}
      </ul>}
    </div>
  )
}

interface YearGridProps {
  metric: CalendarMetric
  year: number
  entries: Map<string, CalendarDatum>
  onOpenMonth: (month: number) => void
  onSelectDate?: (date: string) => void
}

function YearGrid({ year, entries, metric, onOpenMonth, onSelectDate }: YearGridProps): ReactElement {
  return (
    <div className="calendar-year" role="group" aria-label={`${year} yearly performance calendar`}>
      {monthNames.map((monthName, month) => {
        const cells = buildMonthCells(year, month, entries)
        return (
          <section key={monthName} aria-labelledby={`calendar-month-${year}-${month}`}>
            <h3 id={`calendar-month-${year}-${month}`}>
              <button type="button" onClick={() => onOpenMonth(month)}>{monthName}<ChevronRight size={14} aria-hidden /></button>
            </h3>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((cell) => {
                const hasTrades = !cell.outside && cell.entry !== null
                const sharedClass = `calendar-mini-day grid min-w-0 place-items-center rounded-control border font-mono text-ui-meta tabular-nums ${cellTone(cell.entry, cell.outside, metric)}`
                if (!hasTrades) return <div key={cell.date} aria-hidden="true" className={sharedClass}>{cell.day}</div>
                return (
                  <button
                    key={cell.date}
                    type="button"
                    aria-label={`Open ${cell.date}, ${tradeLabel(cell.entry?.trades ?? 0)}`}
                    title={cell.entry ? metricValue(cell.entry, metric) : undefined}
                    onClick={() => onSelectDate ? onSelectDate(cell.date) : onOpenMonth(month)}
                    className={`${sharedClass} transition-colors hover:brightness-125`}
                  >
                    {cell.day}
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function PerformanceCalendar({ entries, initialDate, context, onSelectDate }: PerformanceCalendarProps): ReactElement {
  const initialCursor = useMemo(() => parseDateKey(initialDate), [initialDate])
  const [cursor, setCursor] = useState<CalendarCursor>(initialCursor)
  const [metric, setMetric] = useState<CalendarMetric>('dollar')
  const [view, setView] = useState<CalendarView>('month')
  const entryMap = useMemo(() => new Map(entries.map((entry) => [entry.date, entry])), [entries])

  const shiftMonth = (amount: number): void => {
    setCursor((current) => {
      const date = new Date(Date.UTC(current.year, current.month + amount, 1))
      return { year: date.getUTCFullYear(), month: date.getUTCMonth() }
    })
  }
  const shiftYear = (amount: number): void => setCursor((current) => ({ ...current, year: current.year + amount }))
  const changeMetric = (event: ChangeEvent<HTMLSelectElement>): void => setMetric(event.target.value as CalendarMetric)
  const openMonth = (month: number): void => {
    setCursor((current) => ({ ...current, month }))
    setView('month')
  }

  return (
    <section className="performance-calendar" aria-labelledby="performance-calendar-title">
      <div className="calendar-heading">
        <h2 id="performance-calendar-title" className="text-ui-section font-semibold">Performance calendar</h2>
        {context && <span className="text-ui-table text-muted">{context}</span>}
      </div>
      <div className="calendar-body">
        <div className="calendar-controls">
          <div className="calendar-period">
            {view === 'month' && <div>
              <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="tool-button"><ChevronLeft size={17} /></button>
              <span>{monthNames[cursor.month]}</span>
              <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="tool-button"><ChevronRight size={17} /></button>
            </div>}
            <div>
              <button type="button" aria-label="Previous year" onClick={() => shiftYear(-1)} className="tool-button"><ChevronLeft size={17} /></button>
              <span>{cursor.year}</span>
              <button type="button" aria-label="Next year" onClick={() => shiftYear(1)} className="tool-button"><ChevronRight size={17} /></button>
            </div>
            <span role="status" aria-label="Calendar period" className="sr-only" aria-live="polite">
              {view === 'month' ? `${monthNames[cursor.month]} ${cursor.year}` : String(cursor.year)}
            </span>
          </div>
          <div className="calendar-options">
            <label className="relative min-w-0">
              <span className="sr-only">Calendar metric</span>
              <select value={metric} onChange={changeMetric} className="field-input w-full appearance-none pr-8!">
                <option value="dollar">Dollar Profit</option>
                <option value="percent">% Profit</option>
                <option value="riskReward">Risk Reward</option>
              </select>
              <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
            </label>
            <div className="calendar-switch" role="group" aria-label="Calendar view">
              <button type="button" aria-label="Month view" aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
              <button type="button" aria-label="Year view" aria-pressed={view === 'year'} onClick={() => setView('year')}>Year</button>
            </div>
          </div>
        </div>
        {view === 'month'
          ? <MonthGrid year={cursor.year} month={cursor.month} entries={entryMap} metric={metric} onSelectDate={onSelectDate} />
          : <YearGrid year={cursor.year} metric={metric} entries={entryMap} onOpenMonth={openMonth} onSelectDate={onSelectDate} />}
      </div>
    </section>
  )
}
