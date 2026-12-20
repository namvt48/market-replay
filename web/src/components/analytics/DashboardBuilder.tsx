import { useCallback, useMemo, useState, type FormEvent } from 'react'
import type { AnalyticsPerformance, AnalyticsSource } from '../../api/analytics'
import { formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { loadCatalog, type Catalog } from '../../research/records'
import { useStation } from '../../store/workstation'
import { useUiStore } from '../../store/ui-store'
import { useAnalyticsResource } from './use-analytics-resource'
import { permittedScopes, sourceKey, type Sample, type Scope } from './dashboard-data'
import { runReport, useReport } from './report-client'
import { defaultLayout, metricKeys, metrics, plotKeys, plots, readShelf, saveShelf, units, type Layout, type Shelf, type Unit } from './dashboard-layout'
import { amount, fixed, ink, sign, type Range, type Series } from './dashboard-math'
import { DashboardGrid } from './DashboardGrid'
import './dashboard.css'

interface Props { performance: AnalyticsPerformance; sources: AnalyticsSource[]; timezone: ChartTimezone; threshold: number }
interface LocationProps extends Props { catalog?: Catalog; options: Scope[]; primary?: Scope; scope: string }
interface EditorProps { layout: Layout; edit: (patch: Partial<Layout>) => void; hideWin: boolean }
interface MenuProps { layout: Layout; shelf: Shelf; publish: (next: Shelf) => void; dirty: boolean }

function SavedLayouts({ layout, shelf, publish, dirty }: MenuProps) {
  const [action, setAction] = useState('')
  const [name, setName] = useState('')
  const naming = action === 'New' || action === 'Duplicate' || action === 'Rename'
  const valid = !!name.trim() && !shelf.boards.some(b => b.name.toLowerCase() === name.trim().toLowerCase())
  function submit(e: FormEvent) {
    e.preventDefault()
    if (naming && !valid) return
    const next = name.trim()
    const current = shelf.boards.map(b => b.name === layout.name ? layout : b)
    if (action === 'Delete') {
      const boards = current.filter(b => b.name !== layout.name)
      publish(boards.length ? { active: boards[0].name, boards } : { active: 'Review', boards: [defaultLayout('Review')] })
    } else if (action === 'Reset') {
      publish({ active: layout.name, boards: current.map(b => b.name === layout.name ? defaultLayout(b.name) : b) })
    } else if (action === 'Rename') {
      publish({ active: next, boards: current.map(b => b.name === layout.name ? { ...b, name: next } : b) })
    } else publish({ active: next, boards: [...current, action === 'New' ? defaultLayout(next) : { ...layout, name: next }] })
    setAction('')
  }
  return <>
    <div className="db-controls">
      <label>Dashboard<select aria-label="Dashboard" className="field-input" disabled={!!action} value={layout.name} onChange={e => publish({ ...shelf, active: e.target.value })}>
        {shelf.boards.map(b => <option key={b.name}>{b.name}</option>)}
      </select></label>
      <button className="primary-button" disabled={!!action} onClick={() => publish(shelf)}>Save{dirty && ' changes'}</button>
      {['New','Duplicate','Rename','Delete','Reset'].map(command => <button className="secondary-button" key={command}
        disabled={shelf.boards.length >= 32 && (command === 'New' || command === 'Duplicate')}
        onClick={() => { setAction(command); setName(command === 'Rename' ? layout.name : '') }}>{command}</button>)}
      <span className="text-ui-meta text-muted">Local to this browser</span>
    </div>
    {action && <form className="db-controls db-confirm" onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') setAction('') }}>
      {naming ? <label>{action} dashboard<input autoFocus required maxLength={48} placeholder="Dashboard name" className="field-input" value={name} onChange={e => setName(e.target.value)} /></label>
        : <span>{action} “{layout.name}”? {action === 'Delete' && shelf.boards.length === 1 && 'A default dashboard will replace it.'} Trades are unchanged.</span>}
      {naming && name.trim() && !valid && <span>Choose a unique name.</span>}
      <button className="primary-button" disabled={naming && !valid}>Confirm {action.toLowerCase()}</button>
      <button type="button" className="secondary-button" onClick={() => setAction('')}>Cancel</button>
    </form>}
  </>
}

function Choices({ layout, edit, hideWin }: EditorProps) {
  return <div className="db-choices">
    <fieldset><legend>Metrics</legend>{metricKeys.map(k => k === 'win' && hideWin ? null : <label key={k}>
      <input type="checkbox" checked={layout.metrics.includes(k)} onChange={e => edit({ metrics: e.target.checked
        ? [...layout.metrics, k] : layout.metrics.filter(m => m !== k) })} />{metrics[k]}</label>)}</fieldset>
    <fieldset><legend>Charts</legend>{plotKeys.map(id => {
      const enabled = layout.tiles.some(t => t.id === id)
      return <label key={id}><input type="checkbox" checked={enabled} disabled={enabled && layout.tiles.length === 1}
        onChange={() => edit({ tiles: enabled ? layout.tiles.filter(t => t.id !== id) : [...layout.tiles, { id, wide: false, height: 220 }] })} />{plots[id]}</label>
    })}</fieldset>
    <label>Rolling window<select className="field-input" value={layout.window} onChange={e => edit({ window: Number(e.target.value) })}>
      {[2,5,10,20,50,100,250].map(n => <option key={n} value={n}>{n} closes</option>)}
    </select></label>
    <p>Drag the grip to move a chart. Drag its lower-right corner to resize. With focus on either handle, use arrow keys. Keep at least one chart.</p>
  </div>
}

interface TableProps { series: Series[]; layout: Layout; hideWin: boolean }
function Scorecard({ series, layout, hideWin }: TableProps) {
  const visible = layout.metrics.filter(m => m !== 'win' || !hideWin)
  if (!visible.length) return null
  return <div className="db-table overflow-x-auto"><table className="analytics-table" aria-label="Dashboard metrics">
    <thead><tr><th>Source</th>{visible.map(m => <th key={m}>{metrics[m]}</th>)}</tr></thead>
    <tbody>{series.map(({ name, stats, color }, i) => <tr key={i}>
      <th scope="row" style={{ color: ink(color) }} title={name}>{name}</th>
      {visible.map(m => {
        const v = stats[m]
        const text = v === null ? '—' : m === 'count' ? v : m === 'win' ? fixed(v, 1) + '%' : m === 'sharpe' || m === 'sortino' ? fixed(v) : amount(v, layout.unit)
        return <td key={m} style={{ color: v !== null && ['net','expectancy','dd'].includes(m) ? sign(v) : undefined }}>{text}</td>
      })}
    </tr>)}</tbody>
  </table></div>
}

function eligible(primary: Scope, options: Scope[], keys: string[]) {
  const used = new Set(primary.cohort.sessions.map(s => s.id)), chosen: Scope[] = []
  const allowed = (o: Scope) => o.cohort.phase === primary.cohort.phase && !o.cohort.sessions.some(s => used.has(s.id))
  for (const key of keys) {
    const choice = options.find(o => o.key === key)
    if (!choice || !allowed(choice)) continue
    chosen.push(choice)
    choice.cohort.sessions.forEach(s => used.add(s.id))
  }
  return { chosen, available: options.filter(allowed) }
}
interface ViewerProps extends LocationProps { layout: Layout; edit: EditorProps['edit']; hideWin: boolean }
function Viewer({ primary, options, layout, edit, timezone, catalog, performance, threshold, hideWin }: ViewerProps) {
  const [range, select] = useState<Range | null>(null)
  const read = useMemo(() => {
    const cache = new Map<string, Sample>()
    return async (scope: Scope, signal: AbortSignal) => {
      if (!catalog) return runReport('sample', { current: performance, plans: [], zone: timezone }, signal)
      const saved = cache.get(scope.key)
      if (saved) return saved
      const sample = await runReport('sample', { scope, current: performance, plans: catalog.plans, zone: timezone }, signal)
      signal.throwIfAborted()
      if (cache.size >= 4) cache.delete(cache.keys().next().value!)
      cache.set(scope.key, sample)
      return sample
    }
  }, [catalog, performance, timezone])
  const { chosen, available } = useMemo(() => primary ? eligible(primary, options, layout.comparisons)
    : { chosen: [], available: [] }, [primary, options, layout.comparisons])
  const load = useCallback(async (signal: AbortSignal) => {
    if (!primary) return [await runReport('sample', { current: performance, plans: [], zone: timezone }, signal)]
    return Promise.all([primary, ...chosen].map(scope => read(scope, signal)))
  }, [primary, chosen, performance, timezone, read])
  const result = useAnalyticsResource(true, load)
  return <>
    <div className="db-controls">
      <label>Compare<select className="field-input" aria-label="Compare sources" disabled={!available.length || chosen.length >= 3} value=""
        onChange={e => edit({ comparisons: [...chosen.map(s => s.key), e.target.value] })}>
        <option value="">{available.length ? 'Add source or strategy' : 'No other eligible sources'}</option>
        {available.map(o => <option value={o.key} key={o.key}>{o.report?.type ?? 'Strategy'} · {o.name}</option>)}
      </select></label>
      {chosen.map(o => <button key={o.key} className="secondary-button" aria-label={'Remove ' + o.name}
        onClick={() => edit({ comparisons: layout.comparisons.filter(key => key !== o.key) })}>{o.name} ×</button>)}
      <span className="text-ui-meta text-muted">Up to 4 · same phase · distinct sessions</span>
      {chosen.length !== layout.comparisons.length && <button className="secondary-button" onClick={() => edit({ comparisons: chosen.map(s => s.key) })}>Remove unavailable comparisons</button>}
    </div>
    {result.status === 'success' ? <Results samples={result.data} layout={layout} edit={edit} timezone={timezone} range={range} select={select} threshold={threshold} hideWin={hideWin} />
      : result.status === 'error' ? <p role="alert">Could not read this selection. Check access or remove a comparison. <button className="secondary-button" onClick={result.retry}>Retry</button></p>
        : <p role="status">Reading eligible closes and entry context…</p>}
  </>
}
interface ResultProps extends EditorProps, Pick<Props,'timezone' | 'threshold'> {
  samples: Sample[]; range: Range | null; select: (range: Range | null) => void
}
function Results({ samples, layout, edit, timezone, range, select, threshold, hideWin }: ResultProps) {
  const simulate = layout.tiles.some(tile => tile.id === 'fan')
  const input = useMemo(() => ({ samples, unit: layout.unit, threshold, range, simulate }), [samples, layout.unit, threshold, range, simulate])
  const result = useReport('dashboard', input)
  if (result.status === 'error') return <p role="alert">{result.error.message} <button className="secondary-button" onClick={result.retry}>Retry</button></p>
  if (result.status !== 'success') return <p role="status">Calculating dashboard…</p>
  const { series } = result.data
  const notes = [...new Set(samples.flatMap(s => s.notes))]
  return <>
    <Scorecard series={series} layout={layout} hideWin={hideWin} />
    <div className="db-controls text-ui-table">
      {range && <button className="secondary-button" onClick={() => select(null)}>Clear range · {formatChartTime(range[0], timezone, true, true)} – {formatChartTime(range[1], timezone, true, true)}</button>}
      <span>Drag across a timeline to filter all charts. Keyboard: arrows to inspect, Enter at each end.</span>
      <details><summary>Method &amp; coverage</summary>
        <p>Net results after recorded costs. % uses starting capital, summed for pooled sessions. Drawdown is measured from the running peak in the same units. Older reports may estimate starting capital from account equity. Ticks are net per contract per close, single instrument only. R requires recorded risk. Breakeven affects win rate only.</p>
        <p>Range resets cumulative sums and peaks. Sharpe and Sortino use active close dates, zero hurdle, no annualization. Historical VaR and CVaR show loss at 95% and require 20 dates. Repeated dates may share market moves.</p>
        <p>Comparisons overlay cumulative P&amp;L, drawdown, rolling expectancy and risk vs return. Other charts show the primary source. The R histogram and excursion ticks use their own eligible closes.</p>
      </details>
    </div>
    <div className="db-controls text-ui-meta">{series.map((s, i) => <span key={i} style={{ color: ink(s.color) }}>{s.name} · {s.observations.length}/{s.rows.length} eligible · {s.days.size} active days{!s.observations.length && (s.mixed ? ' · mixed instruments' : s.rows.length ? ' · missing ' + layout.unit + ' basis' : ' · no closes')}</span>)}
      {notes.map(n => <span className="text-muted" key={n}>{n}</span>)}</div>
    <DashboardGrid layout={layout} series={series} simulation={result.data.simulation} zone={timezone} change={tiles => edit({ tiles })} select={select} range={range} />
  </>
}

function Workspace(props: LocationProps) {
  const [initial] = useState(() => readShelf(props.scope))
  const [shelf, setShelf] = useState(initial.data)
  const [status, setStatus] = useState(initial.message)
  const [dirty, setDirty] = useState(false)
  const [custom, setCustom] = useState(false)
  const { hideWinRate, privacy } = useStation()
  const active = shelf.boards.find(b => b.name === shelf.active)!
  const locked = privacy === 'r' || privacy === 'ticks'
  const layout = locked ? { ...active, unit: privacy === 'r' ? 'R' as const : 'ticks' as const } : active
  function edit(patch: Partial<Layout>) {
    setShelf({ ...shelf, boards: shelf.boards.map(b => b === active ? { ...active, ...patch } : b) })
    setDirty(true)
    setStatus('')
  }
  function publish(next: Shelf) {
    try {
      saveShelf(props.scope, next)
      setShelf(next)
      setDirty(false)
      setStatus('Saved locally.')
    } catch { setStatus('Could not save. Check browser storage and try again.') }
  }
  const editor = { edit, layout, hideWin: hideWinRate }
  return <>
    <SavedLayouts layout={active} shelf={shelf} publish={publish} dirty={dirty} />
    <div className="db-controls">
      <label>Unit<select aria-label="Unit" className="field-input" disabled={locked} value={layout.unit} onChange={e => edit({ unit: e.target.value as Unit })}>
        {units.map(u => <option key={u}>{u}</option>)}</select></label>
      <button className="secondary-button" aria-expanded={custom} onClick={() => setCustom(!custom)}>Metrics &amp; charts</button>
      <span role="status" className="text-ui-table text-muted">{status || (dirty ? 'Unsaved changes' : '')}</span>
    </div>
    {custom && <Choices {...editor} />}
    <Viewer key={layout.name} {...props} {...editor} />
  </>
}

function Builder(props: Props) {
  const { sources, performance } = props
  const catalog = useAnalyticsResource(true, loadCatalog)
  const options = useMemo(() => catalog.status === 'success' ? permittedScopes(catalog.data, sources) : [], [catalog, sources])
  const current = sourceKey(performance.source)
  const [selected, setSelected] = useState(current)
  const primary = options.find(o => o.key === selected)
  const scope = primary?.key ?? current
  return <section className="db-builder" aria-label="Dashboard Builder">
    <div className="db-controls">
      <h2 className="text-ui-section font-semibold">Dashboard Builder</h2>
      <label>Primary<select aria-label="Primary" className="field-input" value={scope} onChange={e => setSelected(e.target.value)}>
        {!options.some(o => o.key === current) && <option value={current}>{performance.source.title}</option>}
        {options.map(o => <option key={o.key} value={o.key}>{o.report?.type ?? 'Strategy'} · {o.name} · {o.cohort.phase}</option>)}
      </select></label>
    </div>
    {catalog.status === 'error' && <p role="alert">Strategy catalog unavailable. Showing report closes only. <button className="secondary-button" onClick={catalog.retry}>Retry</button></p>}
    {catalog.status === 'loading' || catalog.status === 'idle' ? <p role="status">Checking eligible sources…</p>
      : <Workspace key={scope} {...props} scope={scope} catalog={catalog.status === 'success' ? catalog.data : undefined} options={options} primary={primary} />}
  </section>
}

export default function DashboardBuilder(props: Props) {
  const { hideResults, privacy } = useStation()
  const blind = useUiStore(s => s.blindReplay)
  if (blind || hideResults || privacy === 'hidden' || privacy === 'points') return <p role="status">Dashboard hidden by replay or result privacy settings.</p>
  return <Builder {...props} />
}
