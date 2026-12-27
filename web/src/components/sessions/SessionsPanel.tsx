import { BarChart3, BookOpen, ClipboardCheck, Copy, Clock3, Download, Eye, EyeOff, Flame, Pause, Pin, Play, Plus, Shuffle, Sunrise, Trash2 } from 'lucide-react'
import { useStation } from '../../store/workstation'
import { navigateMenu } from '../ui/menu-navigation'
import { canChangeSession, createReplay } from './copy-session'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { deleteEmptySessions, deleteSession, fetchEconWeek, fetchSessions, fetchTrades, patchSession } from '../../api/client'
import type { ClosedTrade, ReplaySession } from '../../api/types'
import { journalStats } from '../../replay/session-journal'
import { byExit } from './session-summary'
import type { EngineTrade } from '../../fill-engine/types'
import { useDismissableLayer } from '../../hooks/use-dismissable-layer'
import { replayEngine } from '../../replay/replay-engine'
import { addSessionCalendarDays, sessionDateValue, sessionTimeTimestamp } from '../../replay/session-date'
import { shortReplaySessionHash } from '../../replay/session-state'
import { intervalLabel } from '../../replay/timeframe-preferences'
import { useReplaySelector } from '../../replay/use-replay'
import { useUiStore } from '../../store/ui-store'
import { TradeHistoryTable } from '../trades/TradeHistoryTable'
import { tradeHistoryCsv } from './trade-history-csv'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { formatChartDate, formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { replaySessionDisplayName } from '../../sources/source-name'
import { SourceNameEditor } from '../sources/SourceNameEditor'
import { DetailDialog } from '../ui/DetailDialog'
import { LineChart } from '../analytics/InteractiveAnalyticsCharts'
import { ReplaySessionDialog } from './ReplaySessionDialog'
import { QuickList, SessionManager, SessionStatus, type SessionActions } from './SessionManager'
import { canDelete, durationLabel, money, pnlTone, sessionStatus, signedMoney, useSealedSessions, useSessionShelf } from './session-library'

const noTrades: EngineTrade[] = []

interface DetailHistory {
  session: ReplaySession
  trades: ClosedTrade[] | null
}

// A refresh replaces the session objects, invalidating their histories even
// if two writes landed in the same second. Keep just a few inspected journals.
function useDetailHistory(session: ReplaySession | null, live: EngineTrade[] | null) {
  const cache = useRef(new Map<ReplaySession, Promise<ClosedTrade[]>>())
  const [result, setResult] = useState<DetailHistory | null>(null)
  const [attempt, setAttempt] = useState(0)
  const target = session && !session.sealed && !live && session.tradeCount !== 0 ? session : null
  useEffect(() => {
    if (!target) return
    const entries = cache.current
    let pending = entries.get(target)
    if (!pending) {
      if (entries.size >= 4) {
        const oldest = entries.keys().next().value
        if (oldest) entries.delete(oldest)
      }
      pending = fetchTrades(target.id)
      entries.set(target, pending)
    }
    let current = true
    void pending.then((trades) => {
      if (current) setResult({ session: target, trades })
    }, () => {
      if (entries.get(target) === pending) entries.delete(target)
      if (current) setResult({ session: target, trades: null })
    })
    return () => { current = false }
  }, [target, attempt])
  const history = target && result?.session === target ? result : null
  return {
    trades: live ?? history?.trades ?? noTrades,
    loading: !!target && !history,
    failed: history?.trades === null,
    retry: () => { setResult(null); setAttempt((value) => value + 1) },
  }
}

function downloadTradeHistory(session: ReplaySession, trades: EngineTrade[]): void {
  const blob = new Blob([tradeHistoryCsv(session, trades)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  const safeName = replaySessionDisplayName(session).replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '')
  anchor.download = `${safeName || shortReplaySessionHash(session.id)}-trades.csv`
  anchor.click()
  queueMicrotask(() => URL.revokeObjectURL(url))
}

interface SessionDetailsProps {
  session: ReplaySession
  trades: EngineTrade[]
  loading: boolean
  failed: boolean
  retry: () => void
  current: boolean
  deleting: boolean
  onRename: (name: string) => Promise<void>
  onDelete: () => Promise<void>
  onActivate: () => Promise<void>
  onReview: () => void
  onReviewTrade: (tradeId: string) => void
  onClose: () => void
  returnFocusRef: RefObject<HTMLElement | null>
  timezone: ChartTimezone
}

// Keep price updates local: changing unrealized P&L must not redraw the
// closed-trade chart or the entire history table.
function ActiveEquity({ session }: Pick<SessionDetailsProps, 'session'>) {
  const equity = useReplaySelector((snapshot) => snapshot.sessionEquityCents ?? snapshot.fill?.equityCents)
  return money.format((equity ?? session.equityCents) / 100)
}

function SessionDetails({ session, trades, loading, failed, retry, current, deleting, onRename, onDelete, onActivate, onReview, onReviewTrade, onClose, returnFocusRef, timezone }: SessionDetailsProps) {
  const masked = useMaskedResults(current)
  const finished = sessionStatus(session, current) === 'Locked'
  const liveStart = useReplaySelector(({ fill }) => fill && fill.equityCents - fill.realizedCents - fill.unrealizedCents)
  const stats = journalStats(trades)
  const pending = loading || failed
  const count = pending ? session.tradeCount : stats.trades
  const netCents = pending ? session.netCents : stats.netCents
  const winRate = pending ? session.winRate : stats.winRate
  const startCents = current && liveStart != null ? liveStart : session.initialBalanceCents ?? session.equityCents - stats.netCents
  const equityCurve = useMemo(() => {
    const values = [startCents / 100]
    const labels = [formatChartDate(session.startTs, timezone)]
    let equity = startCents
    let peak = equity
    let maximum = 0
    for (const trade of byExit(trades)) {
      equity += trade.realizedCents
      peak = Math.max(peak, equity)
      if (peak > 0) maximum = Math.max(maximum, (peak - equity) / peak)
      values.push(equity / 100)
      labels.push(formatChartDate(trade.exitTs, timezone))
    }
    return { values, labels, maximum }
  }, [startCents, session.startTs, timezone, trades])
  const historyRows = useMemo(() => trades.map((trade) => ({
    id: trade.id, symbol: trade.symbol, side: trade.side, qty: trade.qty,
    entryTime: trade.entryTs, exitTime: trade.exitTs, realizedCents: trade.realizedCents,
    mfeTicks: trade.mfeTicks, maeTicks: trade.maeTicks, rMultiple: trade.rMultiple,
  })), [trades])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      await action()
    } catch {
      setActionError('The session action could not be completed. Try again after persistence reconnects.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <DetailDialog
      titleId={`session-details-${session.id}`}
      contentClassName="session-details"
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      title={<div className="flex min-w-0 flex-wrap items-center gap-1"><h2 id={`session-details-${session.id}`} title={replaySessionDisplayName(session)} className="line-clamp-2 wrap-anywhere text-ui-title font-semibold text-ink">{replaySessionDisplayName(session)}</h2><SourceNameEditor currentName={session.name} defaultName={`#${shortReplaySessionHash(session.id)}`} sourceLabel="replay session" onSave={onRename} /></div>}
      status={<SessionStatus session={session} current={current} />}
    >
      <div className="p-4 sm:p-5">
      <p className="mb-3 text-ui-table text-muted">{session.symbol} · {intervalLabel(session.tf)} · {formatChartTime(session.cursorTs || session.startTs, timezone)}{session.studyPhase && ` · ${session.studyPhase}`}</p>
      {finished && <p className="mb-3 text-ui-body text-caution-bright">Research sample locked. Start a new session to continue practicing.</p>}
      {session.sealed ? <p className="text-ui-body text-muted">Holdout results sealed. <a className="text-active-bright" href="/research">Open Strategy Lab</a></p> : masked ? <p className="text-ui-body text-muted">Session results hidden by Psychology settings.</p> : <>
      <dl className="session-summary grid grid-cols-2 gap-px overflow-hidden rounded-control border border-line bg-line sm:grid-cols-4">
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Equity</dt><dd className="mt-1 break-all font-mono text-ui-title font-semibold tabular-nums text-ink">{current ? <ActiveEquity session={session} /> : money.format(session.equityCents / 100)}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Profit factor</dt><dd className="mt-1 break-all font-mono text-ui-title font-semibold tabular-nums text-ink">{stats.profitFactor === null ? '—' : stats.profitFactor.toFixed(2)}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Duration</dt><dd className="mt-1 break-all font-mono text-ui-title font-semibold tabular-nums text-ink">{durationLabel(session.cursorTs - session.startTs)}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Closed trades</dt><dd className="mt-1 break-all font-mono text-ui-title font-semibold tabular-nums text-ink">{count ?? '—'}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Win rate</dt><dd className="mt-1 break-all font-mono text-ui-title font-semibold tabular-nums text-ink">{count && winRate != null ? `${(winRate * 100).toFixed(0)}%` : '—'}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Average R</dt><dd className={`mt-1 break-all font-mono text-ui-title font-semibold tabular-nums ${stats.averageR !== null && stats.averageR < 0 ? 'text-loss-bright' : 'text-ink'}`}>{stats.averageR === null ? '—' : `${stats.averageR > 0 ? '+' : ''}${stats.averageR.toFixed(2)}R`}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Max drawdown</dt><dd className={`mt-1 break-all font-mono text-ui-title font-semibold tabular-nums ${equityCurve.maximum > 0 ? 'text-loss-bright' : 'text-ink'}`}>{trades.length ? `${(equityCurve.maximum * 100).toFixed(2)}%` : '—'}</dd></div>
        <div className="min-w-0 bg-surface-1 px-3 py-2"><dt className="text-ui-meta text-muted">Realized P&amp;L</dt><dd className={`mt-1 break-all font-mono text-ui-title font-semibold tabular-nums ${pnlTone(netCents)}`}>{signedMoney(netCents)}</dd></div>
      </dl>
      {!pending && <section className="mt-4 border-b border-line pb-3" aria-labelledby={`session-equity-curve-${session.id}`}>
        <h3 id={`session-equity-curve-${session.id}`} className="text-ui-body font-semibold text-ink">Equity curve</h3>
        <div className="mt-3 min-w-0 pb-1">
          <LineChart values={equityCurve.values} xLabels={equityCurve.labels} fillArea showPoints valueLabel="Equity" valueFormatter={(value) => money.format(value)} ariaLabel="Equity curve for this session" />
        </div>
      </section>}
      </>}
      <div className="session-detail-actions mt-4 flex w-full flex-wrap gap-2">
        {!current ? (
          <button type="button" disabled={busy || finished || session.sealed} onClick={() => void run(onActivate)} className="primary-button justify-center gap-1.5"><Play size={14} fill="currentColor" /> Resume</button>
        ) : (
          <button type="button" disabled={busy} onClick={() => void run(onActivate)} className="secondary-button justify-center gap-1.5"><Pause size={14} fill="currentColor" /> Pause</button>
        )}
        {!masked && <>
        <button type="button" disabled={session.sealed || loading || trades.length === 0} onClick={() => downloadTradeHistory(session, trades)} className="secondary-button justify-center" aria-label="Download session trade history as CSV"><Download size={14} />CSV</button>
        {!session.sealed && <a href={`/analytics?analytics=${encodeURIComponent(session.id)}&sourceType=session`} className="secondary-button justify-center" aria-label={`Open replay session ${replaySessionDisplayName(session)} analytics`}><BarChart3 size={14} />Analytics</a>}
        <button type="button" disabled={session.sealed} onClick={onReview} className="secondary-button justify-center"><ClipboardCheck size={14} />Review</button>
        </>}
        <button
          type="button"
          disabled={!canDelete(session, current) || busy || deleting}
          onClick={() => {
            if (!confirmDelete) {
              setConfirmDelete(true)
              return
            }
            void run(onDelete)
          }}
          className={`secondary-button justify-center px-3 ${confirmDelete ? 'border-loss/60 text-loss-bright' : ''}`}
          aria-label={confirmDelete ? `Confirm delete replay session ${shortReplaySessionHash(session.id)}` : `Delete replay session ${shortReplaySessionHash(session.id)}`}
        >
          <Trash2 size={14} /> {confirmDelete ? 'Confirm' : 'Delete'}
        </button>
      </div>
      {actionError ? <p role="alert" className="mt-3 border border-loss/30 bg-loss/8 px-3 py-2 text-ui-body text-loss-bright">{actionError}</p> : null}
      </div>
      {session.sealed || masked ? null : failed ? <div role="alert" className="flex items-center justify-between gap-3 border-t border-line p-4 text-ui-body text-loss-bright">
        Trade history could not be loaded.
        <button type="button" className="secondary-button" onClick={retry}>Retry</button>
      </div> : <TradeHistoryTable
        timezone={timezone}
        headingId={`session-trade-history-${session.id}`}
        loading={loading}
        trades={historyRows}
        onTradeClick={(trade) => onReviewTrade(trade.id)}
      />}
    </DetailDialog>
  )
}

interface SessionContextMenu {
  sessionId: string
  left: number
  top: number
  trigger: HTMLButtonElement
}

interface MenuProps {
  onDuplicate: () => void
  position: SessionContextMenu
  session: ReplaySession
  actions: SessionActions
  onDismiss: () => void
  onDelete: () => Promise<void>
  onReview: () => void
}

function useMaskedResults(current: boolean) {
  const { privacy, hideResults, hideBalance, hideWinRate } = useStation()
  return current && (privacy !== 'full' || hideResults || hideBalance || hideWinRate)
}

function SessionMenu({ position, session, actions, onDismiss, onDelete, onReview, onDuplicate }: MenuProps): ReactElement {
  const menu = useRef<HTMLDivElement>(null)
  const [confirming, setConfirming] = useState(false)
  const current = session.id === actions.activeId
  const masked = useMaskedResults(current)
  const pinned = actions.pinned.has(session.id)
  const restore = () => { onDismiss(); position.trigger.focus({ preventScroll: true }) }
  useDismissableLayer({ open: true, layerRef: menu, onDismiss: reason => reason === 'escape' ? restore() : onDismiss() })
  useEffect(() => { menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus() }, [])
  return createPortal(
    <div ref={menu} role="menu" aria-label={`${replaySessionDisplayName(session)} actions`}
      onKeyDown={event => {
        if (event.key === 'Tab') { event.preventDefault(); restore(); return }
        navigateMenu(event)
      }}
      style={{ left: position.left, top: position.top }}
      className="fixed z-[170] max-h-[calc(100dvh-1rem)] w-52 overflow-y-auto rounded-control border border-line-strong bg-surface-2 p-1 text-ui-control text-ink shadow-overlay [&>*]:flex [&>*]:min-h-(--ui-row) [&>*]:w-full [&>*]:items-center [&>*]:gap-2 [&>*]:rounded-control [&>*]:px-3 [&>*:disabled]:opacity-40 [&>*:hover]:bg-surface-3">
      <button type="button" role="menuitem" onClick={() => { onDismiss(); actions.inspect(session, position.trigger) }}><BookOpen size={16} />Session details</button>
      <button type="button" role="menuitem" onClick={() => { actions.togglePin(session.id); restore() }}><Pin size={16} />{pinned ? 'Unpin session' : 'Pin session'}</button>
      <button type="button" role="menuitem" disabled={!!actions.busyId || (!current && (session.sealed || sessionStatus(session, current) === 'Locked'))}
        onClick={() => { restore(); void actions.activate(session) }}>{current ? <><Pause size={16} />Pause session</> : <><Play size={16} />Resume session</>}</button>
      {!session.sealed && !session.studyPhase && <button type="button" role="menuitem" disabled={!!actions.busyId} onClick={onDuplicate}><Copy size={16} />Duplicate config</button>}
      {!session.sealed && !masked && <>
        <button type="button" role="menuitem" onClick={onReview}><ClipboardCheck size={16} />Review trades</button>
        <a role="menuitem" href={`/analytics?analytics=${encodeURIComponent(session.id)}&sourceType=session`}><BarChart3 size={16} />Analytics</a>
      </>}
      <button type="button" role="menuitem" className="text-loss-bright" disabled={!!actions.busyId || !canDelete(session, current)}
        onClick={() => { if (confirming) void onDelete(); else setConfirming(true) }}>
        <Trash2 size={16} />{confirming ? 'Confirm delete' : 'Delete session'}
      </button>
    </div>, document.body,
  )
}

export function SessionsPanel(): ReactElement {
  const { state: chartWorkspace } = useChartWorkspace()
  const openReview = useUiStore((state) => state.openReview)
  const blindReplay = useUiStore((state) => state.blindReplay)
  const setBlindReplay = useUiStore((state) => state.setBlindReplay)
  const replay = useReplaySelector((snapshot) => ({
    sessionId: snapshot.sessionId,
    sessionStatus: snapshot.sessionStatus,
    hasCursor: !!snapshot.cursorTs,
    symbol: snapshot.symbol,
    trades: snapshot.journal ?? snapshot.fill?.trades ?? null,
  }))
  const [drillBusy, setDrillBusy] = useState(false)
  const [sessions, setSessions] = useState<ReplaySession[]>([])
  const [detailSessionId, setDetailSessionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmCleanup, setConfirmCleanup] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)
  const [managerOpen, setManagerOpen] = useState(() => !blindReplay && new URLSearchParams(location.search).get('sessions') === '1')
  const [activating, setActivating] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<SessionContextMenu | null>(null)
  const [newSessionOpen, setNewSessionOpen] = useState(false)
  const [copySource, setCopySource] = useState<ReplaySession | null>(null)
  const refreshVersion = useRef(0)
  const detailTriggerRef = useRef<HTMLButtonElement>(null)
  const { shelf, warning, remember, togglePin } = useSessionShelf()
  const pinned = useMemo(() => new Set(shelf.pinned), [shelf.pinned])
  const activeId = replay.sessionStatus === 'active' ? replay.sessionId : null
  const busyId = activating ?? deletingId
  const managerVisible = managerOpen && !blindReplay
  const timezone = chartWorkspace.timezone
  const closeManager = useCallback(() => {
    setManagerOpen(false)
    setConfirmCleanup(false)
    const url = new URL(location.href)
    if (url.searchParams.get('sessions') === '1') {
      url.searchParams.delete('sessions')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    const version = refreshVersion.current + 1
    refreshVersion.current = version
    setLoading(true)
    try {
      // Evaluation accounts have their own lifecycle and UI. They share the
      // persistence API for journals/workspace recovery only; that backing
      // record must never appear as a duplicate replay Session.
      const ordered = (await fetchSessions({ summary: true })).filter((session) => session.kind === 'replay')
      ordered.sort((a, b) => b.updatedAt - a.updatedAt)
      if (version !== refreshVersion.current) return
      useSealedSessions.setState(new Set(ordered.filter(session => session.sealed).map(session => session.id)), true)
      setOffline(false)
      setSessions(ordered)
      if (ordered.length === 0 && new URLSearchParams(location.search).get('sessions') !== '1') {
        const ui = useUiStore.getState()
        if (!ui.sidebarUserToggled && ui.sidebarTab === 'sessions' && ui.sidebarOpen) {
          ui.setSidebarOpen(false, false)
        }
      }
      setDetailSessionId((current) => current && ordered.some((session) => session.id === current) ? current : null)
      setError(null)
    } catch {
      if (version !== refreshVersion.current) return
      setDetailSessionId(null)
      setContextMenu(null)
      setOffline(true)
      setError('Sessions are unavailable while persistence is offline.')
    } finally {
      if (version === refreshVersion.current) setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh, replay.sessionStatus, replay.sessionId])

  const remove = async (session: ReplaySession): Promise<void> => {
    setDeletingId(session.id)
    try {
      await deleteSession(session.id)
      setContextMenu(null)
      setDetailSessionId(null)
      await refresh()
    } finally {
      setDeletingId(null)
    }
  }

  const rename = async (session: ReplaySession, name: string): Promise<void> => {
    await patchSession(session.id, { name })
    await refresh()
  }

  const inspect: SessionActions['inspect'] = (session, trigger) => {
    detailTriggerRef.current = trigger
    remember(session.id)
    setDetailSessionId(session.id)
  }
  const review = (session: ReplaySession, tradeId?: string) => {
    if (session.sealed || blindReplay) return
    remember(session.id)
    closeManager()
    setContextMenu(null)
    setDetailSessionId(null)
    openReview({ id: session.id, type: 'session', title: replaySessionDisplayName(session) }, tradeId)
  }
  const activate = async (session: ReplaySession): Promise<void> => {
    if (busyId || offline || blindReplay || sessionStatus(session, activeId === session.id) === 'Locked') return
    if (activeId !== session.id && (session.sealed || (replay.hasCursor && !canChangeSession()))) {
      setError('End the locked replay or clear open risk before switching sessions.')
      setDetailSessionId(null)
      return
    }
    setActivating(session.id)
    setError(null)
    try {
      if (activeId === session.id) {
        await replayEngine.pauseReplaySession()
        const snapshot = replayEngine.getSnapshot()
        if (snapshot.sessionId === session.id && snapshot.sessionStatus === 'active') setError(snapshot.error || 'Could not pause this session. Check your connection and try again.')
      } else {
        if (!replay.sessionId && replay.trades?.length && !window.confirm('Resume this session? Unsaved temporary trades will be lost.')) return
        await replayEngine.resumeSession(session)
        const snapshot = replayEngine.getSnapshot()
        if (snapshot.sessionId !== session.id || snapshot.sessionStatus !== 'active') {
          setError(snapshot.error || 'Could not resume this replay. Check the session and try again.')
          setDetailSessionId(null)
          return
        }
        remember(session.id)
        closeManager()
      }
      setDetailSessionId(null)
    } catch {
      setError('The session could not be updated. Check the connection and retry.')
      setDetailSessionId(null)
    } finally {
      setActivating(null)
    }
  }
  const openMenu: SessionActions['openMenu'] = (session, trigger, x, y) => {
    const rect = trigger.getBoundingClientRect()
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    setContextMenu({ sessionId: session.id, trigger,
      left: Math.max(8, Math.min(x ?? rect.left, window.innerWidth - rem * 13 - 8)),
      top: Math.max(8, Math.min(y ?? rect.bottom, window.innerHeight - rem * 23 - 8)),
    })
  }
  const actions = { activeId, busyId, pinned, recent: shelf.recent, togglePin, inspect, openMenu, activate, menuId: contextMenu?.sessionId }
  const emptyLegacyCount = useMemo(() => sessions.filter(session => !session.sealed && !session.studyPhase && session.status !== 'active' &&
    session.cursorTs === session.startTs && session.equityCents === 0 && Object.keys(session.config ?? {}).length === 0).length, [sessions])
  const contextSession = contextMenu && !blindReplay ? sessions.find(session => session.id === contextMenu.sessionId) : null
  const detailSession = detailSessionId && !blindReplay ? sessions.find(session => session.id === detailSessionId) : null
  useEffect(() => {
    if (!blindReplay) return
    setCopySource(null)
    setNewSessionOpen(false)
    setDetailSessionId(null)
    setContextMenu(null)
    setConfirmCleanup(false)
    closeManager()
  }, [blindReplay, closeManager])
  // On older servers only, warm the most recent replay instead of requesting
  // every missing summary. The current server needs no list-time journal GET.
  const latest = blindReplay ? null : sessions[0]
  const masked = useMaskedResults(!!activeId)
  const source = detailSession ?? (latest?.tradeCount == null ? latest : null) ?? null
  const inspected = masked && source?.id === activeId ? null : source
  const history = useDetailHistory(inspected, inspected && !inspected.sealed && inspected.id === replay.sessionId ? replay.trades : null)

  const launchRandomDayDrill = async (): Promise<void> => {
    const range = replay.symbol?.ranges['1m']
    if (!range) return
    const tz = replay.symbol?.sessionTz || 'America/New_York'
    const minTs = range.from + 5 * 86_400
    const maxTs = range.to - 2 * 86_400
    if (maxTs <= minTs) return
    setDrillBusy(true)
    try {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const pick = minTs + Math.floor(Math.random() * (maxTs - minTs))
        const dow = new Date(pick * 1000).getUTCDay()
        if (dow === 0 || dow === 6) continue
        const day = sessionDateValue(pick, tz)
        const openTs = sessionTimeTimestamp(day, 9, 15, tz)
        if (openTs !== null && openTs >= range.from && openTs <= range.to) {
          setBlindReplay(true)
          await replayEngine.seek(openTs)
          return
        }
      }
    } finally {
      setDrillBusy(false)
    }
  }

  const launchNyOpenDrill = async (): Promise<void> => {
    const { cursorTs } = replayEngine.getSnapshot()
    if (!cursorTs) return
    const tz = replay.symbol?.sessionTz || 'America/New_York'
    const currentDay = sessionDateValue(cursorTs, tz)
    let targetTs = sessionTimeTimestamp(currentDay, 9, 15, tz)
    if (targetTs !== null && targetTs <= cursorTs) {
      const nextDay = addSessionCalendarDays(currentDay, 1, true)
      if (nextDay) targetTs = sessionTimeTimestamp(nextDay, 9, 15, tz)
    }
    if (targetTs !== null) {
      setDrillBusy(true)
      try { await replayEngine.seek(targetTs) } finally { setDrillBusy(false) }
    }
  }

  const launchHighImpactNewsDrill = async (): Promise<void> => {
    const { cursorTs } = replayEngine.getSnapshot()
    if (!cursorTs) return
    setDrillBusy(true)
    try {
      const week = await fetchEconWeek({
        at: cursorTs,
        cursorTs,
        timeZone: replay.symbol?.sessionTz || 'America/New_York',
        minImportance: 'high',
        countries: ['US'],
      })
      const next = week.events
        .filter((event) => event.importance === 'high' && event.ts > cursorTs + 900)
        .sort((a, b) => a.ts - b.ts)[0]
      if (next) {
        useUiStore.getState().setNewsAutoPause(true)
        await replayEngine.seek(next.ts - 900)
      } else {
        setError('No upcoming US high-impact news event found in the current week.')
      }
    } catch {
      setError('Could not load economic calendar for news drill.')
    } finally {
      setDrillBusy(false)
    }
  }

  const notice = <>
    {!offline && !blindReplay && emptyLegacyCount > 0 && <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-ui-meta">
      <span className="text-muted">{emptyLegacyCount} empty legacy session{emptyLegacyCount === 1 ? '' : 's'}</span>
      <button type="button" disabled={cleaning} onClick={() => {
        if (!confirmCleanup) { setConfirmCleanup(true); return }
        setCleaning(true)
        void deleteEmptySessions().then(refresh).catch(() => setError('Empty sessions could not be removed.'))
          .finally(() => { setConfirmCleanup(false); setCleaning(false) })
      }} className={confirmCleanup ? 'text-loss-bright' : 'text-active-bright'}>{confirmCleanup ? 'Confirm cleanup' : 'Clean up'}</button>
    </div>}
    {warning && <p role="status" className="p-3 text-ui-table text-caution-bright">{warning}</p>}
    {error && <div role="alert" className="flex items-center justify-between gap-2 border-b border-line p-3 text-ui-table text-loss-bright">
      {error}<button type="button" className="secondary-button" disabled={loading} onClick={() => void refresh()}>Refresh</button>
    </div>}
  </>
  const openNew = (source?: ReplaySession) => {
    if (blindReplay || (replay.hasCursor && !canChangeSession())) {
      setError('End the locked replay or clear open risk before starting a session.')
      return
    }
    setCopySource(source ?? null)
    setNewSessionOpen(true)
  }
  const newSession = async (name: string, timestamp?: number): Promise<void> => {
    if (timestamp == null) throw Error('Missing start time')
    const id = await createReplay(name, timestamp, copySource ?? undefined)
    remember(id)
    closeManager()
  }
  const drills = [
    { text: 'Random', icon: Shuffle, action: launchRandomDayDrill, disabled: !replay.symbol?.ranges['1m'], title: 'Jump to a random historical trading day at 09:15 NY with Blind Mode enabled' },
    { text: 'NY 09:15', icon: Sunrise, action: launchNyOpenDrill, disabled: !replay.hasCursor, title: 'Jump to 09:15 NY (15m before RTH open)' },
    { text: 'Red News', icon: Flame, action: launchHighImpactNewsDrill, disabled: !replay.hasCursor, title: 'Jump 15m before the next US High-Impact news event (enables news auto-pause)' },
  ]
  return <>
    <section className="quick-sessions h-full min-h-0 overflow-y-auto overscroll-contain" aria-label="Quick Sessions" inert={managerVisible || !!detailSession || newSessionOpen} aria-hidden={managerVisible || undefined}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <h2 className="mr-auto text-ui-body font-semibold text-ink">Quick Sessions</h2>
        <button type="button" aria-label="Open Session Manager" title="Open Session Manager" disabled={blindReplay} className="secondary-button px-2 text-ui-table" onClick={() => { setConfirmCleanup(false); setManagerOpen(true) }}>Manage</button>
        <button type="button" disabled={blindReplay} onClick={() => openNew()} className="primary-button h-7 gap-1 px-2.5" aria-label="New session"><Plus size={15} />New</button>
      </header>
      <div className="border-b border-line bg-surface-0 px-3 py-2">
        <div className="flex items-center justify-between gap-2 text-ui-table">
          <span className="font-medium text-muted">Practice drills</span>
          <button type="button" aria-pressed={blindReplay} onClick={() => setBlindReplay(!blindReplay)}
            className="inline-flex min-h-(--ui-icon) items-center gap-2 rounded-control px-2 font-medium text-muted hover:bg-surface-2 aria-pressed:bg-active/15 aria-pressed:text-active-bright">
            {blindReplay ? <EyeOff size={15} /> : <Eye size={15} />}{blindReplay ? 'Blind ON' : 'Blind OFF'}
          </button>
        </div>
        <div className="quick-drills mt-1 grid grid-cols-3 gap-1">
          {drills.map(({ text, icon: Icon, disabled, title, action }) => <button key={text} type="button" disabled={drillBusy || disabled} title={title}
            className="secondary-button gap-1 px-1 text-ui-meta whitespace-nowrap" onClick={() => void action()}><Icon size={14} />{text}</button>)}
        </div>
      </div>
      {!managerVisible && notice}
      {blindReplay ? <p className="p-3 text-ui-body text-muted">Turn off Blind Replay to inspect saved sessions.</p>
        : offline ? null : sessions.length ? <QuickList sessions={sessions} actions={actions} timezone={timezone} />
          : loading ? <p role="status" className="p-4 text-ui-body text-muted">Loading sessions…</p>
            : !error && <div className="grid place-items-center px-6 py-8 text-center">
              <Clock3 className="mb-3 text-dim" size={22} /><p className="text-ui-body font-medium text-ink">No saved sessions.</p>
              <p className="mt-1 text-ui-table text-muted">Create a session to keep your trades for review, or replay without saving.</p>
            </div>}
    </section>
    {managerVisible && <SessionManager offline={offline} sessions={sessions} actions={actions} timezone={timezone} loading={loading}
      notice={notice} onNew={() => openNew()} onClose={closeManager} suspended={!!detailSession || newSessionOpen} />}
    {contextSession && contextMenu && <SessionMenu key={contextSession.id} position={contextMenu} session={contextSession} actions={actions}
      onDuplicate={() => { setContextMenu(null); openNew(contextSession) }}
      onDismiss={() => setContextMenu(null)} onReview={() => review(contextSession)} onDelete={async () => {
        try { await remove(contextSession) } catch { setContextMenu(null); setError('This session could not be deleted. Refresh and try again.') }
      }} />}
    {detailSession && <SessionDetails key={detailSession.id} session={detailSession} {...history}
      current={detailSession.id === activeId} deleting={deletingId === detailSession.id}
      onRename={name => rename(detailSession, name)} onDelete={() => remove(detailSession)} onActivate={() => activate(detailSession)}
      onReview={() => review(detailSession)} onReviewTrade={tradeId => review(detailSession, tradeId)}
      onClose={() => setDetailSessionId(null)} returnFocusRef={detailTriggerRef} timezone={timezone} />}
    {newSessionOpen && <ReplaySessionDialog mode="new" initialTimestamp={copySource?.startTs} timezone={timezone} onClose={() => setNewSessionOpen(false)} onSubmit={newSession} />}
  </>
}
