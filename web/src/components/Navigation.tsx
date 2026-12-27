import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { navigate } from '../workspace-route'
import { Home, Activity, BarChart3, BookOpen, ChartCandlestick, ChevronDown, FlaskConical, GraduationCap, Maximize, Search, Settings, X } from 'lucide-react'
import { useAppearance, type Appearance } from '../store/appearance'
import { useDismissableLayer } from '../hooks/use-dismissable-layer'
import { ReplayBrandMark } from './ReplayBrandMark'
import './workspaces.css'

const destinations = [
  ['home', 'Home', Home, 'Research home'],
  ['replay', 'Replay', ChartCandlestick, 'Chart workspace'],
  ['live', 'Live', Activity, 'Open live accounts'],
  ['journal', 'Journal', BookOpen, 'Trade journal'],
  ['analytics', 'Analytics', BarChart3, 'Open analytics'],
  ['research', 'Research', FlaskConical, 'Strategy Lab and journal'],
  ['practice', 'Practice', GraduationCap, 'Practice workspace'],
] as const

type Workspace = Appearance['startup']
export const routes: Record<Workspace, string> = {
  home: '/home', replay: '/', journal: '/research?journal=1', research: '/research',
  analytics: '/analytics', practice: '/start', live: '/live',
}
export function workspace(): Workspace {
  const query = new URLSearchParams(location.search)
  return location.pathname === '/home' ? 'home' : location.pathname.startsWith('/analytics') || query.has('analytics') ? 'analytics'
    : location.pathname.startsWith('/live') ? 'live'
    : location.pathname.startsWith('/start') || query.has('challenge') || query.has('playbooks') ? 'practice'
    : location.pathname.startsWith('/research') ? query.has('journal') ? 'journal' : 'research' : 'replay'
}

interface NavigationProps {
  session?: string | null
  onSearch: () => void
  maskReports?: boolean
  children?: ReactNode
}

export function Navigation({ session, onSearch, maskReports, children }: NavigationProps) {
  const { interfaceMode } = useAppearance()
  const minimal = interfaceMode === 'minimal'
  const current = workspace()
  const [, name, CurrentIcon] = destinations.find(([id]) => id === current)!
  const primary = minimal ? [] : ['replay', 'journal', 'analytics']
  const inMore = !primary.includes(current)
  const [expanded, setExpanded] = useState(false)
  const switcher = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  useDismissableLayer({
    open: expanded,
    layerRef: switcher,
    onDismiss: reason => {
      setExpanded(false)
      if (reason === 'escape') trigger.current?.focus()
    },
  })

  function link([id, title, Icon, label]: typeof destinations[number]) {
    const active = current === id
    if (maskReports && ['home', 'analytics', 'journal', 'research'].includes(id)) {
      return <span key={id} aria-disabled="true" title="Reports hidden during replay">
        <Icon size={16} aria-hidden="true" /><span>{title}</span>
      </span>
    }
    const url = id === 'journal' && session ? routes.journal + '&session=' + encodeURIComponent(session) : routes[id]
    return <a key={id} href={active && id === 'replay' ? '#chart-workspace' : url} title={title}
      onClick={() => setExpanded(false)} aria-label={label} aria-current={active ? 'page' : undefined}>
      <Icon size={16} aria-hidden="true" /><span>{title}</span>
    </a>
  }

  return <div className="desk-nav">
    {!minimal && <a href={current === 'replay' ? '#chart-workspace' : '/'} aria-label="Market Replay chart workspace" title="Market Replay" className="desk-brand flex text-ui-title">
      <ReplayBrandMark className="size-7"/>
    </a>}
    <nav data-compact={minimal} className="desk-destinations" aria-label="Workspaces">
      {destinations.filter(([id]) => primary.includes(id)).map(link)}
      <div ref={switcher} className="desk-more">
        <button className="desk-switcher" type="button" ref={trigger} aria-expanded={expanded} aria-controls={menuId}
          aria-label={minimal ? 'Workspaces' : undefined} title={minimal ? 'Workspaces' : undefined}
          data-current={!minimal && inMore} onClick={() => setExpanded(!expanded)}>
          {minimal ? <>
            <ReplayBrandMark className="size-6" />
            {current !== 'replay' && <span>{name}</span>}
          </> : inMore ? <span className="desk-current"><CurrentIcon size={16} aria-hidden="true" />{name}</span>
            : <span className="desk-more-label">More</span>}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {expanded && <div id={menuId} className="desk-popover">
          {destinations.filter(([id]) => !primary.includes(id)).map(link)}
        </div>}
      </div>
    </nav>
    <div className="desk-tools">
      <button type="button" className="desk-search" aria-label="Search workspaces and commands" onClick={onSearch} aria-keyshortcuts="Control+k Meta+k" title="Search · Ctrl K"><Search size={16}/></button>
      {children}
    </div>
  </div>
}

export function InterfaceModes() {
  const { interfaceMode, update } = useAppearance()
  const [zen, setZen] = useState(false)
  const ownsFullscreen = useRef(false)
  const [error, setError] = useState(false)
  function enterZen() {
    setZen(true)
    if (!document.fullscreenEnabled || document.fullscreenElement) return
    ownsFullscreen.current = true
    void document.documentElement.requestFullscreen().catch(() => {
      // Some embedded windows only support the in-page layout.
      ownsFullscreen.current = false
    })
  }
  useEffect(() => {
    const toggle = () => setZen(value => !value)
    window.addEventListener('mr:focus', toggle)
    return () => window.removeEventListener('mr:focus', toggle)
  }, [])
  useEffect(() => {
    if (!zen) return
    const root = document.documentElement
    root.dataset.focusMode = 'true'
    const exit = () => { if (!document.fullscreenElement) setZen(false) }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented ||
        document.querySelector('dialog[open],[role=dialog],[role=menu],.desk-popover:not([hidden])')) return
      event.preventDefault()
      setZen(false)
    }
    document.addEventListener('fullscreenchange', exit)
    document.addEventListener('keydown', key)
    return () => {
      delete root.dataset.focusMode
      document.removeEventListener('keydown', key)
      document.removeEventListener('fullscreenchange', exit)
      if (ownsFullscreen.current && document.fullscreenElement === root) void document.exitFullscreen()
      ownsFullscreen.current = false
    }
  }, [zen])
  return <div className="interface-modes" role="group" aria-label="Interface mode">
    <div className="flex items-center justify-between px-1 pb-2 text-ui-meta text-muted">
      Interface mode
      {zen && <kbd>Esc</kbd>}
    </div>
    <div className="mode-choices">
      {(['standard', 'minimal'] as const).map(mode => (
        <button key={mode} type="button" aria-pressed={!zen && mode === interfaceMode} onClick={() => {
          setZen(false)
          try {
            if (interfaceMode !== mode) update({ interfaceMode: mode })
            setError(false)
          } catch { setError(true) }
        }}>{mode === 'standard' ? 'Standard' : 'Minimal'}</button>
      ))}
      <button type="button" className="focus-control" aria-pressed={zen} title={zen ? 'Exit focus mode · Esc' : 'Focus mode'}
        onClick={() => zen ? setZen(false) : enterZen()}><Maximize size={13} aria-hidden />Zen</button>
    </div>
    {error && <p role="alert" className="text-caution-bright">Could not save interface mode.</p>}
  </div>
}

function JumpDialog({ close }: { close: () => void }) {
  const [term, setTerm] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const choices: { url: string; label: string; icon: typeof BookOpen }[] = destinations.map(([id, label, icon]) => ({ url: routes[id], label, icon }))
  choices.push({ url: '/?sessions=1', label: 'Session manager', icon: BookOpen },
    { url: '/research?playbooks=1', label: 'Playbooks', icon: BookOpen },
    { url: '/research?challenge=1', label: 'Blind challenges', icon: GraduationCap },
    { url: '/?settings=1', label: 'Workspace settings', icon: Settings })
  const matches = choices.filter(item => item.label.toLowerCase().includes(term.toLowerCase().trim()))
  useEffect(() => {
    const node = modal.current!
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={modal} aria-label="Workspace search" className="desk-jump" onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="flex items-center gap-2 border-b border-line p-3">
      <Search size={16}/><input autoFocus aria-label="Search destinations" placeholder="Find a workspace or tool" className="field-input min-w-0 flex-1" value={term} onChange={event => setTerm(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && matches[0]) {
            close()
            void navigate(matches[0].url)
          }
        }}/>
      <button type="button" className="tool-button" aria-label="Close search" onClick={close}><X/></button>
    </div>
    <nav aria-label="Search results">{matches.map(({url,label,icon:Icon})=><a key={url} href={url} onClick={close}><Icon size={16}/>{label}</a>)}
      {!matches.length && <p className="p-3 text-muted">No matches. Try Journal or Analytics.</p>}
    </nav>
  </dialog>
}

export function WorkspaceFrame({ children }: { children: ReactNode }) {
  const [search, setSearch] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[aria-modal=true]')) {
        e.preventDefault()
        setSearch(open => !open)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return <div className="desk-page">
    <Navigation onSearch={() => setSearch(true)}><a href="/?settings=1" title="Workspace settings" aria-label="Workspace settings" className="tool-button"><Settings size={16}/></a></Navigation>
    <div className="desk-content">{children}</div>
    {search && <JumpDialog close={() => setSearch(false)}/>}
  </div>
}
