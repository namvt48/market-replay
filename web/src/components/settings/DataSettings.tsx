import { Download } from 'lucide-react'
import { useState } from 'react'
import type { SymbolMeta, SymbolRange } from '../../api/types'
import { TRADINGVIEW_SHORTCUTS } from '../../hooks/tradingview-shortcuts'
import { intervalLabel } from '../../replay/timeframe-preferences'
import { useReplaySelector } from '../../replay/use-replay'
import { useAppearance } from '../../store/appearance'
import { useResearchDefaults } from '../../store/research-defaults'
import { useWorkspaceSettingsStore } from '../../store/workspace-settings-store'
import { useDisclosure } from '../trading/disclosure'
import { SettingRow, SettingsPage } from './Controls'

const shortcuts = [
  { id: 'workspace-search', category: 'Workspace', action: 'Search workspaces and commands', keys: ['Ctrl/⌘', 'K'], note: undefined },
  ...TRADINGVIEW_SHORTCUTS.filter(item => item.support !== 'unavailable'),
]

export function Shortcuts() {
  const [query, setQuery] = useState('')
  const terms = query.trim().toLowerCase().split(/[+\s]+/).filter(Boolean)
  const matches = terms.length ? shortcuts.filter(({ action, category, keys }) => {
    const text = (action + ' ' + category + ' ' + keys.join(' ')).toLowerCase()
    return terms.every(term => text.includes(term))
  }) : shortcuts
  return <SettingsPage title="Keyboard shortcuts" description="Search the current chart bindings by action, category or key. Close settings to use a shortcut.">
    <div className="flex flex-wrap items-center gap-3 border-b border-line py-4">
      <input type="search" className="field-input w-80 max-w-full" placeholder="Search action or key" aria-label="Search shortcuts"
        value={query} onChange={event => setQuery(event.currentTarget.value)} />
      <span className="text-ui-table text-muted" role="status">{matches.length ? matches.length + ' bindings' : 'No matches. Try a different key or action.'}</span>
    </div>
    <ul className="divide-y divide-line">
      {matches.map(item => <li className="flex min-h-(--ui-row) flex-wrap items-center justify-between gap-2 py-2" key={item.id}>
        <div className="flex-[1_1_16rem] text-ui-body">
          {item.action}<span className="ml-2 text-ui-meta text-dim">{item.category}</span>
          {item.note && <p className="mt-1 text-ui-meta text-muted">{item.note}</p>}
        </div>
        <div className="flex flex-wrap gap-1">{item.keys.map(key => <kbd key={key} className="rounded-control border border-line-strong bg-surface-2 px-2 py-1 font-sans text-ui-meta font-medium">{key}</kbd>)}</div>
      </li>)}
    </ul>
  </SettingsPage>
}

function ExportSettings({ restricted }: { restricted: boolean }) {
  const { sealed } = useDisclosure()
  const executionModel = useWorkspaceSettingsStore(state => restricted || sealed ? undefined : state.executionModel)
  const appearance = useAppearance()
  const { minDays, minR, paths, stressCents } = useResearchDefaults()
  const executionCosts = useWorkspaceSettingsStore(state => state.executionCosts)
  const download = () => {
    const settings = { appearance, research: { minDays, minR, paths, stressCents }, executionCosts, executionModel }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }))
    link.download = 'market-replay-settings.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return <SettingRow label="Settings export" detail="Save device preferences, research defaults and custom execution costs as JSON. No trades or journal notes are included.">
    <button type="button" className="secondary-button" onClick={download}><Download size={16} />Export settings</button>
  </SettingRow>
}

function CacheStatus() {
  const { bars, state } = useReplaySelector(s => ({ bars: s.viewportCachedBars, state: s.eagerState }))
  return <SettingRow label="Viewport cache" detail="Chart history in memory. The replay engine manages this cache automatically.">
    <div className="text-ui-table text-muted"><span className="capitalize">{state}</span> · <span className="font-mono text-ink">{bars.toLocaleString('en-US')}</span> bars</div>
  </SettingRow>
}

function Dataset({ symbols }: { symbols: SymbolMeta[] }) {
  const [code, select] = useState('')
  const symbol = symbols.find(item => item.symbol === code) ?? symbols[0]
  if (!symbol) return <p className="py-4 text-ui-table text-muted" role="status">No instrument metadata available.</p>
  const ranges = Object.entries(symbol.ranges).filter((entry): entry is [string, SymbolRange] => entry[1] !== undefined)
  return <>
    <SettingRow label="Market dataset" detail={symbol.name + ' · ' + symbol.sessionTz}>
      <select className="field-input w-40 max-w-full" aria-label="Dataset instrument" value={symbol.symbol} onChange={event => select(event.currentTarget.value)}>
        {symbols.map(item => <option key={item.symbol}>{item.symbol}</option>)}
      </select>
    </SettingRow>
    {!ranges.length ? <p className="py-4 text-ui-table text-muted">No coverage reported for this instrument.</p> : (
      <table aria-label="Dataset coverage" className="w-full text-left text-ui-table">
        <thead className="text-muted"><tr><th className="py-2">Timeframe</th><th>From · UTC</th><th>To · UTC</th></tr></thead>
        <tbody>{ranges.map(([interval, range]) => <tr key={interval} className="h-(--ui-row) border-y border-line font-mono">
          <td>{intervalLabel(interval)}</td><td>{new Date(range.from * 1000).toISOString().slice(0, 10)}</td><td>{new Date(range.to * 1000).toISOString().slice(0, 10)}</td>
        </tr>)}</tbody>
      </table>)}
  </>
}

export function DataSettings({ symbols, blind }: { symbols: SymbolMeta[]; blind: boolean }) {
  return <SettingsPage title="Data & Storage" description="Market data files and browser preferences are separate from the workspace database.">
    <ExportSettings restricted={blind} />
    {blind ? <p role="status" className="py-4 text-ui-body text-muted">Database downloads, cache details and dataset dates are hidden during Blind Replay.</p> : <>
      <SettingRow label="Database backup" detail="Download the SQLite database, including saved sessions, journals and synced preferences. Keep this private file secure.">
        <a href="/api/v1/backup/db" download className="secondary-button"><Download size={16} />Backup DB</a>
      </SettingRow>
      <CacheStatus />
      <Dataset symbols={symbols} />
    </>}
  </SettingsPage>
}
