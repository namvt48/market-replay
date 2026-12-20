import { Eye, EyeOff, Lock, LockOpen, Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import type { SerializedDrawing } from 'lightweight-charts-drawing'
import type { Timeframe } from '../../api/types'
import { ChartSyncControls } from '../../chart-workspace/ChartSyncControls'
import { readChartTemplates, saveChartTemplate, type ChartTemplate } from '../../chart-workspace/chart-templates'
import { captureStyles } from '../../chart-workspace/drawing-styles'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { magnetSettings, type MagnetSettings } from '../../replay/drawing-magnet'
import {
  changeObject, drawingObjectsRevision, moveLayers, objectOptions, subscribeDrawingObjects,
  timeframeVisibility, visibilityLabel, visibleInFrame,
} from '../../replay/drawing-objects'
import { replayEngine } from '../../replay/replay-engine'
import { normalizeTimeframe } from '../../replay/timeframe'
import { useReplaySelector } from '../../replay/use-replay'
import { uiText } from '../../locale/text'

const field = 'h-8 min-w-0 rounded-control border border-line-strong bg-surface-1 px-2 text-ui-control text-ink'
const button = 'h-8 rounded-control border border-line-strong bg-surface-2 px-2 text-ui-control hover:bg-surface-3 disabled:opacity-40'
const icon = 'grid size-8 shrink-0 place-items-center rounded-control text-muted hover:bg-surface-3 hover:text-ink aria-pressed:text-active-bright'
const sources = [
  ['ohlc', 'Candle OHLC'], ['swings', 'Confirmed swing highs and lows'],
  ['extremes', 'Session high and low'], ['levels', 'Session open, previous high, low, close and 100-tick levels'],
] as const

function MagnetControls() {
  const settings = useSyncExternalStore(magnetSettings.subscribe, magnetSettings.getSnapshot)
  const [error, setError] = useState(false)
  function update(patch: Partial<MagnetSettings>) {
    try { magnetSettings.update(patch); setError(false) } catch { setError(true) }
  }
  return <fieldset className="grid gap-2 text-ui-control">
    <legend className="mb-2 font-semibold">Drawing magnet</legend>
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={settings.enabled} onChange={event => update({ enabled: event.target.checked })} />
      Snap drawing anchors
    </label>
    <label className="flex items-center gap-2">Radius
      <input className="min-w-0 flex-1" type="range" min="1" max="24" value={settings.radius} onChange={event => update({ radius: event.target.valueAsNumber })} />
      <span className="w-10 text-right tabular-nums">{settings.radius} px</span>
    </label>
    {sources.map(([key, label]) => <label key={key} className="flex items-baseline gap-2">
      <input type="checkbox" checked={settings[key]} disabled={settings[key] && sources.filter(([k]) => settings[k]).length === 1}
        onChange={event => update({ [key]: event.target.checked })} />{uiText(label)}
    </label>)}
    <p className="text-ui-meta text-muted">Uses loaded bars through the anchor only. Session levels use available history.</p>
    {error && <p role="alert">Could not save magnet settings</p>}
  </fieldset>
}

function templateList() {
  try { return readChartTemplates() } catch { return null }
}

function ChartTemplates() {
  const { state, dispatch } = useChartWorkspace()
  const [templates, setTemplates] = useState(templateList)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [applied, setApplied] = useState('')
  const pane = state.panes[state.activePaneId]
  function save() {
    const active = replayEngine.getSnapshot()
    if (active.activeViewId !== pane.id || active.timeframe !== pane.timeframe) return setError('Wait for the chart to load.')
    try {
      const drawingStyles = captureStyles(pane.drawingStyles, replayEngine.drawingObjects(), active.selectedDrawing)
      const next = saveChartTemplate(name, { name, timeframe: pane.timeframe, settings: pane.settings,
        drawingStyles, indicators: replayEngine.chartIndicators(pane.id) })
      setTemplates(next); setName(''); setError(''); setApplied('')
    } catch { setError('Could not save chart template.') }
  }
  function apply(template: ChartTemplate) {
    const active = replayEngine.getSnapshot()
    if (active.activeViewId !== pane.id || active.timeframe !== pane.timeframe) return setError('Wait for the chart to load.')
    if (template.timeframe.endsWith('s') && !(active.activeSymbol ?? active.symbol)?.ranges['5s']) {
      return setError('Seconds require 5-second history for this symbol.')
    }
    const { timeframe, drawingStyles, settings, indicators } = template
    replayEngine.pause()
    replayEngine.setDrawingTool(null)
    replayEngine.applyChartIndicators(pane.id, indicators)
    const updated = { ...pane, timeframe, settings, drawingStyles }
    dispatch({ type: 'replace', state: { ...state, timezone: settings.timezone, panes: { ...state.panes, [pane.id]: updated } } })
    setError(''); setApplied(template.name)
  }
  function remove(item: ChartTemplate) {
    try { setTemplates(saveChartTemplate(item.name)); setError(''); setApplied('') }
    catch { setError('Could not delete chart template.') }
  }
  const overwrite = templates?.some(t => t.name.toLowerCase() === name.trim().toLowerCase())
  return <section className="grid min-w-0 gap-2">
    <h3 className="font-semibold">Chart templates</h3>
    <p className="text-ui-meta text-muted">Replace the active chart’s timeframe, indicators, appearance and styles for new drawings. Timezone applies to all charts.</p>
    <p className="text-ui-meta text-muted">Save the selected or topmost style per tool. No drawing text or anchors are copied.</p>
    <form className="flex gap-2" onSubmit={event => { event.preventDefault(); save() }}>
      <input className={field + ' flex-1'} aria-label="Chart template name" placeholder="Template name" maxLength={64} value={name} onChange={event => setName(event.target.value)} />
      <button type="submit" className={button} disabled={!name.trim() || !templates}>{overwrite ? 'Replace' : 'Save template'}</button>
    </form>
    {!templates && <p role="alert">Could not read saved chart templates.</p>}
    {templates?.map(item => <div key={item.name} className="flex items-center gap-1 border-t border-line pt-1">
      <div className="min-w-0 flex-1"><div className="truncate" title={item.name}>{item.name}</div>
        <p className="text-ui-meta text-muted">{item.timeframe} · {item.indicators.length} studies · {Object.keys(item.drawingStyles).length} styles</p></div>
      <button type="button" className={button} onClick={() => apply(item)}>Apply</button>
      <button type="button" className={icon} aria-label={uiText('Delete template') + ': ' + item.name} onClick={() => remove(item)}><Trash2 size={15} /></button>
    </div>)}
    {error ? <p role="alert">{uiText(error)}</p> : applied && <p role="status" className="text-ui-meta text-muted">Applied: {applied}</p>}
  </section>
}

interface ManagerProps { timeframe: Timeframe }
function ObjectManager({ timeframe }: ManagerProps) {
  useSyncExternalStore(subscribeDrawingObjects, drawingObjectsRevision)
  const selected = useReplaySelector(s => s.selectedDrawing?.id)
  const [ids, setIds] = useState(() => new Set(selected ? [selected] : []))
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(40)
  const drawings = replayEngine.drawingObjects()
  const selectedCount = drawings.filter(d => ids.has(d.id)).length
  const groups = [...new Set(drawings.map(d => objectOptions(d).objectGroup).filter((g): g is string => !!g))]
  const query = filter.trim().toLowerCase()
  const rows = drawings.map((drawing, i) => ({ drawing, layer: i + 1, options: objectOptions(drawing) })).reverse()
    .filter(({ drawing, options }) => !query || [drawing.type, options.objectName, options.objectGroup].some(v => v?.toLowerCase().includes(query)))
  const allChecked = rows.length > 0 && rows.every(({ drawing }) => ids.has(drawing.id))
  function update(id: string, patch: Parameters<typeof changeObject>[1]) {
    replayEngine.replaceDrawingObjects(drawings.map(d => d.id === id ? changeObject(d, patch) : d))
  }
  function toggle(id: string) {
    const next = new Set(ids)
    if (!next.delete(id)) next.add(id)
    setIds(next)
  }
  return <section className="min-w-0 text-ui-control">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Chart object manager <span className="pl-1 font-normal tabular-nums text-muted">{drawings.length}</span></h3>
      <input className={field + ' w-44'} type="search" aria-label="Filter drawings" placeholder="Tool, name or group" value={filter} onChange={event => setFilter(event.target.value)} />
    </div>
    {!drawings.length ? <p className="border-t border-line py-4 text-muted">No drawings on this chart. Add a drawing from the toolbar to manage it here.</p> : <>
      <div className="flex flex-wrap items-center gap-2 border-y border-line py-2">
        <label className="flex items-center gap-2"><input type="checkbox" checked={allChecked} disabled={!rows.length}
          onChange={() => setIds(new Set(allChecked ? [] : rows.map(row => row.drawing.id)))} />Select filtered</label>
        <select className={field + ' max-w-44'} aria-label="Select drawing group" value="" onChange={event => {
          setIds(new Set(drawings.filter(d => objectOptions(d).objectGroup === event.target.value).map(d => d.id)))
        }}><option disabled value="">Select group</option>{groups.map(g => <option key={g} value={g}>{g}</option>)}</select>
        <button type="button" className={button} disabled={!selectedCount} onClick={() => setIds(new Set())}>Clear selection</button>
      </div>
      <SelectionEditor drawings={drawings} ids={ids} selectedCount={selectedCount} timeframe={timeframe} />
      <p className="mt-2 text-ui-meta text-muted">Front to back · select a group to edit its members together</p>
      <div className="max-h-[40dvh] overflow-auto">
        {rows.slice(0, limit).map(({ drawing, layer, options }) => {
          const hidden = options.workbench?.objectHidden === true
          const name = options.objectName || uiText(drawing.type.replaceAll('-', ' '))
          return <div key={drawing.id} className="flex min-w-0 items-center gap-1 border-b border-line py-1 hover:bg-surface-2">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1">
              <input type="checkbox" checked={ids.has(drawing.id)} onChange={() => toggle(drawing.id)} />
              <span className="w-6 shrink-0 text-right font-mono text-ui-meta text-muted">{layer}</span>
              <span className="min-w-0"><span className="block truncate" title={name}>{name}</span>
                <span className="block truncate text-ui-meta text-muted">{options.objectGroup || 'Ungrouped'} · {uiText(visibilityLabel(drawing))}{!visibleInFrame(drawing, timeframe) && ' · Off interval'}</span>
              </span>
            </label>
            <button type="button" className={icon} aria-label={uiText(hidden ? 'Show drawing' : 'Hide drawing') + ': ' + name}
              onClick={() => update(drawing.id, { workbench: { objectHidden: !hidden } })}>{hidden ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            <button type="button" className={icon} aria-label={uiText(options.locked ? 'Unlock drawing' : 'Lock drawing') + ': ' + name}
              onClick={() => update(drawing.id, { locked: !options.locked })}>{options.locked ? <Lock size={15} /> : <LockOpen size={15} />}</button>
          </div>
        })}
        {limit < rows.length && <button type="button" className={button + ' my-2 w-full'} onClick={() => setLimit(limit + 40)}>Show more drawings</button>}
        {!rows.length && <p className="py-3 text-muted">No matching drawings</p>}
      </div>
    </>}
  </section>
}

interface SelectionProps extends ManagerProps {
  drawings: SerializedDrawing[]
  ids: ReadonlySet<string>
  selectedCount: number
}

function SelectionEditor({ timeframe, drawings, ids, selectedCount }: SelectionProps) {
  const [group, setGroup] = useState('')
  const [frame, setFrame] = useState<string>(timeframe)
  const parsed = normalizeTimeframe(frame)
  function bulk(change: Parameters<typeof changeObject>[1]) {
    replayEngine.replaceDrawingObjects(drawings.map(d => ids.has(d.id) ? changeObject(d, change) : d))
  }
  return <fieldset disabled={!selectedCount} className="grid min-w-0 gap-2 border-b border-line py-3">
    <legend className="sr-only">Edit selected drawings</legend>
    <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1 tabular-nums text-muted">{selectedCount} selected</span>
      <button className={button} type="button" onClick={() => bulk({ workbench: { objectHidden: false } })}>Show</button>
      <button className={button} type="button" onClick={() => bulk({ workbench: { objectHidden: true } })}>Hide</button>
      <button className={button} type="button" onClick={() => replayEngine.replaceDrawingObjects(moveLayers(drawings, ids, true))}>Bring to front</button>
      <button className={button} type="button" onClick={() => replayEngine.replaceDrawingObjects(moveLayers(drawings, ids, false))}>Send to back</button>
    </div>
    <div className="flex flex-wrap gap-1.5">
      <input className={field + ' w-28 flex-auto'} placeholder="Group or object name" aria-label="Drawing group name" maxLength={48} value={group} onChange={event => setGroup(event.target.value)} />
      <button type="button" className={button} disabled={!group.trim()} onClick={() => bulk({ objectGroup: group.trim() })}>Group</button>
      <button type="button" className={button} onClick={() => bulk({ objectGroup: undefined })}>Ungroup</button>
      <button type="button" className={button} disabled={selectedCount !== 1 || !group.trim()} onClick={() => bulk({ objectName: group.trim() })}>Rename</button>
    </div>
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted">Visible on</span>
      <input aria-label="Drawing timeframe" className={field + ' w-16'} value={frame} maxLength={6} onChange={event => setFrame(event.target.value)} />
      <button className={button} type="button" disabled={!parsed} onClick={() => parsed && bulk({ workbench: { visibility: timeframeVisibility(parsed) } })}>Only this interval</button>
      <button className={button} type="button" onClick={() => bulk({ workbench: { visibility: timeframeVisibility('all') } })}>All intervals</button>
    </div>
  </fieldset>
}

export function ObjectTools() {
  const active = useReplaySelector(s => ({ timeframe: s.timeframe, symbol: s.activeSymbol?.symbol ?? s.symbol?.symbol,
    viewId: s.activeViewId, session: s.sessionId, hidden: s.drawingsHidden, locked: s.drawingsLocked }))
  return <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
    <div className="min-w-0">
      <p className="mb-1 text-ui-meta text-muted">{active.symbol} · {active.timeframe}</p>
      {active.hidden && <p role="status">All drawings are hidden on the toolbar.</p>}
      {active.locked && <p role="status">All drawings are locked on the toolbar.</p>}
      <ObjectManager key={[active.session, active.viewId, active.symbol, active.timeframe].join(':')} timeframe={active.timeframe} />
    </div>
    <div className="grid min-w-0 gap-4 divide-y divide-line text-ui-control [&>*:not(:last-child)]:pb-4">
      <ChartTemplates />
      <MagnetControls />
      <ChartSyncControls />
    </div>
  </div>
}
