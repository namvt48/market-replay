import { useState, type ReactNode } from 'react'
import { amount, fixed, grouped, histogram, ink, sign, type Series } from './dashboard-math'
import type { Geometry } from './DashboardTimeline'
import { axisLabel } from './dashboard-link'
import type { Plot } from './dashboard-layout'

interface Props extends Geometry { series: Series[]; id: Plot }
interface FrameProps extends Geometry {
  children: ReactNode; details: string[]; caption: string; label: string
  inspect?: { count: number; describe: (index: number) => string; marker: (index: number) => ReactNode }
}

function Frame({ width, height, children, details, caption, label, inspect }: FrameProps) {
  const [index, setIndex] = useState(0)
  const count = inspect?.count ?? details.length
  if (!count) return <p className="db-empty">{caption}</p>
  const selected = Math.min(count - 1, index)
  const detail = inspect ? inspect.describe(selected) : details[selected]
  return <>
    <svg width={width} height={height} role="img" aria-label={label}
      onPointerMove={e => {
        const pos = e.target instanceof Element ? e.target.closest('[data-index]')?.getAttribute('data-index') : null
        if (pos) setIndex(Number(pos))
      }}>{children}{inspect?.marker(selected)}</svg>
    <div className="db-caption"><small>{caption}</small>
      <label className="db-readout"><input type="range" aria-label={'Inspect ' + label} min="0" max={count - 1}
        value={selected} aria-valuetext={detail} onChange={e => setIndex(Number(e.target.value))} />
        {detail}</label>
    </div>
  </>
}

const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
function Heatmap(props: Props) {
  const { width, height, unit, series: [s], id } = props
  const calendar = id === 'calendar'
  const months = [...new Set([...s.days.keys()].map(k => k.slice(0, 7)))]
  const [chosen, setChosen] = useState('')
  const month = months.includes(chosen) ? chosen : months.at(-1)
  const { groups, included } = grouped(s.observations, t => calendar ? (t.date.startsWith(month ?? '') ? t.date : undefined)
    : t.entryDay == null ? undefined : ((t.entryDay + 6) % 7) + ':' + t.entryHour)
  if (!included) return <p className="db-empty">{calendar ? 'No eligible closes.' : 'No verified entry times for these closes.'}</p>
  const cols = calendar ? 7 : 24, rows = calendar ? 6 : 7
  const start = calendar ? (new Date(month + '-01').getUTCDay() + 6) % 7 : 0
  const count = calendar ? new Date(Date.UTC(Number(month?.slice(0, 4)), Number(month?.slice(-2)), 0)).getUTCDate() : 168
  let peak = 0
  for (const g of groups.values()) peak = Math.max(peak, Math.abs(g.value))
  const offset = calendar ? 0 : 36, w = (width - offset) / cols, h = (height - 24) / rows
  const details: string[] = []
  const cells = Array.from({ length: count }, (_, i) => {
    const c = (start + i) % cols, r = Math.floor((start + i) / cols)
    const key = calendar ? month + '-' + String(i + 1).padStart(2, '0') : r + ':' + c
    const g = groups.get(key), label = calendar ? key : week[r] + ' ' + String(c).padStart(2, '0') + ':00'
    const info = g ? label + ' · ' + amount(g.value, unit) + ' · ' + g.count + ' closes' : label + ' · no closes'
    return <g key={i} transform={'translate(' + (offset + c * w) + ', ' + (24 + r * h) + ')'} data-index={g ? details.push(info) - 1 : undefined}>
      <title>{info}</title>
      <rect width={w - 2} height={h - 2} rx="2" fill={g ? sign(g.value) : ink('surface-2')} opacity={g ? .18 + .32 * Math.abs(g.value) / (peak || 1) : 1} />
      <text x={w / 2 - 1} y={h / 2 + 3} textAnchor="middle" fill={ink(g ? 'ink' : 'dim')}>
        {calendar && i + 1}{g && (g.value > 0 ? '+' : g.value < 0 ? '−' : '=')}</text>
    </g>
  })
  return <>
    {calendar && <select className="db-month" aria-label="Heatmap month" value={month} onChange={e => setChosen(e.target.value)}>
      {months.map(m => <option key={m}>{m}</option>)}</select>}
    <Frame {...props} details={details} label={calendar ? 'close dates' : 'entry hours'}
      caption={calendar ? month + ' · ' + included + ' closes' : 'Entry time · ' + included + ' of ' + s.observations.length}>
      {Array.from({ length: cols }, (_, c) => <text key={c} x={offset + w * (c + .5)} y={16} textAnchor="middle">
        {calendar ? week[c] : w < 20 && c % 3 ? '' : c}</text>)}
      {!calendar && week.map((name, i) => <text key={name} x={0} y={28 + (i + .5) * h}>{name}</text>)}
      {cells}
    </Frame>
  </>
}

function Histogram(props: Props) {
  const { series: [s], width, height } = props
  const { bins, step, count } = histogram(s.rows)
  if (!count) return <p className="db-empty">No closes with recorded R.</p>
  const max = Math.max(...bins.map(b => b.count)), w = (width - 12) / bins.length, baseline = height - 26
  const details = bins.map(b => '[' + fixed(b.lo) + ', ' + fixed(b.lo + step) + ') R · ' + b.count + ' closes')
  return <Frame {...props} details={details} caption={count + ' of ' + s.rows.length + ' closes · ' + fixed(step) + 'R bins'} label="R bins">
    {bins.map(({ lo, count: n }, i) => {
      const h = n * (baseline - 24) / max
      return <g key={i} data-index={i} transform={'translate(' + (6 + i * w) + ',0)'}>
        <title>{details[i]}</title><rect width={w - 2} height={h} y={baseline - h} fill={sign(lo + step / 2)} opacity=".8" />
        {n > 0 && <text x={w / 2} y={baseline - h - 6} textAnchor="middle">{n}</text>}
        {i % Math.ceil(48 / w) === 0 && <text y={baseline + 18} x={w / 2} textAnchor="middle">{fixed(lo)}R</text>}
      </g>
    })}
  </Frame>
}

function Setups(props: Props) {
  const { series: [s], unit, width } = props
  const { groups, included } = grouped(s.observations, t => t.setup)
  if (!included) return <p className="db-empty">No planned setup matched before entry.</p>
  const sorted = [...groups].sort((a, b) => Math.abs(b[1].value) - Math.abs(a[1].value))
  const max = Math.abs(sorted[0][1].value) || 1
  const details = sorted.map(([name, g]) => name + ' · ' + amount(g.value, unit) + ' · ' + g.count + ' closes')
  const zero = .53 * width, span = .2 * width
  const height = Math.max(props.height, sorted.length * 32)
  return <Frame {...props} height={height} details={details} caption={included + ' of ' + s.observations.length + ' · planned before entry'} label="setup contributions">
    <line x1={zero} x2={zero} y1={0} y2={height} stroke={ink('line-strong')} />
    {sorted.map(([name, g], i) => {
      const length = Math.abs(g.value) * span / max
      const limit = Math.floor(width * .03)
      return <g key={name} data-index={i} transform={'translate(0,' + (i + .5) * height / sorted.length + ')'}>
        <title>{details[i]}</title>
        <text y={4}>{name.length > limit ? name.slice(0, limit - 1) + '…' : name}</text>
        <rect x={zero - (g.value < 0 ? length : 0)} y={-8} width={length} height={16} rx={2} fill={sign(g.value)} />
        <text x={width - 4} textAnchor="end" y={4} fill={sign(g.value)}>{amount(g.value, unit)}</text>
      </g>
    })}
  </Frame>
}

interface Dot { x: number; y: number; name: string; color: string }
function scatterData(series: Series[], excursion: boolean) {
  if (excursion) return series[0].rows.flatMap(t => t.mae != null && t.mfe != null && t.mae >= 0 && t.mfe >= 0
    ? [{ x: t.mae, y: t.mfe, name: t.date + ' · ' + t.symbol + ' · ' + t.id, color: ink('active-bright') }] : [])
  if (series.length > 1) return series.flatMap(s => s.stats.dd === null || s.stats.net === null ? []
    : [{ x: -s.stats.dd, y: s.stats.net, name: s.name, color: ink(s.color) }])
  const dots: Dot[] = []
  let date = '', high = 0
  for (const { trade, value } of series[0].observations) {
    if (trade.date !== date) {
      date = trade.date
      high = 0
      dots.push({ x: 0, y: 0, name: date, color: ink('active-bright') })
    }
    const dot = dots[dots.length - 1]
    dot.y += value
    high = Math.max(high, dot.y)
    dot.x = Math.max(dot.x, high - dot.y)
  }
  return dots
}

function Scatter(props: Props) {
  const { id, width, height, series } = props
  const excursion = id === 'excursion', unit = excursion ? 'ticks' : props.unit
  const points = scatterData(series, excursion)
  if (!points.length) return <p className="db-empty">{excursion ? 'No recorded excursion pairs.' : 'No eligible returns.'}</p>
  let maxX = 0, maxY = 0, minY = 0
  for (const p of points) { maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); minY = Math.min(minY, p.y) }
  const x = (v: number) => 66 + (width - 104) * v / (maxX || 1)
  const y = (v: number) => 12 + (height - 48) * (maxY - v) / (maxY - minY || 1)
  const label = excursion ? 'MAE × MFE' : 'Max drawdown magnitude × net P&L'
  const describe = (i: number) => points[i].name + ' · ' + amount(points[i].x, unit) + ' × ' + amount(points[i].y, unit)
  const marker = (i: number) => <circle cx={x(points[i].x)} cy={y(points[i].y)} r={6} stroke={ink('ink')} fill="none" pointerEvents="none" />
  // The readout still traverses all trades. Avoid thousands of coincident SVG
  // circles by retaining one pointer target per small screen cell.
  const dense = points.length > 2500
  const cell = Math.max(5, Math.ceil(Math.sqrt(width * height / 2500)))
  const columns = Math.ceil(width / cell) + 1
  const seen = new Set<number>()
  const visible: number[] = []
  for (let i = 0; i < points.length; i++) {
    if (dense) {
      const key = Math.floor(x(points[i].x) / cell) + columns * Math.floor(y(points[i].y) / cell)
      if (seen.has(key)) continue
      seen.add(key)
    }
    visible.push(i)
  }
  const caption = excursion ? points.length + ' of ' + series[0].rows.length + ' · ticks' : series.length === 1 ? 'By active day' : 'By source'
  return <Frame {...props} details={[]} inspect={{ count: points.length, describe, marker }}
    caption={label + ' · ' + caption + (visible.length < points.length ? ' · Overlapping points grouped; slider shows all.' : '')} label={label}>
    {[...new Set([minY, maxY, 0])].map(v => <g key={v}>
      <line x1={66} x2={width - 36} y1={y(v)} y2={y(v)} stroke={ink(v ? 'line' : 'line-strong')} />
      <text x={58} y={y(v) + 4} textAnchor="end">{axisLabel(v, unit)}</text></g>)}
    {[...new Set([0, maxX / 2, maxX])].map(v => <text key={v} y={height - 8} x={x(v)} textAnchor="middle">{axisLabel(v, unit)}</text>)}
    {visible.map(i => <circle key={i} cx={x(points[i].x)} cy={y(points[i].y)} r={5} opacity=".78" fill={points[i].color} data-index={i}><title>{describe(i)}</title></circle>)}
  </Frame>
}

export function DashboardDistributions(props: Props) {
  switch (props.id) {
    case 'setup': return <Setups {...props} />
    case 'hours': case 'calendar': return <Heatmap {...props} />
    case 'histogram': return <Histogram {...props} />
    default: return <Scatter {...props} />
  }
}
