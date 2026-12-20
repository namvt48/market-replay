import { useEffect, useRef, useState, type ReactNode } from 'react'
import { navigate } from '../workspace-route'
import { Home, Activity, BarChart3, BookOpen, ChartCandlestick, FlaskConical, GraduationCap, Maximize, Minimize, Search, Settings, X } from 'lucide-react'
import { useAppearance, type Appearance } from '../store/appearance'
import { ReplayBrandMark } from './ReplayBrandMark'
import './workspaces.css'
import { uiText } from '../locale/text'

const destinations = [
  ['home', 'Home', 'Trang chủ', Home, 'Research home'],
  ['replay', 'Replay', 'Phát lại', ChartCandlestick, 'Chart workspace'],
  ['live', 'Live', 'Trực tiếp', Activity, 'Open live accounts'],
  ['journal', 'Journal', 'Nhật ký', BookOpen, 'Trade journal'],
  ['analytics', 'Analytics', 'Phân tích', BarChart3, 'Open analytics'],
  ['research', 'Research', 'Nghiên cứu', FlaskConical, 'Strategy Lab and journal'],
  ['practice', 'Practice', 'Luyện tập', GraduationCap, 'Practice workspace'],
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
  const { language } = useAppearance()
  const vi = language === 'vi'
  const current = workspace()
  return <div className="desk-nav" lang={language}>
    <a href={current === 'replay' ? '#chart-workspace' : '/'} aria-label="Market Replay chart workspace" className="desk-brand flex text-ui-title">
      <ReplayBrandMark className="size-7"/><span>Market Replay</span>
    </a>
    <nav aria-label="Workspaces">{destinations.map(([id, text, translated, Icon, label]) => {
      if (maskReports && (id === 'home' || id === 'analytics' || id === 'journal' || id === 'research')) return <span key={id} aria-disabled="true" className="inline-flex items-center gap-1 px-2 text-ui-table text-muted" title="Reports hidden during replay"><Icon size={16}/>{vi ? translated : text}</span>
      const active = current === id
      const title = vi ? translated : text
      const url = id === 'journal' && session ? routes.journal + '&session=' + encodeURIComponent(session) : routes[id]
      return <a key={id}
        href={active && id === 'replay' ? '#chart-workspace' : url} title={title}
        aria-label={vi ? translated : label} aria-current={active ? 'page' : undefined}>
        <Icon size={18} aria-hidden="true"/><span>{title}</span>
      </a>
    })}</nav>
    <div className="desk-tools">
      <button type="button" className="desk-search" aria-label="Search workspaces and commands" onClick={onSearch} title="Search · Ctrl K"><Search size={16}/><span>{vi ? 'Tìm kiếm' : 'Search'}</span><kbd>Ctrl K</kbd></button>
      {children}
    </div>
  </div>
}

export function FocusControl() {
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    const toggle = () => setFocused(value => !value)
    window.addEventListener('mr:focus', toggle)
    return () => window.removeEventListener('mr:focus', toggle)
  }, [])
  useEffect(() => {
    if (!focused) return
    const root = document.documentElement
    root.dataset.focusMode = 'true'
    const exit = () => { if (!document.fullscreenElement) setFocused(false) }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role=dialog],[role=menu]')) {
        event.preventDefault()
        setFocused(false)
      }
    }
    document.addEventListener('fullscreenchange', exit)
    document.addEventListener('keydown', key, true)
    return () => {
      delete root.dataset.focusMode
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('fullscreenchange', exit)
      if (document.fullscreenElement === root) void document.exitFullscreen()
    }
  }, [focused])
  return <button type="button" className="tool-button focus-control" aria-pressed={focused} title={focused ? 'Exit focus mode · Esc' : 'Focus mode'}
    aria-label={focused ? 'Exit focus mode' : 'Enter focus mode'} onClick={() => {
      if (!focused && document.fullscreenEnabled && !document.fullscreenElement) {
        // Embedded windows may only permit the in-page layout.
        void document.documentElement.requestFullscreen().catch(error => console.info('Using in-page focus mode', error))
      }
      setFocused(!focused)
    }}>{focused ? <Minimize/> : <Maximize/>}</button>
}

function JumpDialog({ close }: { close: () => void }) {
  const [term, setTerm] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const { language } = useAppearance()
  const choices: { url: string; label: string; icon: typeof BookOpen }[] = destinations.map(([id, en, vi, icon]) => ({ url: routes[id], label: language === 'vi' ? vi : en, icon }))
  choices.push({ url: '/?sessions=1', label: 'Session manager', icon: BookOpen },
    { url: '/research?playbooks=1', label: 'Playbooks', icon: BookOpen },
    { url: '/research?challenge=1', label: 'Blind challenges', icon: GraduationCap },
    { url: '/?settings=1', label: 'Workspace settings', icon: Settings })
  const matches = choices.filter(item => uiText(item.label).toLocaleLowerCase().includes(term.toLocaleLowerCase().trim()))
  useEffect(() => {
    const node = modal.current!
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={modal} aria-label="Workspace search" className="desk-jump" onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="flex items-center gap-2 border-b border-line p-3">
      <Search size={16}/><input autoFocus aria-label="Search destinations" placeholder="Find a workspace or tool" className="field-input min-w-0 flex-1" value={term} onChange={event => setTerm(event.target.value)}
        onKeyDown={e=>{if(e.key==='Enter' && matches[0]) void navigate(matches[0].url)}}/>
      <button type="button" className="tool-button" aria-label="Close search" onClick={close}><X/></button>
    </div>
    <nav aria-label="Search results">{matches.map(({url,label,icon:Icon})=><a key={url} href={url}><Icon size={16}/>{label}</a>)}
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
