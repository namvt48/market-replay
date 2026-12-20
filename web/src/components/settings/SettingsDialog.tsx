import { Archive, BookOpen, ChartCandlestick, FlaskConical, Keyboard, Palette, Play, Settings, Settings2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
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
import { TimezoneSettings } from './TimezoneSettings'
import { ActiveChartSettings, ChartSynchronization, ReplaySettings } from './WorkspacePanels'

const topics: Record<string,string> = {
  General: 'ngôn ngữ khởi động language startup chung', Appearance: 'giao diện chủ đề màu theme font scale density zoom timeframe',
  Chart: 'nến biểu đồ grid candle crosshair', Replay: 'phát lại speed step blind', Trading: 'giao dịch risk phí commission slippage',
  Timezone: 'múi giờ', Journal: 'nhật ký', 'Journal tags': 'nhãn', Templates: 'mẫu', Shortcuts: 'phím tắt keyboard',
  Research: 'nghiên cứu simulation', 'Data & Storage': 'dữ liệu lưu trữ backup export', 'Deleted sessions': 'thùng rác phiên', 'Chart synchronization': 'đồng bộ',
}
const sections = [
  { name: 'General', icon: Settings, links: [] },
  { name: 'Appearance', icon: Palette, links: [] },
  { name: 'Chart', icon: ChartCandlestick, links: ['Chart synchronization', 'Timezone'] },
  { name: 'Replay', icon: Play, links: [] },
  { name: 'Trading', icon: Settings2, links: [] },
  { name: 'Journal', icon: BookOpen, links: ['Journal tags', 'Templates'] },
  { name: 'Research', icon: FlaskConical, links: [] },
  { name: 'Shortcuts', icon: Keyboard, links: [] },
  { name: 'Data & Storage', icon: Archive, links: ['Deleted sessions'] },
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
  const [term, setTerm] = useState('')
  const match = (name: string) => (name + ' ' + (topics[name] ?? '')).toLowerCase().includes(term.toLowerCase().trim())
  const button = (name: Page, icon?: ReactNode) => match(name) && (
    <button key={name} type="button" onClick={() => select(name)} aria-current={page === name ? 'page' : undefined}
      className={'flex min-h-(--ui-row) w-full items-center gap-3 whitespace-nowrap rounded-control px-3 text-left text-muted hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-[var(--ui-selection)] aria-[current=page]:text-active-bright ' +
        (icon ? 'text-ui-control font-medium' : 'text-ui-table md:min-h-(--ui-button) md:pl-10')}>
      {icon}{name}
    </button>
  )
  return <nav aria-label="Settings sections" className="flex shrink-0 gap-1 overflow-auto border-b border-line bg-surface-0 p-2 md:w-60 md:flex-col md:border-r md:border-b-0">
    <input type="search" aria-label="Search settings" className="field-input min-w-32" placeholder="Search settings" value={term} onChange={e=>setTerm(e.target.value)} />
    {!sections.some(s=>match(s.name)||s.links.some(match)) && <p className="p-2 text-muted">No matches. Try chart or risk.</p>}
    {sections.map(({ name, icon: Icon, links }) => <div key={name} className="flex shrink-0 empty:hidden md:block">
      {button(name, <Icon size={16} aria-hidden="true" />)}
      {links.map(link => button(link))}
    </div>)}
  </nav>
}

function Panel({ page, props }: { page: Page; props: SettingsDialogProps }) {
  const blind = useUiStore(state => state.blindReplay)
  switch (page) {
    case 'General': return <DevicePreferences key={page} general />
    case 'Appearance': return <DevicePreferences key={page} general={false} />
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
  const [page, setPage] = useState<Page>('Trading')
  const ref = useSettingsFocus()
  useWindowGeometry(ref, 'settings')
  const leave = (next?: Page) => {
    if (next === page) return
    if (ref.current?.querySelector('[data-unsaved="true"]') && !window.confirm('Discard unsaved changes to ' + page + '?')) return
    if (next) setPage(next)
    else props.onClose()
  }
  return createPortal(
    <div className="fixed inset-0 z-[130] grid place-items-center bg-[var(--ui-overlay)] sm:p-4"
      onMouseDown={event => { if (event.target === event.currentTarget) leave() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="workspace-settings-title" tabIndex={-1}
        onKeyDown={event => settingsKeys(event, leave)}
        className="flex h-[100dvh] w-full max-w-[72rem] flex-col overflow-hidden border border-line-strong bg-surface-1 text-ink shadow-overlay outline-none sm:h-[min(48rem,calc(100dvh-2rem))] sm:rounded-panel">
        <header className="flex min-h-(--ui-panel) shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2">
          <h1 id="workspace-settings-title" className="text-ui-title font-semibold">Workspace settings</h1>
          <button type="button" onClick={() => leave()} className="tool-button" aria-label="Close workspace settings"><X size={18} /></button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <Navigation page={page} select={leave} />
          <div key={page} role="region" aria-label={page} tabIndex={0} className="min-h-0 min-w-0 flex-1 overflow-auto focus-visible:outline-offset-[-2px]">
            <Panel page={page} props={props} />
          </div>
        </div>
      </div>
    </div>, document.body,
  )
}
