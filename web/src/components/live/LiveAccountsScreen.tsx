import { ArrowLeft, BarChart3, ChevronDown, NotebookPen, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createSession, deleteSession, fetchSessions, fetchTrades, patchSession } from '../../api/client'
import type { ClosedTrade, ReplaySession } from '../../api/types'
import { fetchAnalyticsPerformance, fetchAnalyticsSources } from '../../api/analytics'
import type { AnalyticsPerformance, AnalyticsSource } from '../../api/analytics'
import { createLiveTemplate, loadLiveTemplates } from '../../store/live-store'
import type { LiveTemplate } from '../../store/live-store'
import { LiveJournalDetail, StatCard } from './LiveJournalDetail'
import { TemplateEditor } from './TemplateEditor'
import { JournalComposer } from './JournalComposer'
import { PerformanceCalendar } from '../analytics/PerformanceCalendar'
import { LineChart } from '../analytics/InteractiveAnalyticsCharts'
import { mergeLiveCalendars, type AccountStage, type LiveCalendarReport } from './live-calendar'
import { DetailDialog } from '../ui/DetailDialog'

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})
const pnlMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const calendarDate = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
const calendarTime = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })

// Default $10,000 starting balance, matching the live journal default.
const DEFAULT_BALANCE_CENTS = 1_000_000

interface AccountRow {
  session: ReplaySession
  source: AnalyticsSource | undefined
  report: LiveCalendarReport | undefined
  stage: AccountStage
  equity: number[]
}

interface CalendarDayState {
  date: string
  status: 'loading' | 'ready' | 'error'
  accounts: { session: ReplaySession; trades: ClosedTrade[] }[]
}

function tradeDayKey(trade: ClosedTrade): string {
  const timestamp = trade.exitTs < 100_000_000_000 ? trade.exitTs * 1000 : trade.exitTs
  return new Date(timestamp).toISOString().slice(0, 10)
}

function pnlLabel(value: number): string {
  const formatted = pnlMoney.format(Math.abs(value))
  return value > 0 ? `+${formatted}` : value < 0 ? `−${formatted}` : formatted
}

function CalendarDayDialog({ day, onClose }: { day: CalendarDayState; onClose: () => void }) {
  const title = calendarDate.format(new Date(`${day.date}T12:00:00Z`))
  return (
    <DetailDialog
      titleId="live-calendar-day-heading"
      title={<h2 id="live-calendar-day-heading" className="text-ui-title font-semibold text-ink">Trades · {title}</h2>}
      status={<span className="rounded-control bg-surface-2 px-2 py-1 text-ui-meta font-medium text-muted">{day.status === 'ready' ? `${day.accounts.reduce((count, account) => count + account.trades.length, 0)} trades` : day.status === 'error' ? 'Unavailable' : 'Loading'} · Read-only</span>}
      onClose={onClose}
    >
      <section className="p-4 sm:p-5">
        {day.status === 'loading' ? <p role="status" className="py-10 text-center text-ui-body text-muted">Loading trades for this day…</p> : null}
        {day.status === 'error' ? <p role="alert" className="py-10 text-center text-ui-body text-loss-bright">Unable to load this day’s trade history. Try again.</p> : null}
        {day.status === 'ready' && day.accounts.length === 0 ? <p className="py-10 text-center text-ui-body text-muted">No trade records found for this day.</p> : null}
        {day.status === 'ready' ? <ul className="space-y-3">{day.accounts.map(({ session, trades }) => (
          <li key={session.id} className="overflow-hidden rounded-control border border-line bg-surface-0">
            <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5"><strong className="min-w-0 truncate text-ui-control font-semibold text-ink">{session.name || 'Live account'}</strong><span className="text-ui-meta text-muted">{trades.length} trades</span></div>
            <ul className="divide-y divide-line">{trades.map((trade) => {
              const exitTimestamp = trade.exitTs < 100_000_000_000 ? trade.exitTs * 1000 : trade.exitTs
              const realized = trade.realizedCents / 100
              return <li key={trade.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5"><span className="min-w-0"><strong className="block truncate text-ui-body font-semibold text-ink">{trade.symbol} · {trade.side === 'long' ? 'Long' : 'Short'}</strong><time dateTime={new Date(exitTimestamp).toISOString()} className="mt-0.5 block font-mono text-ui-meta text-muted">{calendarTime.format(new Date(exitTimestamp))} UTC · {trade.qty} qty</time></span><strong className={`font-mono text-ui-control tabular-nums ${realized > 0 ? 'text-profit-bright' : realized < 0 ? 'text-loss-bright' : 'text-muted'}`}>{pnlLabel(realized)}</strong></li>
            })}</ul>
          </li>
        ))}</ul> : null}
      </section>
    </DetailDialog>
  )
}

export function LiveAccountsScreen() {
  const [sessions, setSessions] = useState<ReplaySession[]>([])
  const [sources, setSources] = useState<AnalyticsSource[]>([])
  const [reports, setReports] = useState<LiveCalendarReport[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [creating, setCreating] = useState(false)
  const [draftOpen, setDraftOpen] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const detailTrigger = useRef<HTMLButtonElement>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [templates, setTemplates] = useState<LiveTemplate[]>(() => loadLiveTemplates())
  const [editorOpen, setEditorOpen] = useState(false)
  const [composerTarget, setComposerTarget] = useState<{ sessionId: string; templateId: string } | null>(null)
  const [calendarDay, setCalendarDay] = useState<CalendarDayState | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [allSources, allSessions] = await Promise.all([fetchAnalyticsSources(), fetchSessions()])
      const live = allSessions.filter((session) => session.kind === 'live')
      const settled = await Promise.allSettled(live.map((session) => fetchAnalyticsPerformance('live', session.id, 5, 'UTC')))
      setSessions(live)
      setSources(allSources)
      setReports(settled
        .filter((result): result is PromiseFulfilledResult<AnalyticsPerformance> => result.status === 'fulfilled')
        .map((result) => result.value))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const rows = useMemo<AccountRow[]>(() => sessions.map((session) => {
    const source = sources.find((candidate) => candidate.id === session.id)
    const report = reports.find((candidate) => candidate.source.id === session.id)
    const stage: AccountStage = session.config?.stage === 'funded' ? 'funded' : 'eval'
    const equity = report?.equityCurve?.length
      ? report.equityCurve.filter((point) => point.closedAt).map((point) => point.balance)
      : []
    return { session, source, report, stage, equity }
  }), [sessions, sources, reports])

  const calendar = useMemo(() => mergeLiveCalendars(reports), [reports])

  const detail = useMemo(() => sessions.find((session) => session.id === detailId) ?? null, [sessions, detailId])
  const detailStage: AccountStage = detail?.config?.stage === 'funded' ? 'funded' : 'eval'

  const handleCreate = async () => {
    const name = draftName.trim()
    if (!name || creating) return
    setActionError('')
    setCreating(true)
    try {
      await createSession('LIVE', '1d', Math.floor(Date.now() / 1000), {
        kind: 'live',
        initialBalanceCents: DEFAULT_BALANCE_CENTS,
        name,
      })
      setDraftName('')
      setDraftOpen(false)
      await refresh()
    } catch {
      setActionError('Could not create the account. Check your connection and try again.')
    } finally {
      setCreating(false)
    }
  }

  const handleToggleStage = async (session: ReplaySession, next: AccountStage) => {
    setActionError('')
    try {
      await patchSession(session.id, { config: { ...(session.config ?? {}), stage: next } })
      await refresh()
    } catch {
      setActionError('Could not change the account stage. Try again.')
    }
  }

  const handleDeleteDetail = async () => {
    if (!detailId) return
    setActionError('')
    try {
      await deleteSession(detailId)
    } catch {
      setActionError('Could not delete the account. Try again.')
      return
    }
    setDetailId(null)
    setExpandedId((current) => current === detailId ? null : current)
    await refresh()
  }

  const openCalendarDay = async (date: string) => {
    const liveSessions = [...sessions]
    setCalendarDay({ date, status: 'loading', accounts: [] })
    const loaded = await Promise.allSettled(liveSessions.map(async (session) => ({ session, trades: (await fetchTrades(session.id)).filter((trade) => tradeDayKey(trade) === date) })))
    const accounts = loaded
      .filter((result): result is PromiseFulfilledResult<{ session: ReplaySession; trades: ClosedTrade[] }> => result.status === 'fulfilled')
      .map((result) => result.value)
      .filter((account) => account.trades.length > 0)
    setCalendarDay((current) => current?.date === date ? { date, status: loaded.some((result) => result.status === 'rejected') ? 'error' : 'ready', accounts } : current)
  }

  return (
    <div className="analytics-root h-full min-h-0 overflow-y-auto overscroll-contain bg-surface-0 text-ink">
      <header className="sticky top-0 z-10 border-b border-line bg-surface-1">
        <div className="mx-auto flex min-h-(--ui-toolbar) max-w-[126rem] flex-wrap items-center gap-3 px-(--ui-gutter) py-3">
          <a href="/" className="tool-button" aria-label="Back to workspace" title="Back to workspace">
            <ArrowLeft size={16} />
          </a>
          <h1 className="text-ui-page font-semibold tracking-tight">Live accounts</h1>
          <span className="shrink-0 rounded-control bg-profit/10 px-2 py-1 text-ui-meta font-semibold text-profit-bright">LIVE</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button type="button" className="secondary-button" aria-label="Create stats template" onClick={() => { createLiveTemplate('Untitled stats template'); setTemplates(loadLiveTemplates()); setEditorOpen(true) }}>
              <Plus size={16} /> Stats template
            </button>
            <button type="button" className="primary-button gap-2" aria-label="Create live account" onClick={() => { setActionError(''); setDraftOpen((open) => !open) }} aria-expanded={draftOpen}>
              <Plus size={16} /> New account
            </button>
          </div>
        </div>
        {draftOpen && (
          <div className="border-t border-line bg-surface-0">
            <form className="mx-auto flex max-w-[126rem] flex-wrap items-center gap-2 px-(--ui-gutter) py-3" onSubmit={(event) => { event.preventDefault(); void handleCreate() }}>
              <label className="contents">
                <span className="text-ui-table text-muted">Account name</span>
                <input className="field-input min-w-36 max-w-md flex-1" placeholder="Account name" value={draftName} onChange={(event) => setDraftName(event.target.value)} autoFocus />
              </label>
              <button type="submit" className="primary-button" disabled={creating || !draftName.trim()}>{creating ? 'Creating…' : 'Create'}</button>
              <button type="button" className="secondary-button" onClick={() => { setDraftOpen(false); setDraftName(''); setActionError('') }}>Cancel</button>
            </form>
          </div>
        )}
        {actionError && !detail && <p role="alert" className="px-(--ui-gutter) pb-3 text-ui-body text-loss-bright">{actionError}</p>}
      </header>

      <main className="mx-auto w-full max-w-[126rem] p-(--ui-gutter)">
        {loading && !sessions.length ? (
          <div role="status" className="ui-loading text-ui-body">Loading accounts…</div>
        ) : error ? (
          <div role="alert" className="grid place-items-center gap-3 py-24 text-ui-body text-muted">
            <p>{error}</p>
            <button type="button" className="secondary-button" onClick={() => void refresh()}>Retry</button>
          </div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(24rem,34%)_minmax(0,1fr)]">
            <section aria-label="Accounts" className="min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-11rem)] lg:overflow-auto">
              <h2 className="mb-2 flex items-center gap-2 text-ui-section font-semibold">Accounts <span className="font-mono text-ui-body text-muted">{rows.length}</span></h2>
              {rows.length === 0 ? (
                <div className="grid place-items-center border-y border-line bg-surface-1 px-4 py-12 text-center">
                  <div>
                    <NotebookPen size={28} className="mx-auto text-dim" />
                    <p className="mt-3 text-ui-title font-medium">No live accounts yet</p>
                    <p className="mx-auto mt-1 max-w-xs text-ui-body text-muted">Create an account to log closed positions and review your trading days.</p>
                    {!draftOpen && <button type="button" className="secondary-button mt-4" onClick={() => setDraftOpen(true)}>Create first account</button>}
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {rows.map(({ session, report, stage, equity }) => {
                    const expanded = expandedId === session.id
                    const name = session.name || 'Live account'
                    return (
                      <li key={session.id} className="bg-surface-1">
                        <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-3 py-3 ${expanded ? 'bg-active/10' : ''}`}>
                          <button type="button" onClick={() => setExpandedId(expanded ? null : session.id)}
                            aria-expanded={expanded} aria-label={`Show stats for ${name}`} title={name}
                            className="group flex min-h-(--ui-button) min-w-0 items-center gap-2 text-left hover:text-active-bright aria-expanded:text-active-bright">
                            <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted group-aria-expanded:rotate-180" />
                            <span className="truncate text-ui-title font-semibold">{name}</span>
                          </button>
                          <div className="text-right" aria-label={`Net P&L ${report ? pnlLabel(report.overview.totalPnl) : 'unavailable'}`}>
                            <span className="block text-ui-meta text-muted">Net P&amp;L</span>
                            <strong className={`block font-mono text-ui-title font-semibold tabular-nums ${report && report.overview.totalPnl > 0 ? 'text-profit-bright' : report && report.overview.totalPnl < 0 ? 'text-loss-bright' : 'text-muted'}`}>{report ? pnlLabel(report.overview.totalPnl) : '—'}</strong>
                          </div>
                          <div className="col-span-2 flex flex-wrap items-center gap-2">
                            <button type="button" onClick={() => void handleToggleStage(session, stage === 'eval' ? 'funded' : 'eval')}
                              title={stage === 'eval' ? 'Mark as funded' : 'Mark as evaluation'}
                              aria-label={`Mark ${name} ${stage === 'eval' ? 'funded' : 'eval'}`}
                              className={`inline-flex min-h-(--ui-button) min-w-20 shrink-0 items-center justify-center gap-1 rounded-control border border-transparent px-2 text-ui-meta font-semibold hover:border-current ${stage === 'eval' ? 'bg-evaluation/10 text-evaluation' : 'bg-profit/10 text-profit-bright'}`}>
                              {stage === 'eval' ? 'EVAL' : 'FUNDED'}
                            </button>
                            <a href={`/analytics?analytics=${encodeURIComponent(session.id)}&sourceType=live`} className="secondary-button ml-auto" aria-label={`Open analytics for ${name}`}><BarChart3 size={16} />Analytics</a>
                            <button type="button" onClick={(event) => { detailTrigger.current = event.currentTarget; setActionError(''); setDetailId(session.id); setExpandedId(null) }}
                              aria-label={`Open details for ${name}`} className="secondary-button">
                              <NotebookPen size={16} />Journal
                            </button>
                          </div>
                        </div>
                        {expanded && (
                          <div className="border-t border-line">
                            <dl className="grid grid-cols-2 gap-px bg-line">
                              <StatCard label="Total PnL" value={report ? dollars.format(report.overview.totalPnl) : '—'} tone={report && report.overview.totalPnl >= 0 ? 'text-profit-bright' : 'text-loss-bright'} />
                              <StatCard label="Win rate" value={report ? `${report.overview.winRate.toFixed(1)}%` : '—'} />
                              <StatCard label="Trades" value={report ? String(report.overview.totalTrades) : '—'} />
                              <StatCard
                                label="Avg R"
                                value={report ? `${report.riskReward.averageRr >= 0 ? '+' : ''}${report.riskReward.averageRr.toFixed(2)}R` : '—'}
                                tone={report && report.riskReward.averageRr < 0 ? 'text-loss-bright' : 'text-ink'}
                              />
                            </dl>
                            <div className="border-t border-line bg-surface-1 p-3">
                              <h4 className="mb-2 text-ui-body font-semibold text-ink">Equity</h4>
                              {equity.length > 0
                                ? <LineChart compact values={equity} fillArea ariaLabel={`Equity curve for ${name}`} />
                                : <p className="py-8 text-center text-ui-body text-muted">{report ? 'No closed trades yet.' : 'Account statistics are unavailable.'}</p>}
                            </div>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section aria-label="Performance calendar" className="min-w-0 [&_[aria-label$='yearly_performance_calendar']]:grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
              {reports.length < sessions.length && <p role="alert" className="mb-2 flex flex-wrap items-center gap-3 text-ui-table text-caution-bright">
                Some accounts are missing from the calendar. <button type="button" className="secondary-button" disabled={loading} onClick={() => void refresh()}>Retry</button>
              </p>}
              <p className="mb-1 sm:float-right sm:mt-1 text-ui-table text-muted">All accounts · UTC</p>
              <PerformanceCalendar entries={calendar.entries} initialDate={calendar.initialDate} onSelectDate={(date) => void openCalendarDay(date)} />
            </section>
          </div>
        )}
      </main>

      {detail && (
        <LiveJournalDetail
          returnFocusRef={detailTrigger}
          actionError={actionError}
          sessionId={detail.id}
          title={detail.name || 'Live account'}
          stage={detailStage}
          onClose={() => { setDetailId(null); setActionError('') }}
          onChanged={() => void refresh()}
          onDelete={() => void handleDeleteDetail()}
          onToggleStage={() => void handleToggleStage(detail, detailStage === 'eval' ? 'funded' : 'eval')}
          templates={templates}
          onCompose={(templateId) => { if (detailId) setComposerTarget({ sessionId: detailId, templateId }) }}
        />
      )}

      {composerTarget && detail && (
        <JournalComposer
          sessionId={composerTarget.sessionId}
          title={detail.name || 'Live account'}
          templateId={composerTarget.templateId}
          onClose={() => setComposerTarget(null)}
        />
      )}

      {editorOpen && <TemplateEditor onClose={() => { setEditorOpen(false); setTemplates(loadLiveTemplates()) }} />}
      {calendarDay ? <CalendarDayDialog day={calendarDay} onClose={() => setCalendarDay(null)} /> : null}
    </div>
  )
}
