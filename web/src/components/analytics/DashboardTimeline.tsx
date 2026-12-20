import { useContext, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { axisLabel, TimeLink } from './dashboard-link'
import { envelope } from './plot-envelope'
import { formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { defaultSeed } from '../../research/risk-paths'
import { amount, ink, lines, regimeLines, type Curve, type Point, type Range, type Series } from './dashboard-math'
import type { Plot, Unit } from './dashboard-layout'

export interface Geometry { width: number; height: number; unit: Unit }
export interface TimelineProps extends Geometry {
  id: Extract<Plot, 'equity' | 'underwater' | 'rolling' | 'fan' | 'regime'>
  series: Series[]
  simulation: import('./report-jobs').Output<'dashboard'>['simulation']
  domain: Range
  zone: ChartTimezone
  window: number
}

function latest(points: Point[], at: number) {
  let lo = 0, hi = points.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (points[mid].x <= at) lo = mid + 1
    else hi = mid
  }
  return points[lo - 1]
}

function geometry(curves: Curve[], domain: Range, width: number, height: number) {
  const left = 72, right = width - 12, top = 12, bottom = height - 32
  const [start, end] = domain
  let low = 0, high = 0
  const ticks = new Set<number>()
  for (const c of curves) for (const p of c.points) {
    low = Math.min(low, p.y)
    high = Math.max(high, p.y)
    ticks.add(p.x)
  }
  if (low === high) { low--; high++ }
  const x = (at: number) => start === end ? (left + right) / 2 : left + (at - start) * (right - left) / (end - start)
  const y = (value: number) => top + (high - value) * (bottom - top) / (high - low)
  const path = (points: Point[]) => envelope(points.length, width, i => x(points[i].x), i => points[i].y)
    .map(i => (i ? 'H' : 'M') + x(points[i].x).toFixed(2) + (i ? 'V' : ',') + y(points[i].y).toFixed(2)).join('')
  const reverse = (points: Point[]) => points.toReversed().map(p => 'V' + y(p.y).toFixed(2) + 'H' + x(p.x).toFixed(2)).join('')
  const snap = (pixel: number) => {
    const raw = start + Math.min(1, Math.max(0, (pixel - left) / (right - left))) * (end - start)
    let lo = 0, hi = times.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (times[mid] < raw) lo = mid + 1
      else hi = mid
    }
    return lo && raw - times[lo - 1] < times[lo] - raw ? times[lo - 1] : times[lo]
  }
  const times = [...ticks].sort((a, b) => a - b)
  return { left, right, top, bottom, start, end, low, high, x, y, path, reverse, times, snap }
}
type Coordinates = ReturnType<typeof geometry>
interface ProbeProps extends Geometry { curves: Curve[]; geo: Coordinates; zone: ChartTimezone; simulated: boolean }

function Probe({ geo, unit, curves, zone, simulated, width }: ProbeProps) {
  const link = useContext(TimeLink)!
  const [local, setLocal] = useState<number | null>(null)
  const [anchor, setAnchor] = useState<number | null>(null)
  const cursor = simulated ? local : link.cursor, move = simulated ? setLocal : link.move
  const { x, y, times, left, right, top, bottom } = geo
  const at = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return geo.snap(left + (event.clientX - box.left) * (right - left) / box.width)
  }
  function finish(time: number) {
    if (anchor !== null && time !== anchor) {
      link.select([Math.min(anchor, time), Math.max(anchor, time)])
      move(null)
    }
    setAnchor(null)
  }
  function navigate(e: KeyboardEvent<SVGRectElement>) {
    const index = cursor === null ? -1 : times.indexOf(cursor)
    if (e.key === 'ArrowLeft') move(times[Math.max(0, index - 1)])
    else if (e.key === 'ArrowRight') move(times[Math.min(times.length - 1, index + 1)])
    else if (e.key === 'Home') move(times[0])
    else if (e.key === 'End') move(times[times.length - 1])
    else if (e.key === 'Escape') { setAnchor(null); move(null) }
    else if (e.key === 'Enter' && !simulated && cursor !== null) {
      if (anchor === null) setAnchor(cursor)
      else finish(cursor)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  const heading = cursor === null ? '' : simulated ? 'Day ' + cursor : formatChartTime(cursor, zone, true, true)
  const info = cursor === null ? [] : curves.map(c => ({ ...c, point: latest(c.points, cursor) }))
  const label = (item: typeof info[number]) => item.point ? amount(item.point.y, unit) : '—'
  const w = Math.min(264, width - 12)
  const offset = cursor !== null && x(cursor) > width / 2 ? 6 : width - w - 6
  return <>
    {cursor !== null && <g data-probe="" pointerEvents="none">
      {anchor !== null && <rect x={x(Math.min(anchor, cursor))} y={top} width={Math.abs(x(cursor) - x(anchor))} height={bottom - top} fill={ink('active')} opacity=".28" />}
      <path d={'M' + x(cursor) + ',' + top + 'V' + bottom} stroke={ink('muted')} strokeDasharray="4 4" />
      {info.map((item, i) => item.point && <circle key={i} cx={x(cursor)} cy={y(item.point.y)} r={4} fill={ink(item.color)} />)}
      <g transform={'translate(' + offset + ',6)'}>
        <rect width={w} height={32 + info.length * 22} rx="5" fill={ink('surface-2')} stroke={ink('line-strong')} />
        <text x="8" y="20" fill={ink('ink')}>{heading}</text>
        {info.map((item, i) => <g key={i} fill={ink(item.color)}>
          <text x="8" y={42 + i * 22}>{item.name.length > 16 ? item.name.slice(0, 15) + '…' : item.name}</text>
          <text x={w - 8} y={42 + i * 22} textAnchor="end">{label(item)}</text>
        </g>)}
      </g>
    </g>}
    <rect x={left} y={top} width={right - left} height={bottom - top} fill="transparent" className="db-probe"
      role="slider" tabIndex={0} aria-label={simulated ? 'Inspect simulated days' : 'Inspect closes. Enter starts or ends a time selection.'}
      aria-valuemin={geo.start} aria-valuemax={geo.end} aria-valuenow={cursor ?? times[0]}
      aria-valuetext={[heading, ...info.map(item => item.name + ' ' + label(item))].join(' ')}
      onFocus={() => move(times[0])} onBlur={() => { move(null); setAnchor(null) }} onKeyDown={navigate}
      onPointerDown={e => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const time = at(e)
        move(time)
        if (!simulated) setAnchor(time)
      }} onPointerMove={e => move(at(e))} onPointerUp={e => finish(at(e))}
      onPointerCancel={() => { setAnchor(null); move(null) }} onPointerLeave={() => { if (anchor === null) move(null) }} />
  </>
}

function makeCurves({ id, series, window }: TimelineProps) {
  const primary = series[0]
  if (id === 'fan') return []
  if (id === 'regime') return regimeLines(primary)
  return lines(series, id, window)
}

export function DashboardTimeline(props: TimelineProps) {
  const { id, width, height, zone, unit, series } = props
  const simulated = id === 'fan'
  const simulation = simulated ? props.simulation : null
  const curves = simulation?.curves ?? makeCurves(props)
  if (!curves.length) return <p className="db-empty">{simulated ? 'Requires 5 active close dates with eligible trades.'
    : id === 'regime' ? 'No pre-entry volatility labels available.' : id === 'rolling' ? 'Needs ' + props.window + ' eligible closes.' : 'No eligible dated closes.'}</p>
  const domain: Range = simulated ? [0, curves[0].points.length - 1] : props.domain
  const geo = geometry(curves, domain, width, height)
  const { x, y, low, high, start, end, left, right, bottom } = geo
  const axis = (at: number) => simulated ? 'Day ' + at : formatChartTime(at, zone, end - start >= 86400 || width >= 460, end - start < 60)
  return <>
    <svg width={width} height={height} role="group" aria-label={id + ' · ' + unit}>
      {[high, (high + low) / 2, low].map(v => <g key={v}>
        <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={ink('line')} />
        <text x={left - 8} y={y(v) + 4} textAnchor="end">{axisLabel(v, unit)}</text></g>)}
      <line x1={left} x2={right} y1={y(0)} y2={y(0)} stroke={ink('line-strong')} />
      {simulation && <path fill={ink('active-bright')} opacity=".12" d={geo.path(curves[0].points) + geo.reverse(curves[2].points) + 'Z'} />}
      {curves.map(({ name, color, points }, i) => {
        const last = points[points.length - 1]
        return <g key={i}><title>{name} · {amount(last.y, unit)}</title>
          <path fill="none" stroke={ink(color)} strokeWidth="2" d={geo.path(points) + (id === 'regime' ? 'H' + right : '')} />
          <circle cx={x(last.x)} cy={y(last.y)} r="3" fill={ink(color)} /></g>
      })}
      <text x={left} y={bottom + 22}>{axis(start)}</text>
      {end !== start && <text x={right} textAnchor="end" y={bottom + 22}>{axis(end)}</text>}
      <Probe {...props} curves={curves} geo={geo} simulated={simulated} />
    </svg>
    <div className="db-caption">{curves.map((c, i) => <span key={i} style={{ color: ink(c.color) }} title={c.name}>{c.name} {amount(c.points[c.points.length - 1].y, unit)}</span>)}
      {simulation && <small>1,000 paths · {simulation.block}-day circular blocks · seed {defaultSeed} · not a forecast</small>}
      {id === 'regime' && <small>Pre-entry volatility · {curves.reduce((n, c) => n + c.points.length, 0)} of {series[0].observations.length} closes</small>}
      {id === 'rolling' && <small>Trailing {props.window} eligible closes</small>}
    </div>
  </>
}
