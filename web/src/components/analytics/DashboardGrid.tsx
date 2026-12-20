import { GripVertical, Maximize2, MoveDiagonal2 } from 'lucide-react'
import { memo, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { ChartTimezone } from '../../replay/chart-timezone'
import { timezoneLabel } from '../../replay/chart-timezone'
import { DetailDialog } from '../ui/DetailDialog'
import { plots, type Layout, type Plot, type Tile } from './dashboard-layout'
import { exportChart } from './dashboard-export'
import type { Range, Series } from './dashboard-math'
import { DashboardTimeline } from './DashboardTimeline'
import { TimeLink } from './dashboard-link'
import { DashboardDistributions } from './DashboardDistributions'
import { useElementWidth } from './use-element-width'

interface GridProps {
  simulation: import('./report-jobs').Output<'dashboard'>['simulation']
  layout: Layout
  series: Series[]
  zone: ChartTimezone
  change: (tiles: Tile[]) => void
  select: (range: Range | null) => void
  range: Range | null
}
interface ChartProps extends Omit<GridProps, 'change'> {
  tile: Tile
  domain: Range
  fullscreen?: boolean
  open?: (button: HTMLButtonElement) => void
}
function PlotBody({ tile, series, simulation, zone, domain, layout, fullscreen, open, range, select }: ChartProps) {
  const [ref, measured] = useElementWidth<HTMLDivElement>(540)
  const [error, setError] = useState(false)
  const { id } = tile
  const unit = id === 'histogram' ? 'R' : id === 'excursion' ? 'ticks' : layout.unit
  const timeline = id === 'equity' || id === 'underwater' || id === 'rolling' || id === 'regime' || id === 'fan'
  const compares = id === 'equity' || id === 'underwater' || id === 'rolling' || id === 'risk'
  const props = { unit, series, width: Math.max(302, measured), height: fullscreen ? Math.max(300, window.innerHeight - 260) : tile.height }
  const title = plots[id] + ' · ' + unit + ' · ' + timezoneLabel(zone)
  async function download(format: 'png' | 'svg') {
    const svg = ref.current?.querySelector('svg')
    if (!svg) return
    const caption = Array.from(ref.current!.querySelectorAll('.db-caption span, .db-caption small'), n => n.textContent ?? '')
    const labels = (compares ? series : series.slice(0, 1)).map(s => s.name)
    try {
      setError(false)
      await exportChart(svg, id, title, [...labels, ...caption], format)
    } catch { setError(true) }
  }
  const available = id === 'histogram' ? series[0].rows.some(t => t.r !== null) : id === 'excursion' ? series[0].rows.some(t => t.mae != null && t.mfe != null)
    : id === 'setup' ? series[0].observations.some(t => t.trade.setup) : id === 'regime' ? series[0].observations.some(t => t.trade.regime)
      : id === 'hours' ? series[0].observations.some(t => t.trade.entryHour != null) : id === 'fan' ? series[0].days.size >= 5
        : (compares ? series : [series[0]]).some(s => s.observations.length >= (id === 'rolling' ? layout.window : 1))
  return <>
    <div className="db-chart-head">
      {!fullscreen && <h3>{plots[id]}</h3>}<span className="text-ui-meta text-muted">{unit}</span>
      {fullscreen && range && <button className="secondary-button" onClick={() => select(null)}>Clear range</button>}
      <div className="ml-auto flex items-center">
        {(['png','svg'] as const).map(format => <button key={format} className="db-export" disabled={!available} aria-label={'Export ' + plots[id] + ' as ' + format.toUpperCase()} onClick={() => void download(format)}>{format.toUpperCase()}</button>)}
        {open && <button className="tool-button" aria-label={'Fullscreen ' + plots[id]} onClick={e => open(e.currentTarget)}><Maximize2 size={16} /></button>}
      </div>
    </div>
    {error && <p className="text-loss-bright" role="alert">Download failed. Try another format.</p>}
    <div className="db-plot" ref={ref} style={{ '--plot-height': props.height + 'px' } as React.CSSProperties}>
      {timeline ? <DashboardTimeline {...props} id={id} zone={zone} domain={domain} window={layout.window} simulation={simulation} />
        : <DashboardDistributions {...props} id={id} />}
    </div>
  </>
}
const Chart = memo(PlotBody)
const bound = (h: number) => Math.min(600, Math.max(180, h))
interface HandleProps { tile: Tile; index: number; size: boolean; change: (tile: Tile, index: number) => void }
function Handle({ tile, index, size, change }: HandleProps) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const label = (size ? 'Resize ' : 'Move ') + plots[tile.id]
  const [hint, setHint] = useState('')
  function keys(e: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return
    e.preventDefault()
    const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown'
    if (!size) change(tile, index + (forward ? 1 : -1))
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') change({ ...tile, wide: forward }, index)
    else change({ ...tile, height: bound(tile.height + (forward ? 40 : -40)) }, index)
  }
  function target(e: PointerEvent<HTMLButtonElement>) {
    if (!start.current) return
    const dx = e.clientX - start.current.x, dy = e.clientY - start.current.y
    if (size) {
      const wide = Math.abs(dx) > 40 ? dx > 0 : tile.wide
      const height = bound(Math.round((tile.height + dy) / 4) * 4)
      return { tile: { ...tile, wide, height }, index, hint: (wide ? 'Full' : 'Half') + ' · ' + height + 'px' }
    }
    const drop = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.db-tile[data-position]')
    if (drop) return { tile, index: Number(drop.dataset.position), hint: 'Position ' + (Number(drop.dataset.position) + 1) }
  }
  return <button className={size ? 'tool-button db-size' : 'tool-button db-move'} title={label + ' · Drag or use arrow keys'} aria-label={label}
    onKeyDown={keys} onPointerDown={e => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      start.current = { x: e.clientX, y: e.clientY }
    }} onPointerMove={e => { if (start.current) setHint(target(e)?.hint ?? '') }}
    onPointerUp={e => {
      const result = target(e)
      start.current = null
      setHint('')
      if (result) change(result.tile, result.index)
    }} onPointerCancel={() => { start.current = null; setHint('') }}>
    {size ? <MoveDiagonal2 size={16} /> : <GripVertical size={18} />}
    {hint && <span>{hint}</span>}
  </button>
}

interface ShelfProps extends GridProps { domain: Range }
const Charts = memo(function Charts(props: ShelfProps) {
  const [full, setFull] = useState<Plot | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const tiles = props.layout.tiles, active = tiles.find(t => t.id === full)
  function change(tile: Tile, index: number) {
    if (index < 0 || index >= tiles.length) return
    const next = tiles.filter(t => t.id !== tile.id)
    next.splice(index, 0, tile)
    props.change(next)
    setAnnouncement(plots[tile.id] + ' · position ' + (index + 1) + (tile.wide ? ' · full width' : ' · half width') + ' · ' + tile.height + ' pixels')
  }
  return <div className="db-grid">
    <span className="sr-only" role="status">{announcement}</span>
    {tiles.map((tile, index) => <section key={tile.id} className="db-tile" data-plot={tile.id} data-wide={tile.wide} data-position={index}>
      <Handle tile={tile} index={index} size={false} change={change} />
      <Chart {...props} tile={tile} open={button => { trigger.current = button; setFull(tile.id) }} />
      <Handle tile={tile} index={index} size change={change} />
    </section>)}
    {active && <DetailDialog titleId="db-title" title={<h2 id="db-title" className="text-ui-section font-semibold">{plots[active.id]}</h2>}
      status={null} returnFocusRef={trigger} contentClassName="db-full" onClose={() => setFull(null)}>
      <Chart {...props} tile={active} fullscreen />
    </DetailDialog>}
  </div>
})

export function DashboardGrid(props: GridProps) {
  const [cursor, move] = useState<number | null>(null)
  const { series, range, select } = props
  const domain = useMemo<Range>(() => {
    if (range) return range
    const starts = series.flatMap(s => s.rows.length ? [s.rows[0].at] : [])
    const ends = series.flatMap(s => s.rows.length ? [s.rows[s.rows.length - 1].at] : [])
    return starts.length ? [Math.min(...starts), Math.max(...ends)] : [0, 0]
  }, [series, range])
  return <TimeLink.Provider value={{ cursor, move, select }}><Charts {...props} domain={domain} /></TimeLink.Provider>
}
