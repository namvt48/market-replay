import { lazy, Suspense, useId, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { useDismissableLayer } from '../hooks/use-dismissable-layer'
import { ChevronDown, ChevronRight, PanelsTopLeft, Search, Star } from 'lucide-react'
import { z } from 'zod'
import { preferenceStorage } from '../store/preference-sync'
import { useAdvanced } from './lab-view'
import { ToolSummary } from './ToolSummary'
import './workbench.css'
import type { LabProps } from './workbench'

const tools = {
  'Trade filmstrip': lazy(() => import('./Filmstrip').then(m => ({ default: m.Filmstrip }))),
  'Spaced practice': lazy(() => import('./PracticeQueue').then(m => ({ default: m.PracticeQueue }))),
  'Mistake library': lazy(() => import('./Mistakes').then(m => ({ default: m.Mistakes }))),
  'Playbook quality': lazy(() => import('./QualityScore').then(m => ({ default: m.QualityScore }))),
  'Multiple testing': lazy(() => import('./TestingSuite').then(m => ({ default: m.TestingSuite }))),
  'Edge decay': lazy(() => import('./Decay').then(m => ({ default: m.Decay }))),
  'Parameter robustness': lazy(() => import('./Robustness').then(m => ({ default: m.Robustness }))),
  'Opportunity census': lazy(() => import('./OpportunitiesLab').then(m => ({ default: m.OpportunitiesLab }))),
  'Portfolio backtest': lazy(() => import('./Portfolio').then(m => ({ default: m.Portfolio }))),
  'Experiment registry': lazy(() => import('./Registry').then(m => ({ default: m.Registry }))),
  'Data quality & backups': lazy(() => import('./DataCenter').then(m => ({ default: m.DataCenter }))),
  'Edge discovery': lazy(() => import('./Discovery').then(m => ({ default: m.Discovery }))),
  'Regime matrix': lazy(() => import('./Similar').then(m => ({ default: m.Regimes }))),
  'Similar setups': lazy(() => import('./Similar').then(m => ({ default: m.Similarity }))),
  'Confluence': lazy(() => import('./Discovery').then(m => ({ default: m.Confluence }))),
  'Market context': lazy(() => import('./ContextPanel').then(m => ({ default: m.ContextPanel }))),
  'Opportunity analysis': lazy(() => import('./Policy').then(m => ({ default: m.Opportunities }))),
  'Strategy attribution': lazy(() => import('./Policy').then(m => ({ default: m.Attribution }))),
  'Exit simulator': lazy(() => import('./Policy').then(m => ({ default: m.Simulator }))),
  'Edge stability': lazy(() => import('./RiskBench').then(m => ({ default: m.Stability }))),
  'Monte Carlo': lazy(() => import('./RiskBench').then(m => ({ default: m.MonteCarlo }))),
  'Bayesian edge': lazy(() => import('./RiskBench').then(m => ({ default: m.Bayesian }))),
  'Strategy comparison': lazy(() => import('./Comparison').then(m => ({ default: m.Comparison }))),
  'Daily & weekly review': lazy(() => import('./Process').then(m => ({ default: m.PeriodReview }))),
  'Rule compliance': lazy(() => import('./Process').then(m => ({ default: m.Compliance }))),
  'Trading psychology': lazy(() => import('./Process').then(m => ({ default: m.Psychology }))),
  'Screenshot timeline': lazy(() => import('./Timeline').then(m => ({ default: m.Timeline }))),
  'Playbook performance': lazy(() => import('./Playbook').then(m => ({ default: m.Examples }))),
  'AI research assistant': lazy(() => import('./Assistant').then(m => ({ default: m.Assistant }))),
  'Research notebook': lazy(() => import('./Notebook').then(m => ({ default: m.Notebook }))),
} satisfies Record<string, ComponentType<LabProps>>

export type Analysis = 'Overview' | keyof typeof tools
const groups: [string, Analysis[]][] = [
  ['Exploration', ['Edge discovery', 'Regime matrix', 'Similar setups', 'Confluence', 'Market context']],
  ['Execution', ['Opportunity census', 'Opportunity analysis', 'Strategy attribution', 'Exit simulator']],
  ['Validation', ['Multiple testing', 'Edge decay', 'Parameter robustness', 'Portfolio backtest', 'Edge stability', 'Monte Carlo', 'Bayesian edge', 'Strategy comparison']],
  ['Review', ['Trade filmstrip', 'Spaced practice', 'Mistake library', 'Playbook quality', 'Daily & weekly review', 'Rule compliance', 'Trading psychology', 'Screenshot timeline', 'Playbook performance']],
  ['Resources', ['Experiment registry', 'Data quality & backups', 'AI research assistant', 'Research notebook']],
]

interface NavigationProps {
  active: Analysis
  choose: (name: Analysis) => void
}

const allTools: Analysis[] = ['Overview', ...groups.flatMap(([, names]) => names)]
export function initialTool(value: string | null): Analysis {
  return allTools.find(t=>t===value) ?? 'Overview'
}
const storageKey = 'market-replay:lab-tools:v1'
const savedTools = z.object({ favorites: z.array(z.string()), recent: z.array(z.string()), collapsed: z.array(z.string()) })
interface Preferences { favorites: Analysis[]; recent: Analysis[]; collapsed: string[] }

function readTools(active: Analysis): Preferences {
  const valid = (names: string[]) => [...new Set(names)].filter((name): name is Analysis => allTools.some(t => t === name))
  try {
    const raw = preferenceStorage.getItem(storageKey)
    if (raw) {
      const saved = savedTools.parse(JSON.parse(raw))
      return { favorites: valid(saved.favorites), recent: valid(saved.recent).slice(0, 4), collapsed: saved.collapsed }
    }
  } catch (error) { console.warn('Could not restore research tools', error) }
  const collapsed = groups.filter(([, tools]) => !tools.includes(active)).map(([name]) => name)
  return { favorites: [], recent: [], collapsed }
}

function toggle<T>(items: T[], value: T): T[] {
  return items.includes(value) ? items.filter(item => item !== value) : [...items, value]
}

interface GroupProps {
  title: string
  names: Analysis[]
  expanded: boolean
  toggleGroup: () => void
  select: (title: Analysis) => ReactElement
  children?: ReactNode
}

function ToolGroup({ title, names, expanded, toggleGroup, select, children }: GroupProps): ReactElement {
  return <div className="lab-tool-group">
    <h2><button type="button" aria-label={title} aria-expanded={expanded} onClick={toggleGroup}>
      {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}{title}
    </button></h2>
    {expanded && <>{names.map(select)}{children}</>}
  </div>
}

interface ToolItemProps extends NavigationProps {
  name: Analysis
  shortcut?: string
  favorite: boolean
  onFavorite: () => void
}

function ToolItem({ name, shortcut, active, choose, favorite, onFavorite }: ToolItemProps): ReactElement {
  const label = (favorite ? 'Remove from favorites: ' : 'Add to favorites: ') + name
  return <div className="lab-tool-item">
    <button type="button" aria-pressed={active === name} onClick={() => choose(name)}>
      {shortcut && <span className="sr-only">{shortcut}: </span>}{name}
    </button>
    {shortcut !== 'Recent' && <button type="button" className="lab-star" aria-label={shortcut ? shortcut + ': ' + label : label}
      title={label} data-favorite={favorite} onClick={onFavorite}>
      <Star size={15} fill={favorite ? 'currentColor' : 'none'} aria-hidden />
    </button>}
  </div>
}

export function ToolNavigation({ active, choose }: NavigationProps): ReactElement {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const navigation = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const toolsId = useId()
  function collapse() {
    setExpanded(false)
    trigger.current?.focus()
  }
  useDismissableLayer({
    open: expanded,
    layerRef: navigation,
    onDismiss: reason => {
      if (reason === 'escape') collapse()
      else setExpanded(false)
    },
  })
  const [prefs, setPrefs] = useState(() => readTools(active))
  const [unsaved, setUnsaved] = useState(false)
  const [advanced, setAdvanced] = useAdvanced()
  const term = query.trim().toLowerCase()
  const matches = (label: string) => label.toLowerCase().includes(term)
  const filtered = term ? allTools.filter(name => matches(name) || groups.some(([group, names]) => matches(group) && names.includes(name))) : []
  function update(next: Preferences) {
    setPrefs(next)
    try { preferenceStorage.setItem(storageKey, JSON.stringify(next)); setUnsaved(false) }
    catch { setUnsaved(true) }
  }
  function open(name: Analysis) {
    const group = groups.find(([, tools]) => tools.includes(name))
    if (name !== prefs.recent[0] || (group && prefs.collapsed.includes(group[0]))) {
      update({ ...prefs, recent: [name, ...prefs.recent.filter(t => t !== name)].slice(0, 4),
        collapsed: prefs.collapsed.filter(title => title !== group?.[0]) })
    }
    choose(name)
    if (expanded) collapse()
  }
  const item = (name: Analysis, shortcut?: string) =>
    <ToolItem key={name} name={name} active={active} choose={open} favorite={prefs.favorites.includes(name)} shortcut={shortcut}
      onFavorite={() => update({ ...prefs, favorites: toggle(prefs.favorites, name) })} />
  const group = (title: string, names: Analysis[], children?: ReactNode, shortcut?: string) =>
    <ToolGroup key={title} title={title} names={names} expanded={!prefs.collapsed.includes(title)}
      toggleGroup={() => update({ ...prefs, collapsed: toggle(prefs.collapsed, title) })} select={name => item(name, shortcut)}>{children}</ToolGroup>
  const links = <>{matches('Playbooks') && <a href="/research?playbooks=1">Playbooks</a>}
    {matches('Challenges') && <a href="/research?challenge=1">Challenges</a>}</>
  return <div ref={navigation} className="lab-navigation" data-expanded={expanded}>
    <button ref={trigger} type="button" className="lab-choose-tool" aria-controls={toolsId}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <PanelsTopLeft size={16} aria-hidden />
      <span>Research tools</span>
      <strong>{active}</strong>
      <ChevronDown size={16} aria-hidden />
    </button>
    <nav id={toolsId} aria-label="Research tools" className="lab-tools lab-browser">
    <div className="lab-tool-controls">
      <label><Search size={16} aria-hidden /><input type="search" placeholder="Search tools" aria-label="Search research tools" value={query}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key === 'Escape') setQuery('')
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && filtered.length) open(filtered[0])
        }} /></label>
      <div className="lab-modes" role="group" aria-label="Research detail">
        <button type="button" aria-pressed={!advanced} onClick={() => setAdvanced(false)}>Simple</button>
        <button type="button" aria-pressed={advanced} onClick={() => setAdvanced(true)}>Advanced</button>
      </div>
      {unsaved && <small role="alert">Tool preferences could not be saved.</small>}
    </div>
    {term ? <div className="lab-matches">
      {filtered.map(name => item(name))}{links}
      {!filtered.length && !matches('Playbooks') && !matches('Challenges') && <p role="status">No matching tools. <button onClick={() => setQuery('')}>Clear search</button></p>}
    </div> : <>
      {!!prefs.favorites.length && group('Favorites', prefs.favorites, null, 'Favorite')}
      {!!prefs.recent.length && group('Recently used', prefs.recent, null, 'Recent')}
      {group('Strategy', ['Overview'], links)}
      {groups.map(([title, names]) => group(title, names))}
    </>}
    </nav>
  </div>
}

export function Workbench({ name, ...lab }: LabProps & { name: keyof typeof tools }): ReactElement {
  const Tool = tools[name]
  const [advanced] = useAdvanced()
  return <Suspense fallback={<p role="status">Opening {name}…</p>}>
    <div className="lab-report" data-detail={advanced ? 'advanced' : 'simple'}>
      <ToolSummary name={name} plans={lab.plans} rows={lab.rows} all={lab.all} contexts={lab.contexts} batches={lab.batches}
        study={lab.study} catalog={lab.catalog} pins={lab.pins} phase={lab.phase} />
      <Tool {...lab} />
    </div>
  </Suspense>
}
