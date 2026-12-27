import { Clock3, FolderClock, ListFilter, Lock, MoreHorizontal, Pause, Pin, Play, Plus, Search, Table2 } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { WorkspaceEmpty } from '../ui/WorkspaceEmpty'
import type { ReplaySession } from '../../api/types'
import { chartTimezoneIntlContext, formatChartTime, timezoneLabel, type ChartTimezone } from '../../replay/chart-timezone'
import { journalStats } from '../../replay/session-journal'
import { intervalLabel } from '../../replay/timeframe-preferences'
import { useReplaySelector } from '../../replay/use-replay'
import { replaySessionDisplayName } from '../../sources/source-name'
import { SessionModal } from './SessionModal'
import { durationLabel, pnlTone, sessionStatus, signedMoney, useSessionStrategies } from './session-library'

type Status = ReturnType<typeof sessionStatus>
const tones: Record<Status, string> = {
  Active: 'text-profit-bright', Paused: 'text-muted', Completed: 'text-active-bright', Locked: 'text-caution-bright',
}

interface StatusProps {
  session: ReplaySession
  current: boolean
}

export function SessionStatus({ session, current }: StatusProps): ReactElement {
  const status = sessionStatus(session, current)
  return <span className={`inline-flex shrink-0 items-center gap-1 text-ui-meta font-semibold ${tones[status]}`}>
    {status === 'Locked' && <Lock size={13} />}{status}
  </span>
}

export interface SessionActions {
  activeId: string | null
  pinned: Set<string>
  recent: string[]
  busyId: string | null
  menuId?: string
  togglePin: (id: string) => void
  inspect: (session: ReplaySession, trigger: HTMLButtonElement) => void
  openMenu: (session: ReplaySession, trigger: HTMLButtonElement, x?: number, y?: number) => void
  activate: (session: ReplaySession) => Promise<void>
}

interface RowProps {
  session: ReplaySession
  actions: SessionActions
  timezone: ChartTimezone
}

function sessionTriggers(session: ReplaySession, actions: SessionActions) {
  const name = replaySessionDisplayName(session)
  const current = actions.activeId === session.id
  return {
    inspect: {
      'aria-label': `Inspect replay session ${name}`,
      'aria-current': current || undefined,
      onClick: (event: MouseEvent<HTMLButtonElement>) => actions.inspect(session, event.currentTarget),
      onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault()
        actions.openMenu(session, event.currentTarget, event.clientX, event.clientY)
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        event.preventDefault()
        actions.openMenu(session, event.currentTarget)
      },
    },
    menu: <button type="button" className="tool-button shrink-0" aria-haspopup="menu" aria-expanded={actions.menuId === session.id}
      aria-label={`More actions for ${name}`} onClick={event => actions.openMenu(session, event.currentTarget)}>
      <MoreHorizontal size={18} />
    </button>,
  }
}

interface QuickListProps {
  sessions: ReplaySession[]
  actions: SessionActions
  timezone: ChartTimezone
}

export function QuickList({ sessions, actions, timezone }: QuickListProps): ReactElement {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(30)
  const { activeId, pinned, recent } = actions
  const ordered = useMemo(() => {
    const term = query.trim().toLowerCase()
    const rank = new Map([activeId, ...pinned, ...recent].filter((id): id is string => !!id).reverse().map((id, i) => [id, i + 1]))
    const matches = sessions.filter(session => !term || [replaySessionDisplayName(session), session.symbol, intervalLabel(session.tf), session.studyPhase].join(' ').toLowerCase().includes(term))
    return matches.sort((a, b) => (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0))
  }, [sessions, query, activeId, pinned, recent])
  return <>
    <label className="relative mx-3 my-2 block">
      <Search className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" size={15} />
      <input type="search" className="field-input w-full pl-9" aria-label="Search quick sessions" placeholder="Find a session or symbol" value={query} onChange={event => { setQuery(event.target.value); setLimit(30) }} />
    </label>
    {!ordered.length && <p className="p-4 text-ui-table text-muted">No matching sessions. <button className="text-active-bright" onClick={() => setQuery('')}>Clear search</button></p>}
    <ul className="divide-y divide-line border-t border-line" aria-label="Saved replay sessions">
      {ordered.slice(0, limit).map(session => {
        const current = activeId === session.id
        const { inspect, menu } = sessionTriggers(session, actions)
        const name = replaySessionDisplayName(session)
        const metadata = `${session.symbol} · ${intervalLabel(session.tf)} · ${formatChartTime(session.cursorTs || session.startTs, timezone)}`
        return <li key={session.id} className={`quick-item ${current ? '' : 'hover:bg-surface-2'}`}>
          <button type="button" {...inspect} className={`min-w-0 px-3 py-2.5 text-left ${current ? 'bg-active/10 text-active-bright' : 'text-ink'}`}>
            <span className="flex items-center gap-2">
              {pinned.has(session.id) && <Pin size={14} aria-label="Pinned" className="shrink-0 text-active-bright" fill="currentColor" />}
              <strong className="min-w-0 flex-1 line-clamp-2 wrap-anywhere text-ui-body font-semibold" title={name}>{name}</strong>
            </span>
            <span title={metadata} className="mt-1 block wrap-anywhere text-ui-meta text-muted">{metadata}</span>
          </button>
          <div className={current ? 'quick-item-side bg-active/10' : 'quick-item-side'}>
            <div className="flex">
              {!current && sessionStatus(session, current) !== 'Locked' && <button type="button" className="tool-button shrink-0"
                aria-label={`Resume replay session ${name}`} title="Resume session" disabled={!!actions.busyId} onClick={() => void actions.activate(session)}>
                <Play size={15} />
              </button>}
              {menu}
            </div>
            <SessionStatus session={session} current={current} />
          </div>
        </li>
      })}
    </ul>
    {ordered.length > limit && <button type="button" onClick={() => setLimit(limit + 30)} className="min-h-(--ui-row) w-full border-t border-line text-ui-body text-active-bright hover:bg-surface-2">Show 30 older sessions</button>}
  </>
}

import { useStation } from '../../store/workstation'

function ActiveMetrics({ session }: Pick<StatusProps, 'session'>): ReactElement {
  const privacy = useStation()
  const trades = useReplaySelector(snapshot => snapshot.journal ?? snapshot.fill?.trades)
  if (privacy.privacy !== 'full' || privacy.hideResults || privacy.hideWinRate || privacy.hideBalance) return <td colSpan={3} className="px-3 text-center text-muted">Results hidden</td>
  return <SessionMetrics stats={trades ? journalStats(trades) : session} />
}

interface MetricProps {
  stats: ReplaySession | ReturnType<typeof journalStats>
}

function SessionMetrics({ stats }: MetricProps): ReactElement {
  const count = 'trades' in stats ? stats.trades : stats.tradeCount
  return <>
    <td className="session-count px-3 text-right font-mono" data-label="Trades">{count ?? '—'}</td>
    <td className="session-win px-3 text-right font-mono" data-label="Win rate">{count && stats.winRate != null ? `${(stats.winRate * 100).toFixed(0)}%` : '—'}</td>
    <td data-label="Realized P&L" className={`session-pnl whitespace-nowrap px-3 text-right font-mono font-semibold ${pnlTone(stats.netCents)}`}>{signedMoney(stats.netCents)}</td>
  </>
}

interface ProgressProps {
  session: ReplaySession
  timezone: ChartTimezone
  cursor?: number
}

function ActiveProgress({ session, timezone }: ProgressProps): ReactElement {
  const cursor = useReplaySelector(snapshot => snapshot.cursorTs)
  return <SessionProgress session={session} timezone={timezone} cursor={cursor} />
}

function SessionProgress({ session, timezone, cursor }: ProgressProps): ReactElement {
  const at = cursor || session.cursorTs || session.startTs
  return <td className="session-elapsed whitespace-nowrap px-3" title={`Started ${formatChartTime(session.startTs, timezone)}`}>
    <span className="inline-flex items-center gap-1.5 font-mono" title="Elapsed time">
      <Clock3 size={13} aria-label="Elapsed time" className="text-muted" />
      {durationLabel(at - session.startTs)}
    </span>
    <span className="block text-ui-meta text-muted">{formatChartTime(at, timezone)}</span>
  </td>
}

interface ManagedRowProps extends RowProps {
  strategy?: string
}

function ManagedRow({ session, actions, timezone, strategy }: ManagedRowProps): ReactElement {
  const current = session.id === actions.activeId
  const locked = sessionStatus(session, current) === 'Locked'
  const name = replaySessionDisplayName(session)
  const pinned = actions.pinned.has(session.id)
  const { inspect, menu } = sessionTriggers(session, actions)
  const Progress = current ? ActiveProgress : SessionProgress
  const subtitle = [session.symbol, intervalLabel(session.tf), strategy].filter(Boolean).join(' · ')
  return <tr className={`saved-session border-b border-line text-ui-table ${current ? 'bg-active/10' : ''}`}>
    <td className="pl-3">
      <button type="button" className={`tool-button ${pinned ? 'text-active-bright' : ''}`} aria-pressed={pinned}
        aria-label={`${pinned ? 'Unpin' : 'Pin'} session ${name}`} onClick={() => actions.togglePin(session.id)}>
        <Pin size={15} fill={pinned ? 'currentColor' : 'none'} />
      </button>
    </td>
    <td className="session-name w-full px-3">
      <button type="button" {...inspect} className="block w-full min-w-40 py-2 text-left hover:text-active-bright">
        <span className="block w-0 min-w-full wrap-anywhere text-ui-body font-semibold" title={name}>{name}</span>
        <span className="block w-0 min-w-full truncate text-ui-meta text-muted" title={subtitle}>{subtitle}</span>
      </button>
    </td>
    <td className="px-3 whitespace-nowrap"><SessionStatus session={session} current={current} />
      {session.studyPhase && <span className="block text-ui-meta text-muted">{session.studyPhase}</span>}
    </td>
    <Progress session={session} timezone={timezone} />
    {session.sealed ? <td colSpan={3} className="px-3 text-center text-ui-table text-caution-bright">Holdout sealed</td>
      : current ? <ActiveMetrics session={session} /> : <SessionMetrics stats={session} />}
    <td className="session-actions pr-3 pl-2"><div className="flex items-center justify-end gap-1">
      {locked ? <button type="button" {...inspect} aria-label={`View locked session ${name}`} className="secondary-button min-w-24">View</button>
        : <button type="button" className="secondary-button min-w-24 gap-1 px-2" disabled={actions.busyId !== null}
          onClick={() => void actions.activate(session)}>
          {current ? <Pause size={14} /> : <Play size={14} />}
          {actions.busyId === session.id ? 'Working…' : current ? 'Pause' : 'Resume'}
        </button>}
      {menu}
    </div></td>
  </tr>
}

const defaults = { query: '', status: '', instrument: '', scope: 'All sessions', group: 'None' }
const scopes = ['All sessions', 'Pinned', 'Recently opened']
const pageSize = 50

interface SessionManagerProps {
  sessions: ReplaySession[]
  actions: SessionActions
  timezone: ChartTimezone
  notice: ReactNode
  onNew: () => void
  onClose: () => void
  suspended: boolean
  offline: boolean
  loading: boolean
}

function useRows({ sessions, timezone, actions }: SessionManagerProps, filters: typeof defaults) {
  const { activeId, pinned, recent } = actions
  const enrolled = useMemo(() => sessions.some(session => !!session.studyPhase), [sessions])
  const lab = useSessionStrategies(enrolled)
  const rows = useMemo(() => {
    const { timeZone, offsetSeconds } = chartTimezoneIntlContext(timezone)
    const monthFormat = new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', year: 'numeric' })
    return sessions.map(session => {
      const strategy = lab.strategies?.get(session.id)
      const month = monthFormat.format((session.startTs + offsetSeconds) * 1000)
      const search = [replaySessionDisplayName(session), session.symbol, intervalLabel(session.tf), strategy, session.studyPhase, month].join(' ').toLowerCase()
      return { session, strategy, month, search }
    })
  }, [sessions, timezone, lab.strategies])
  const groups = useMemo(() => {
    const query = filters.query.trim().toLowerCase()
    const result = new Map<string, typeof rows>()
    const isRecent = filters.scope === 'Recently opened'
    const matches = rows.filter(({ session, search }) => (!query || search.includes(query)) &&
      (!filters.status || sessionStatus(session, session.id === activeId) === filters.status) &&
      (!filters.instrument || session.symbol === filters.instrument) &&
      (filters.scope !== 'Pinned' || pinned.has(session.id)) && (!isRecent || recent.includes(session.id)))
    if (isRecent) matches.sort((a, b) => recent.indexOf(a.session.id) - recent.indexOf(b.session.id))
    else if (filters.group === 'Month') matches.sort((a, b) => b.session.startTs - a.session.startTs)
    for (const row of matches) {
      const key = filters.group === 'Month' ? row.month : filters.group === 'Instrument' ? row.session.symbol
        : filters.group === 'Strategy' ? row.strategy ?? (row.session.studyPhase ? 'Strategy unavailable' : 'Unassigned') : ''
      const list = result.get(key)
      if (list) list.push(row)
      else result.set(key, [row])
    }
    return { entries: Array.from(result), count: matches.length }
  }, [rows, filters, activeId, pinned, recent])
  return { groups, lab, pending: enrolled && !lab.strategies && !lab.failed }
}

export function SessionManager(props: SessionManagerProps): ReactElement {
  const { sessions, actions, timezone, notice, onNew, onClose, suspended, loading } = props
  const [filters, setFilters] = useState(defaults)
  const [showFilters, setShowFilters] = useState(false)
  const [tableView, setTableView] = useState(false)
  const hasFilters = !!(filters.instrument || filters.status || filters.group !== defaults.group)
  const [limit, setLimit] = useState(pageSize)
  const scroll = useRef<HTMLDivElement>(null)
  const instruments = useMemo(() => [...new Set(sessions.map(session => session.symbol))].sort(), [sessions])
  const { groups, lab, pending } = useRows(props, filters)
  function update(change: Partial<typeof defaults>) {
    setFilters({ ...filters, ...change })
    setLimit(pageSize)
    if (scroll.current) scroll.current.scrollTop = 0
  }
  let remaining = limit
  return <SessionModal manager title="Session Manager" onClose={onClose} suspended={suspended}
    actions={<button type="button" className="primary-button gap-1" onClick={onNew} disabled={!!actions.busyId}><Plus size={16} />New session</button>}>
    <div className="session-search">
      <label className="relative min-w-0 flex-1">
        <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-dim" />
        <input type="search" value={filters.query} onChange={e => update({ query: e.target.value })} aria-label="Search sessions"
          placeholder="Search sessions, symbols or strategies" className="field-input w-full pl-9" />
      </label>
      <button type="button" className="session-view secondary-button" aria-label="Session filters" title="Session filters"
        aria-controls="session-filters" aria-expanded={showFilters} data-applied={hasFilters} onClick={() => setShowFilters(!showFilters)}>
        <ListFilter size={17} aria-hidden="true" />
      </button>
      <button type="button" className="session-view secondary-button" aria-label="Table view" title="Table view" aria-pressed={tableView}
        onClick={() => setTableView(!tableView)}>
        <Table2 size={16} aria-hidden="true" />
      </button>
      <div id="session-filters" data-open={showFilters}>
        <select aria-label="Filter by instrument" className="field-input max-w-48" value={filters.instrument} onChange={e => update({ instrument: e.target.value })}>
          <option value="">All instruments</option>{instruments.map(symbol => <option key={symbol}>{symbol}</option>)}
        </select>
        <select aria-label="Filter by status" className="field-input" value={filters.status} onChange={e => update({ status: e.target.value })}>
          <option value="">All statuses</option>{Object.keys(tones).map(status => <option key={status}>{status}</option>)}
        </select>
        <label className="flex items-center gap-2 text-ui-table text-muted">Group by
          <select aria-label="Group by" className="field-input" value={filters.group} onChange={e => update({ group: e.target.value })}>
            <option>None</option><option>Strategy</option><option>Instrument</option><option>Month</option>
          </select>
        </label>
      </div>
    </div>
    <div className="session-scopes flex flex-wrap items-center gap-x-4 border-b border-line px-3 sm:px-5">
      {scopes.map(scope => <button type="button" key={scope} onClick={() => update({ scope })} aria-pressed={filters.scope === scope}
        className="min-h-(--ui-row) border-b-2 border-transparent text-ui-table font-medium text-muted hover:text-ink aria-pressed:border-active aria-pressed:text-active-bright">{scope}</button>)}
      <span className="ml-auto text-ui-meta text-muted" role="status">{props.offline ? 'Offline' : loading ? 'Loading sessions…' : pending ? 'Loading strategies…' : `${groups.count} of ${sessions.length} sessions`}</span>
    </div>
    {notice}
    {lab.failed && <p role="alert" className="px-5 py-2 text-ui-body text-caution-bright">Strategy names unavailable. <button type="button" className="underline" onClick={lab.retry}>Retry</button></p>}
    <div ref={scroll} className="session-rows min-h-0 flex-1 overflow-auto overscroll-contain bg-surface-0" data-table={tableView}>
      {!props.offline && !!groups.count && <table aria-label="Replay sessions" className="w-full min-w-[58rem] border-separate border-spacing-0 text-ink">
        <thead className="sticky top-0 z-10 bg-surface-2 text-left whitespace-nowrap">
          <tr className="h-(--ui-row)"><th className="pl-3"><span className="sr-only">Pin</span></th>
            <th className="px-3">Session / instrument</th><th className="px-3">Status</th>
            <th className="px-3">Progress · {timezoneLabel(timezone)}</th>
            <th className="px-3 text-right">Trades</th><th className="px-3 text-right">Win rate</th><th className="px-3 text-right">Realized P&amp;L</th>
            <th className="pr-4 text-right">Actions</th>
          </tr>
        </thead>
        {groups.entries.map(([group, rows]) => {
          if (remaining <= 0) return null
          const visible = rows.length <= remaining ? rows : rows.slice(0, remaining)
          remaining -= visible.length
          return <tbody key={group} className="[&_td]:border-b [&_td]:border-line">
            {group && <tr><th scope="rowgroup" colSpan={8} className="bg-surface-1 px-4 py-2 text-left">
              <span className="inline-block max-w-[60vw] truncate align-middle text-ui-table font-semibold text-active-bright" title={group}>{group}</span>
              <span className="ml-2 font-mono text-ui-meta">{rows.length}</span>
            </th></tr>}
            {visible.map(({ session, strategy }) => <ManagedRow key={session.id} session={session} strategy={strategy} timezone={timezone} actions={actions} />)}
          </tbody>
        })}
      </table>}
      {!props.offline && groups.count > limit && <button type="button" className="secondary-button mx-auto my-4 flex" onClick={() => setLimit(limit + pageSize)}>Show more sessions</button>}
      {!props.offline && !loading && !groups.count && (sessions.length
        ? <div className="grid h-full min-h-32 place-content-center justify-items-center gap-3 p-4 text-ui-body text-muted">
            {filters.scope === 'Pinned' && !actions.pinned.size ? 'Pin a session to keep it here.'
              : filters.scope === 'Recently opened' && !actions.recent.length ? 'Open a session to see it here.' : 'No sessions match your filters.'}
            <button type="button" className="secondary-button" onClick={() => update(defaults)}>Clear filters</button>
          </div>
        : <WorkspaceEmpty icon={FolderClock} title="No saved sessions." detail="Create a session to keep your trades for review, or replay without saving.">
            <button type="button" className="secondary-button" onClick={onNew} disabled={!!actions.busyId}><Plus size={16} />New replay session</button>
          </WorkspaceEmpty> )}
    </div>
  </SessionModal>
}
