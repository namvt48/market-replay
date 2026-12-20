import { Activity, CalendarDays, FolderClock, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useEvalStore } from '../../store/eval-store'
import { useUiStore } from '../../store/ui-store'
import { EvaluationPanel } from '../eval/EvaluationPanel'
import { CalendarErrorPanel, EconomicCalendarPanel } from '../calendar/EconomicCalendarPanel'
import { useEconMeta } from '../calendar/use-econ-meta'
import { SessionsPanel } from '../sessions/SessionsPanel'

export function Sidebar() {
  const open = useUiStore((state) => state.sidebarOpen)
  const setOpen = useUiStore((state) => state.setSidebarOpen)
  const storedTab = useUiStore((state) => state.sidebarTab)
  // Keep the persisted union backward-compatible while no longer exposing
  // Analytics as a constrained sidebar destination.
  const tab = storedTab === 'analytics' || storedTab === 'review' ? 'sessions' : storedTab
  const setTab = useUiStore((state) => state.setSidebarTab)
  const evalAccountId = useEvalStore((state) => state.accountId)
  const evalPhase = useEvalStore((state) => state.phase)
  const econMeta = useEconMeta()
  const calendarVisible = econMeta.state.status === 'error'
    || (econMeta.state.status === 'success' && econMeta.state.data.available)
    || tab === 'calendar'
  const tabs = [
    { id: 'sessions' as const, label: 'Sessions', icon: FolderClock },
    { id: 'evaluation' as const, label: 'Eval', icon: Activity },
    ...(calendarVisible ? [{ id: 'calendar' as const, label: 'Calendar', icon: CalendarDays }] : []),
  ]

  // The eval store hydrates accountId synchronously from localStorage at module
  // load, so seed the ref with the current value: a reload must not jump to Eval,
  // but activating an account mid-session still should.
  const lastEvalAccountId = useRef(evalAccountId)
  useEffect(() => {
    if (evalAccountId && evalAccountId !== lastEvalAccountId.current) setTab('evaluation')
    lastEvalAccountId.current = evalAccountId
  }, [evalAccountId, setTab])

  useEffect(() => {
    if (tab === 'calendar' && econMeta.state.status === 'success' && !econMeta.state.data.available) setTab('sessions')
  }, [econMeta.state, setTab, tab])

  const panel = tab === 'sessions'
      ? <SessionsPanel />
      : tab === 'calendar'
        ? econMeta.state.status === 'success'
          ? <EconomicCalendarPanel meta={econMeta.state.data} />
          : econMeta.state.status === 'error'
            ? <CalendarErrorPanel onRetry={econMeta.retry} />
            : <div role="status" className="grid h-full place-items-center text-ui-body text-dim">Loading calendar metadata…</div>
        : tab === 'evaluation'
          ? <EvaluationPanel />
          : <SessionsPanel />

  const handleTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let target: number
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowLeft': {
        if (index === -1) return
        target = event.key === 'ArrowRight' ? (index + 1) % buttons.length : (index - 1 + buttons.length) % buttons.length
        break
      }
      case 'Home':
        target = 0
        break
      case 'End':
        target = buttons.length - 1
        break
      default:
        return
    }
    const button = buttons[target]
    if (!button) return
    event.preventDefault()
    button.focus()
    const tabId = button.dataset.tabId
    if (tabId) {
      const match = tabs.find((entry) => entry.id === tabId)
      if (match) setTab(match.id)
    }
  }

  if (!open) {
    return (
      <aside className="hidden shrink-0 flex-col items-center gap-1 border-l border-line bg-surface-1 py-2 xl:flex xl:w-10" aria-label="Collapsed workspace rail">
        <button
          type="button"
          onClick={() => setOpen(true, true)}
          title="Expand sidebar"
          aria-label="Expand sidebar"
          className="grid size-8 place-items-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <PanelRightOpen size={15} strokeWidth={1.75} />
        </button>
        <div className="my-1 h-px w-5 bg-line" aria-hidden="true" />
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => { setTab(id); setOpen(true, true) }}
            title={`Open ${label}`}
            aria-label={`Open ${label}`}
            className={`relative grid size-8 place-items-center rounded-control transition-colors ${tab === id ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink'}`}
          >
            <Icon size={15} strokeWidth={1.75} />
            {id === 'evaluation' && evalPhase === 'running' ? <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-active" /> : null}
          </button>
        ))}
      </aside>
    )
  }
  return (
    <aside className={`workspace-sidebar flex w-full shrink-0 flex-col border-t border-line bg-surface-1 xl:h-auto xl:w-80 xl:border-l xl:border-t-0 ${tab === 'calendar' ? 'h-[clamp(15rem,42dvh,28rem)]' : 'h-[clamp(14rem,38dvh,25rem)]'}`} aria-label="Workspace panels">
      <div className="flex h-11 shrink-0 items-center border-b border-line">
        <nav aria-label="Workspace panels" className="h-full min-w-0 flex-1">
          <div role="tablist" aria-label="Workspace panels" onKeyDown={handleTabListKeyDown} className={`grid h-full min-w-0 flex-1 ${tabs.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-controls={tab === id ? 'sidebar-panel-' + id : undefined} id={`sidebar-tab-${id}`} data-tab-id={id} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} aria-label={id === 'evaluation' ? evalPhase === 'running' ? 'Evaluation accounts, live' : 'Evaluation accounts' : undefined} className="relative flex min-w-0 items-center justify-center gap-1 px-1 text-ui-meta font-medium text-muted hover:bg-surface-2 hover:text-ink aria-selected:text-ink"><Icon size={13} strokeWidth={1.75} /><span className="truncate">{label}</span>{id === 'evaluation' && evalPhase === 'running' ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-active" /> : null}{tab === id ? <span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-0.5 bg-active" /> : null}</button>)}
          </div>
        </nav>
        <button
          type="button"
          onClick={() => setOpen(false, true)}
          title="Collapse sidebar to icon rail"
          aria-label="Collapse sidebar"
          className="mr-1 hidden size-8 shrink-0 place-items-center rounded-control text-dim transition-colors hover:bg-surface-2 hover:text-ink xl:grid"
        >
          <PanelRightClose size={14} strokeWidth={1.75} />
        </button>
      </div>
      <div role="tabpanel" id={`sidebar-panel-${tab}`} aria-labelledby={`sidebar-tab-${tab}`} className="min-h-0 flex-1">{panel}</div>
    </aside>
  )
}
