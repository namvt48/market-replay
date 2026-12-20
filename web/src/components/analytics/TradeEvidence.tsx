import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { closedPoints, type TradePoint } from './report-model'
import { runReport } from './report-client'
import type { AnalyticsPerformance } from '../../api/analytics'
import type { ClosedTrade } from '../../api/types'
import { chartTimezoneIntlContext, formatChartTime, timezoneLabel, type ChartTimezone } from '../../replay/chart-timezone'
import { DetailDialog } from '../ui/DetailDialog'
import { AnalyticsInfoTip } from './AnalyticsFloatingTooltip'
import { useAnalyticsResource } from './use-analytics-resource'

export const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const signedDollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', signDisplay: 'exceptZero' })
export const resultTone = (value: number) => value > 0 ? 'text-profit-bright' : value < 0 ? 'text-loss-bright' : 'text-ink'

export interface TradeGroup {
  match?: (trade: TradePoint, threshold: number) => boolean
  journal?: (trade: ClosedTrade, entryHour: number, utcHour: number) => boolean
  eligibleCount?: number
  eligibleSlice?: [number, number]
  weekday?: string
  date?: string
  expected?: number
  evidence?: ReadonlyMap<string, number>
  unit?: string
}

interface Selection extends TradeGroup { label: string }
const OpenTrades = createContext<((group: Selection) => void) | null>(null)
export function useOpenTrades() { return useContext(OpenTrades) }

interface EvidenceButtonProps { label: string; group?: TradeGroup; children: ReactNode; className?: string }
export function EvidenceButton({ label, group, children, className = '' }: EvidenceButtonProps) {
  const open = useOpenTrades()
  if (!open || !group || group.expected === 0) return className ? <span className={className}>{children}</span> : children
  return <button type="button" className={'analytics-link ' + className} aria-haspopup="dialog" aria-label={'View trades: ' + label}
    onClick={() => open({ ...group, label })}>{children}</button>
}

interface MeasureProps {
  label: string
  value: string
  help: string
  detail?: string
  tone?: string
  group?: TradeGroup
}
export function Measure({ label, value, help, detail, tone = 'text-ink', group }: MeasureProps) {
  const missing = value === '—' || value === 'N/A'
  return <div className="min-w-0 px-4 py-3">
    <div className="flex items-center gap-1 text-ui-table font-medium text-muted"><span>{label}</span><AnalyticsInfoTip label={label}>{help}</AnalyticsInfoTip></div>
    <EvidenceButton label={label} group={missing ? undefined : group} className={'analytics-value ' + (missing ? 'text-muted' : tone)}>{value}</EvidenceButton>
    {detail && <p className="mt-1 text-ui-meta text-muted">{detail}</p>}
  </div>
}

interface EvidenceProps { performance: AnalyticsPerformance; timezone: ChartTimezone; threshold: number; children: ReactNode }
export function TradeEvidence({ performance, timezone, threshold, children }: EvidenceProps) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const close = useCallback(() => setSelection(null), [])
  const open = useCallback((group: Selection) => {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSelection(group)
  }, [])
  return <OpenTrades.Provider value={open}>
    {children}
    {selection && <DetailDialog titleId="analytics-trades-title" returnFocusRef={trigger} contentClassName="sm:!w-[min(960px,calc(100vw-2rem))]"
      title={<><h2 className="truncate text-ui-section font-semibold text-ink" id="analytics-trades-title">{selection.label}</h2>
        <p className="truncate text-ui-table text-muted">{performance.source.title} · {timezoneLabel(timezone)} · Recorded closes</p></>}
      status={null} onClose={close}>
      <TradeTable selection={selection} performance={performance} timezone={timezone} threshold={threshold} />
    </DetailDialog>}
  </OpenTrades.Provider>
}

interface TableProps extends Omit<EvidenceProps, 'children'> { selection: Selection }
function TradeTable({ performance, timezone, threshold, selection }: TableProps) {
  const [page, setPage] = useState(0)
  const load = useCallback((signal: AbortSignal) => runReport('trades', { id: performance.source.id }, signal), [performance.source.id])
  const journal = useAnalyticsResource(true, load)
  const points = useMemo(() => closedPoints(performance), [performance])
  const rows = useMemo(() => {
    const latest = new Map<string, ClosedTrade>()
    if (journal.status === 'success') {
      for (const trade of journal.data) latest.set(trade.id, trade)
    }
    const scale = performance.source.type === 'live' ? 1000 : 1
    const { timeZone, offsetSeconds } = chartTimezoneIntlContext(timezone)
    const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone })
    const day = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone })
    const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone })
    const eligible = selection.eligibleSlice ? points.filter(p => p.rr !== null) : points
    if (selection.eligibleSlice && selection.eligibleCount !== eligible.length) return []
    const sample = selection.eligibleSlice ? eligible.slice(...selection.eligibleSlice) : eligible
    return sample.flatMap(point => {
      if (selection.match && !selection.match(point, threshold)) return []
      if (selection.weekday && (point.closed === null || weekday.format((point.closed + offsetSeconds) * 1000) !== selection.weekday)) return []
      if (selection.date && (point.closed === null || !day.format((point.closed + offsetSeconds) * 1000).startsWith(selection.date))) return []
      const current = latest.get(point.id)
      const trade = current && current.realizedCents === point.cents && Math.trunc(current.exitTs / scale) === point.closed ? current : null
      const entry = trade ? Math.trunc(trade.entryTs / scale) : null
      if (selection.journal && (!trade || entry === null || !selection.journal(trade, Number(hour.format((entry + offsetSeconds) * 1000)), new Date(entry * 1000).getUTCHours()))) return []
      return [{ point, trade, entry }]
    })
  }, [points, performance.source.type, selection, timezone, threshold, journal])
  const offset = page * 50
  const pending = journal.status === 'loading' || journal.status === 'idle'
  const partial = selection.expected != null && rows.length !== selection.expected
  return <div className="px-4 pb-4">
    <div className="flex min-h-[var(--ui-panel)] flex-wrap items-center justify-between gap-2 py-2 text-ui-table text-muted">
      {selection.journal && journal.status !== 'success' ? <span role="status">{pending ? 'Loading trade group…' : 'This group requires journal details.'}</span> : <span role="status">{rows.length} matching trades</span>}
      {journal.status === 'error' ? <button className="secondary-button" onClick={journal.retry}>Journal details unavailable · Retry</button>
        : pending ? <span>Checking journal…</span> : partial || rows.some(row => !row.trade) ? <span className="text-caution-bright">Incomplete match. Refresh the report to check for journal changes.</span> : null}
    </div>
    {rows.length > 0 && <div className="overflow-x-auto"><table data-matches="" className="analytics-table" aria-label="Matching closed trades">
      <thead><tr><th>Trade</th><th>Instrument</th><th>Side</th><th>Entry</th><th>Close</th><th>Net P&amp;L</th><th>Realized R</th>{selection.evidence && <th>{selection.unit}</th>}</tr></thead>
      <tbody>{rows.slice(offset, offset + 50).map(({ point, trade, entry }) => <tr key={point.id}>
        <th scope="row" title={point.id}><span className="block max-w-32 truncate">{point.id}</span></th>
        <td className="!text-left !font-sans">{trade?.symbol ?? '—'}</td><td className="!text-left !font-sans capitalize">{trade?.side ?? '—'}</td>
        <td>{entry === null ? '—' : formatChartTime(entry, timezone, true, true)}</td><td>{point.closed === null ? '—' : formatChartTime(point.closed, timezone, true, true)}</td>
        <td className={resultTone(point.cents)}>{signedDollars.format(point.cents / 100)}</td><td>{point.rr === null ? '—' : point.rr.toFixed(2) + 'R'}</td>
        {selection.evidence && <td>{selection.evidence.get(point.id)?.toFixed(2) ?? '—'}</td>}
      </tr>)}</tbody>
    </table></div>}
    {rows.length > 50 && <div className="mt-3 flex items-center justify-end gap-3 text-ui-table">
      <button className="secondary-button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
      <span>{offset + 1}–{Math.min(offset + 50, rows.length)} of {rows.length}</span>
      <button className="secondary-button" disabled={offset + 50 >= rows.length} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </div>
}
