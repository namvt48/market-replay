import { Archive, BookOpen, ChartCandlestick, ChevronDown, Clock3, FlaskConical, Keyboard, Palette, Play, Search, Settings, Settings2, SlidersHorizontal, X } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useDismissableLayer } from '../../hooks/use-dismissable-layer'
import { useAppearance } from '../../store/appearance'
import './settings.css'
import { useWindowGeometry } from '../ui/use-window-geometry'
import { createPortal } from 'react-dom'
import type { SymbolMeta } from '../../api/types'
import type { ChartSyncFlags } from '../../chart-workspace/types'
import type { ChartTimezone } from '../../replay/chart-timezone'
import { challengeRoute } from '../../research/challenge-guard'
import { useUiStore } from '../../store/ui-store'
import { settingsKeys, useSettingsFocus } from './settings-focus'
import { DataSettings, Shortcuts } from './DataSettings'
import { DeletedSessionsSettings } from './DeletedSessionsSettings'
import { ExecutionSettings } from './ExecutionSettings'
import { DevicePreferences, ResearchPreferences } from './Preferences'
import { TagsSettings } from './TagsSettings'
import { JournalSettings, TemplatesSettings } from './TemplatesSettings'
import { ThemeStudio } from './ThemeStudio'
import { TimezoneSettings } from './TimezoneSettings'
import { ActiveChartSettings, ChartSynchronization, ReplaySettings } from './WorkspacePanels'

const topics: Record<string, string> = {
  General: 'startup default workspace standard minimal interface mode',
  Appearance: 'theme colors palette light dark contrast accent borders font scale density zoom timeframe chart defaults grid opacity crosshair candle typography layout',
  Chart: 'candles grid scale volume canvas price line',
  Replay: 'speed step blind',
  Trading: 'risk commission fees spread slippage execution model latency stress',
  Timezone: 'time zone offset',
  Journal: 'notes review',
  'Journal tags': 'labels',
  Templates: 'presets',
  Shortcuts: 'keyboard hotkeys',
  Research: 'simulation',
  'Data & Storage': 'backup export',
  'Deleted sessions': 'trash restore',
  'Chart synchronization': 'sync linked charts',
}
const sections = [
  { name: 'General', icon: Settings, links: [] },
  { name: 'Appearance', icon: Palette, links: [] },
  { name: 'Chart', icon: ChartCandlestick, links: [] },
  { name: 'Timezone', icon: Clock3, links: [] },
  { name: 'Replay', icon: Play, links: [] },
  { name: 'Trading', icon: Settings2, links: [] },
  { name: 'Journal', icon: BookOpen, links: [] },
  { name: 'Shortcuts', icon: Keyboard, links: [] },
  { name: 'Chart synchronization', icon: ChartCandlestick, links: [], advanced: true },
  { name: 'Journal tags', icon: BookOpen, links: ['Templates'], advanced: true },
  { name: 'Research', icon: FlaskConical, links: [], advanced: true },
  { name: 'Data & Storage', icon: Archive, links: ['Deleted sessions'], advanced: true },
] as const

type Group = (typeof sections)[number]
type Page = Group['name'] | Group['links'][number]

interface SettingsDialogProps {
  symbols: SymbolMeta[]
  timezone: ChartTimezone
  onTimezoneChange: (timezone: ChartTimezone) => void
  syncFlags: ChartSyncFlags
  onSyncFlagsChange: (syncFlags: Partial<ChartSyncFlags>) => void
  onClose: () => void
}

function Navigation({ page, select }: { page: Page; select: (page: Page) => void }) {
  const minimal = useAppearance().interfaceMode === 'minimal'
  const primary = ['General', 'Appearance', 'Chart', 'Timezone', 'Trading']
  const main = minimal ? primary.flatMap(name => sections.filter(s => s.name === name)) : sections.filter(s => !('advanced' in s))
  const extra = sections.filter(s => !main.some(item => item.name === s.name))
  const [term, setTerm] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const searching = term.trim().length > 0
  const [expanded, setExpanded] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  useDismissableLayer({
    open: expanded,
    layerRef: panel,
    onDismiss: reason => {
      setExpanded(false)
      if (reason === 'escape') trigger.current?.focus()
    },
  })
  const words = term.toLowerCase().trim().split(/\s+/)
  const match = (name: string) => {
    const keywords = [name, topics[name]].join(' ').toLowerCase()
    return words.every(word => keywords.includes(word))
  }
  const button = (name: Page, icon?: ReactNode) => match(name) && (
    <button key={name} type="button" aria-current={page === name ? 'page' : undefined}
      onClick={() => {
        select(name)
        if (extra.some(section => section.name === name || section.links.some(link => link === name))) setAdvanced(true)
        if (expanded) {
          setExpanded(false)
          setTerm('')
          trigger.current?.focus()
        }
      }}
      className={icon ? 'settings-link' : 'settings-link settings-subpage'}>
      {icon}{name}
    </button>
  )
  function group({ name, icon: Icon, links }: Group) {
    return <div key={name} className="px-2 empty:hidden">
      {button(name, <Icon size={16} aria-hidden="true" />)}
      {links.map(link => button(link))}
    </div>
  }
  return <nav aria-label="Settings sections" className="settings-nav" ref={panel}>
    <button type="button" ref={trigger} className="settings-picker" aria-expanded={expanded} aria-controls={id}
      onClick={() => setExpanded(!expanded)}>
      <Settings2 size={16} aria-hidden="true" />
      <span>{page}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    <div className="settings-list" id={id} data-open={expanded}>
      <div className="settings-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label="Search settings" className="field-input w-full" placeholder="Search settings" value={term} onChange={e => setTerm(e.target.value)} />
      </div>
      {!sections.some(s => match(s.name) || s.links.some(match)) &&
        <p role="status" className="p-3 text-ui-table text-muted">No matches. Try chart or risk.</p>}
      {main.map(group)}
      {!searching && <div className="px-2">
        <button type="button" className="settings-link settings-advanced" aria-expanded={advanced}
          aria-controls={id + '-advanced'} onClick={() => setAdvanced(!advanced)}>
          <SlidersHorizontal size={16} aria-hidden="true" />Advanced<ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>}
      <div id={id + '-advanced'} hidden={!advanced && !searching}>
        {extra.map(group)}
      </div>
    </div>
  </nav>
}

function Panel({ page, props }: { page: Page; props: SettingsDialogProps }) {
  const blind = useUiStore(state => state.blindReplay)
  switch (page) {
    case 'General': return <DevicePreferences />
    case 'Appearance': return <ThemeStudio />
    case 'Chart': return <ActiveChartSettings />
    case 'Chart synchronization': return <ChartSynchronization value={props.syncFlags} change={props.onSyncFlagsChange} />
    case 'Timezone': return <TimezoneSettings value={props.timezone} onChange={props.onTimezoneChange} />
    case 'Replay': return <ReplaySettings />
    case 'Trading': return <ExecutionSettings symbols={props.symbols} />
    case 'Journal': return <JournalSettings />
    case 'Journal tags': return <TagsSettings />
    case 'Templates': return <TemplatesSettings />
    case 'Research': return <ResearchPreferences />
    case 'Shortcuts': return <Shortcuts />
    case 'Data & Storage': return <DataSettings symbols={props.symbols} blind={blind || challengeRoute} />
    case 'Deleted sessions': return blind || challengeRoute
      ? <p role="status" className="p-6 text-ui-body text-muted">Session archives are hidden during Blind Replay.</p>
      : <DeletedSessionsSettings />
  }
}

export function SettingsDialog(props: SettingsDialogProps) {
  const [page, setPage] = useState<Page>('Appearance')
  const ref = useSettingsFocus()
  useWindowGeometry(ref, 'settings')
  const leave = (next?: Page) => {
    if (next === page) return
    if (ref.current?.querySelector('[data-unsaved="true"]') && !window.confirm('Discard unsaved changes to ' + page + '?')) return
    if (next) setPage(next)
    else props.onClose()
  }
  return createPortal(
    <div className="settings-overlay fixed inset-0 z-[130] grid place-items-center bg-[var(--ui-overlay)] sm:p-4"
      onMouseDown={event => { if (event.target === event.currentTarget) leave() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="workspace-settings-title" tabIndex={-1}
        onKeyDown={event => settingsKeys(event, leave)}
        className="settings-window flex h-[100dvh] w-full flex-col overflow-hidden border border-line-strong bg-surface-1 text-ink shadow-overlay outline-none sm:h-[min(46rem,calc(100dvh-3rem))] sm:rounded-panel">
        <header className="flex min-h-(--ui-panel) shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2">
          <h1 id="workspace-settings-title" className="flex items-center gap-2.5 text-ui-title font-semibold">
            <Settings2 size={18} className="text-muted" aria-hidden="true" />Workspace settings
          </h1>
          <button type="button" onClick={() => leave()} className="tool-button" aria-label="Close workspace settings"><X size={18} /></button>
        </header>
        <div className="settings-layout">
          <Navigation page={page} select={leave} />
          <div key={page} role="region" aria-label={page} tabIndex={0} className="settings-content min-h-0 min-w-0 flex-1 overflow-auto focus-visible:outline-offset-[-2px]">
            <Panel page={page} props={props} />
          </div>
        </div>
      </div>
    </div>, document.body,
  )
}
