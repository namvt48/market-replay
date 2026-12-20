import { useState, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { formatFullTime, indexAtOrBefore, normalizeTimes, tickCountForWidth, timeTicks } from './time-axis'
import { useElementWidth } from './use-element-width'
import { envelope } from './plot-envelope'

export interface DrawdownPoint {
  date: string
  time?: number | null
  equity: number
  peak: number
  dollars: number
  percent: number
}

export interface SimulationSeries {
  id: string
  label: string
  color: string
  values: number[]
}

interface TooltipRow {
  label: string
  value: string
  tone?: 'profit' | 'loss' | 'blue'
}

interface TooltipData {
  title: string
  rows: TooltipRow[]
}

/** Plot rectangle as fractions (0-1) of the container; the pointer only inspects inside it. */
export interface PlotFractions { left: number; right: number; top: number; bottom: number }

interface InspectorProps {
  count?: number
  children: ReactNode
  className: string
  plot?: PlotFractions
  inspect: (xRatio: number, yRatio: number) => TooltipData
  onLeave?: () => void
  measureRef?: Ref<HTMLDivElement>
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const compactMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })

function niceStep(maximum: number, targetTicks = 4): number {
  const rough = Math.max(Number.EPSILON, maximum / targetTicks)
  if (maximum <= 4) return Math.max(0.25, Math.ceil(rough * 4) / 4)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const normalized = rough / magnitude
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10
  return factor * magnitude
}

function nextNiceStep(step: number): number {
  if (step < 0.25) return 0.25
  if (step < 0.5) return 0.5
  if (step < 1) return 1
  const magnitude = 10 ** Math.floor(Math.log10(step))
  const normalized = step / magnitude
  if (normalized < 2) return 2 * magnitude
  if (normalized < 2.5) return 2.5 * magnitude
  if (normalized < 5) return 5 * magnitude
  return 10 * magnitude
}

function domainTicks(minimum: number, maximum: number, maxLines = 5): { minimum: number; maximum: number; values: number[] } {
  let low = Math.min(minimum, maximum)
  let high = Math.max(minimum, maximum)
  if (Math.abs(high - low) < Number.EPSILON) { low = Math.min(0, low); high = Math.max(1, high) }
  let step = niceStep(high - low, maxLines - 1)
  let axisMinimum = Math.floor(low / step) * step
  let axisMaximum = Math.ceil(high / step) * step
  let count = Math.round((axisMaximum - axisMinimum) / step) + 1
  while (count > maxLines) {
    step = nextNiceStep(step)
    axisMinimum = Math.floor(low / step) * step
    axisMaximum = Math.ceil(high / step) * step
    count = Math.round((axisMaximum - axisMinimum) / step) + 1
  }
  return { minimum: axisMinimum, maximum: axisMaximum, values: Array.from({ length: count }, (_, index) => axisMinimum + index * step) }
}

function Inspector({ children, className, inspect, plot, onLeave, measureRef, count }: InspectorProps) {
  const [tooltip, setTooltip] = useState<(TooltipData & { x: number; y: number; placement: 'above' | 'below' }) | null>(null)
  const [crosshairX, setCrosshairX] = useState<number | null>(null)

  const showAt = (element: HTMLDivElement, clientX: number, clientY: number): void => {
    const bounds = element.getBoundingClientRect()
    const fx = (clientX - bounds.left) / Math.max(1, bounds.width)
    const fy = (clientY - bounds.top) / Math.max(1, bounds.height)
    const area = plot ?? { left: 0, right: 0, top: 0, bottom: 0 }
    const inside = fx >= area.left && fx <= 1 - area.right && fy >= area.top && fy <= 1 - area.bottom
    if (!inside) { setTooltip(null); setCrosshairX(null); return }
    const xRatio = (fx - area.left) / Math.max(1e-6, 1 - area.left - area.right)
    const yRatio = (fy - area.top) / Math.max(1e-6, 1 - area.top - area.bottom)
    setCrosshairX(fx * 100)
    setTooltip({
      ...inspect(xRatio, yRatio),
      x: Math.min(window.innerWidth - 120, Math.max(120, clientX)),
      y: clientY,
      placement: clientY < window.innerHeight / 2 ? 'below' : 'above',
    })
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    showAt(event.currentTarget, event.clientX, event.clientY)
  }

  const toneClass = (tone: TooltipRow['tone']): string => {
    if (tone === 'profit') return 'text-profit-bright'
    if (tone === 'loss') return 'text-loss-bright'
    if (tone === 'blue') return 'text-active-bright'
    return 'text-ink'
  }

  return (
    <div
      ref={measureRef}
      className={`relative ${className}`}
      tabIndex={count ? 0 : undefined}
      onKeyDown={event => {
        if (!count || !['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return
        event.preventDefault()
        if (event.key === 'Escape') { setTooltip(null); setCrosshairX(null); return }
        const bounds = event.currentTarget.getBoundingClientRect()
        const left = plot?.left ?? 0
        const range = 1 - left - (plot?.right ?? 0)
        const index = Math.round(((crosshairX ?? -100) / 100 - left) * (count - 1) / range)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : Math.max(0, Math.min(count - 1, index + (event.key === 'ArrowRight' ? 1 : -1)))
        showAt(event.currentTarget, bounds.left + bounds.width * (left + range * (next + 0.5) / count), bounds.top + bounds.height * 0.5)
      }}
      onBlur={() => { setTooltip(null); setCrosshairX(null); onLeave?.() }}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => { setTooltip(null); setCrosshairX(null); onLeave?.() }}
    >
      {children}
      {crosshairX !== null ? <span aria-hidden="true" className="pointer-events-none absolute z-10 border-l border-dashed border-muted/45" style={{ left: `${crosshairX}%`, top: `${(plot?.top ?? 0) * 100}%`, bottom: `${(plot?.bottom ?? 0) * 100}%` }} /> : null}
      {tooltip && typeof document !== 'undefined' ? createPortal(
        <div
          role="tooltip" aria-live="polite"
          style={{ left: tooltip.x, top: tooltip.y }}
          className={`pointer-events-none fixed z-[140] min-w-56 -translate-x-1/2 rounded-control border border-line-strong bg-surface-0 px-3 py-2.5 shadow-overlay ${tooltip.placement === 'above' ? '-translate-y-[calc(100%+12px)]' : 'translate-y-3'}`}
        >
          <p className="whitespace-nowrap text-ui-meta font-semibold text-ink">{tooltip.title}</p>
          <dl className="mt-2 space-y-1.5">
            {tooltip.rows.map((row) => (
              <div key={`${row.label}-${row.value}`} className="flex items-center justify-between gap-6 text-ui-meta">
                <dt className="whitespace-nowrap text-muted">{row.label}</dt>
                <dd className={`whitespace-nowrap font-mono font-semibold tabular-nums ${toneClass(row.tone)}`}>{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>, document.body
      ) : null}
    </div>
  )
}

interface DrawdownChartProps {
  points: DrawdownPoint[]
  mode: 'dollar' | 'percent'
}

export function DrawdownChart({ points, mode }: DrawdownChartProps) {
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const width = Math.max(480, measuredWidth)
  const height = 320
  const plot = { left: 84, right: 16, top: 14, bottom: 36 }
  const plotWidth = width - plot.left - plot.right
  const times = normalizeTimes(points.map((point) => point.time ?? null))
  const startTime = times[0] ?? 0
  const endTime = times.at(-1) ?? startTime
  const values = points.map((point) => mode === 'dollar' ? point.dollars : point.percent)
  const axis = domainTicks(values.reduce((low, v) => Math.min(low, v), -1), 0)
  const y = (value: number): number => plot.top + (axis.maximum - value) / Math.max(1e-9, axis.maximum - axis.minimum) * (height - plot.top - plot.bottom)
  const x = (time: number): number => plot.left + (endTime > startTime ? (time - startTime) / (endTime - startTime) : 0.5) * plotWidth
  const ticks = timeTicks(startTime, endTime, tickCountForWidth(plotWidth))
  // Step-after: drawdown holds its value until the next closed trade.
  const zeroY = y(0)
  const indexes = envelope(values.length, width, i => x(times[i]), i => values[i])
  const stepPoints = indexes.flatMap((index, position) => {
    const value = values[index] ?? 0
    const px = x(times[index] ?? startTime)
    const nextX = position < indexes.length - 1 ? x(times[indexes[position + 1]]) : px
    return [`${px.toFixed(1)},${y(value).toFixed(1)}`, `${nextX.toFixed(1)},${y(value).toFixed(1)}`]
  })
  const firstX = x(startTime)
  const lastX = x(endTime)
  const areaPath = points.length > 0 ? `${firstX.toFixed(1)},${zeroY.toFixed(1)} ${stepPoints.join(' ')} ${lastX.toFixed(1)},${zeroY.toFixed(1)}` : ''
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [keyboardIndex, setKeyboardIndex] = useState<number>(0)
  const inspect = (ratio: number): TooltipData => {
    const index = indexAtOrBefore(times, startTime + ratio * (endTime - startTime))
    setHoverIndex(index)
    const point = points[index] ?? points[0]
    return {
      title: point.time === null ? 'Opening balance' : formatFullTime(times[index] ?? startTime),
      rows: [
        { label: 'Trade', value: `${index} of ${Math.max(0, points.length - 1)}` },
        { label: 'Equity', value: money.format(point?.equity ?? 0) },
        { label: 'Peak equity', value: money.format(point?.peak ?? 0) },
        { label: 'Drawdown', value: mode === 'dollar' ? money.format(point?.dollars ?? 0) : `${(point?.percent ?? 0).toFixed(2)}%`, tone: 'loss' },
      ],
    }
  }
  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    setKeyboardIndex((current) => Math.min(points.length - 1, Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1))))
  }
  const [focused, setFocused] = useState(false)
  if (!points.length) return <p className="p-4 text-ui-body text-muted">No drawdown observations.</p>
  const marker = hoverIndex ?? keyboardIndex
  const markerPoint = points[marker]
  return (
    <Inspector
      measureRef={measureRef}
      className="w-full"
      plot={{ left: plot.left / width, right: plot.right / width, top: plot.top / height, bottom: plot.bottom / height }}
      inspect={(ratio) => inspect(ratio)}
      onLeave={() => setHoverIndex(null)}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full outline-none focus-visible:ring-2 focus-visible:ring-active"
        role="img"
        aria-label={`Drawdown on equity in ${mode === 'dollar' ? 'dollars' : 'percent'} over time. Move the pointer or use arrow keys to inspect trades.`}
        tabIndex={0}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
      >
        {axis.values.map((value) => {
          const lineY = y(value)
          return <g key={value}><line x1={plot.left} x2={width - plot.right} y1={lineY} y2={lineY} stroke="var(--color-line-strong)" strokeDasharray="8 7" opacity="0.7" /><text x={plot.left - 10} y={lineY + 4} textAnchor="end" fill="var(--color-muted)" fontSize="12" fontFamily="var(--font-mono)">{mode === 'dollar' ? (value === 0 ? '$0' : compactMoney.format(-Math.abs(value))) : `${Number(value.toFixed(2))}%`}</text></g>
        })}
        {areaPath ? <polygon points={areaPath} fill="var(--color-loss)" fillOpacity="0.32" /> : null}
        {stepPoints.length > 0 ? <polyline points={stepPoints.join(' ')} fill="none" stroke="var(--color-loss-bright)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /> : null}
        <line x1={plot.left} x2={width - plot.right} y1={zeroY} y2={zeroY} stroke="var(--color-muted)" strokeWidth="1.2" />
        {ticks.map((tick, index) => <g key={tick.time}><line x1={x(tick.time)} x2={x(tick.time)} y1={height - plot.bottom} y2={height - plot.bottom + 5} stroke="var(--color-dim)" /><text x={x(tick.time)} y={height - plot.bottom + 22} textAnchor={index === 0 && ticks.length > 1 ? 'start' : index === ticks.length - 1 && ticks.length > 1 ? 'end' : 'middle'} fill="var(--color-muted)" fontSize="12" fontFamily="var(--font-mono)">{tick.label}</text></g>)}
        {markerPoint ? <circle cx={x(times[marker] ?? startTime)} cy={y(mode === 'dollar' ? markerPoint.dollars : markerPoint.percent)} r="5" fill="var(--color-surface-0)" stroke="var(--color-ink)" strokeWidth="2" /> : null}
        <text x="14" y={(height - plot.bottom + plot.top) / 2} transform={`rotate(-90 14 ${(height - plot.bottom + plot.top) / 2})`} textAnchor="middle" fill="var(--color-ink)" fontSize="12" fontWeight="600">{mode === 'dollar' ? 'Drawdown ($)' : 'Drawdown (% of peak)'}</text>
      </svg>
      {focused && markerPoint && <span role="status" className="absolute right-2 top-1 rounded-control bg-desk px-2 py-1 text-ui-table text-ink">
        {markerPoint.time === null ? 'Opening balance' : formatFullTime(times[marker])} · Equity {money.format(markerPoint.equity)} · Drawdown {mode === 'dollar' ? money.format(markerPoint.dollars) : markerPoint.percent.toFixed(2) + '%'}
      </span>}
    </Inspector>
  )
}

interface HistogramChartProps {
  bins: Array<{ label: string; value: number }>
}

export function HistogramChart({ bins }: HistogramChartProps) {
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const width = Math.max(480, measuredWidth)
  const height = 280
  const inset = { left: 48, right: 12, top: 14, bottom: 52 }
  const maximum = Math.max(1, ...bins.map((bin) => bin.value))
  const tickStep = Math.max(1, Math.ceil(maximum / 4))
  const axisMaximum = Math.ceil(maximum / tickStep) * tickStep
  const yTicks = Array.from({ length: axisMaximum / tickStep + 1 }, (_, index) => axisMaximum - index * tickStep)
  const inspect = (ratio: number): TooltipData => {
    const index = Math.min(bins.length - 1, Math.max(0, Math.floor(ratio * bins.length)))
    const bin = bins[index] ?? bins[0]
    return { title: `MAE ${bin?.label ?? ''}R`, rows: [{ label: 'Winning trades', value: String(bin?.value ?? 0) }, { label: 'Share', value: `${(((bin?.value ?? 0) / Math.max(1, bins.reduce((sum, item) => sum + item.value, 0))) * 100).toFixed(1)}%` }] }
  }
  return (
    <Inspector count={bins.length} measureRef={measureRef} className="w-full" plot={{ left: inset.left / width, right: inset.right / width, top: inset.top / height, bottom: inset.bottom / height }} inspect={(ratio) => inspect(ratio)}>
      <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label="Maximum adverse excursion distribution. Move the pointer across bars for exact values.">
        {yTicks.map((value) => {
          const lineY = inset.top + (1 - value / axisMaximum) * (height - inset.top - inset.bottom)
          return <g key={value}><line x1={inset.left} x2={width - inset.right} y1={lineY} y2={lineY} stroke="var(--color-line-strong)" strokeDasharray="8 7" opacity="0.75" /><text x={inset.left - 12} y={lineY + 4} textAnchor="end" fill="var(--color-muted)" fontSize="12">{value}</text></g>
        })}
        {bins.map((bin, index) => {
          const slot = (width - inset.left - inset.right) / bins.length
          const barWidth = Math.min(96, Math.max(2, slot * 0.78))
          const barHeight = bin.value / axisMaximum * (height - inset.top - inset.bottom)
          const x = inset.left + index * slot + (slot - barWidth) / 2
          return <g key={bin.label}><rect x={x} y={height - inset.bottom - barHeight} width={barWidth} height={barHeight} rx="5" fill="var(--color-loss)" stroke="var(--color-loss-bright)" opacity="0.92" /><text x={inset.left + index * slot + slot / 2} y={height - 30} textAnchor="middle" fill="var(--color-muted)" fontSize="12">{bin.label}</text></g>
        })}
        <text x={width / 2} y={height - 8} textAnchor="middle" fill="var(--color-ink)" fontSize="12" fontWeight="600">MAE (in R)</text>
      </svg>
    </Inspector>
  )
}

interface MultiSeriesChartProps {
  series: SimulationSeries[]
  selectedId: string
  yLabel: string
  valueFormatter: (value: number) => string
  tooltipRows: (series: SimulationSeries, index: number) => TooltipRow[]
  ariaLabel: string
  includeZero?: boolean
}

export function MultiSeriesChart({ series, selectedId, yLabel, valueFormatter, tooltipRows, ariaLabel, includeZero = true }: MultiSeriesChartProps) {
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const width = Math.max(480, measuredWidth)
  const height = 320
  const plot = { left: 92, right: 16, top: 14, bottom: 20 }
  let rawMinimum = Infinity
  let rawMaximum = -Infinity
  for (const item of series) {
    for (const value of item.values) {
      rawMinimum = Math.min(rawMinimum, value)
      rawMaximum = Math.max(rawMaximum, value)
    }
  }
  if (!Number.isFinite(rawMinimum)) return <p role="status" className="p-4 text-ui-body text-muted">No simulated closes available.</p>
  const padding = Math.max(1, (rawMaximum - rawMinimum) * 0.08)
  const rawLower = includeZero ? Math.min(0, rawMinimum - padding) : rawMinimum - padding
  const rawUpper = includeZero ? Math.max(1, rawMaximum + padding) : rawMaximum + padding
  const axis = domainTicks(rawLower, rawUpper)
  const minimum = axis.minimum
  const maximum = axis.maximum
  const span = Math.max(1, maximum - minimum)
  const x = (index: number, count: number): number => plot.left + index / Math.max(1, count - 1) * (width - plot.left - plot.right)
  const y = (value: number): number => plot.top + (maximum - value) / span * (height - plot.top - plot.bottom)
  const selected = series.find((item) => item.id === selectedId) ?? series[0]
  const inspect = (ratio: number, yRatio: number): TooltipData => {
    const count = selected?.values.length ?? 1
    const index = Math.round(ratio * Math.max(0, count - 1))
    const expectedValue = maximum - yRatio * span
    const nearest = series.reduce((best, item) => Math.abs((item.values[index] ?? 0) - expectedValue) < Math.abs((best.values[index] ?? 0) - expectedValue) ? item : best, selected ?? series[0])
    return { title: `${nearest?.label ?? 'Scenario'} · trade ${index + 1}`, rows: tooltipRows(nearest, index) }
  }
  return (
    <Inspector count={selected?.values.length} measureRef={measureRef} className="w-full" plot={{ left: plot.left / width, right: plot.right / width, top: plot.top / height, bottom: plot.bottom / height }} inspect={inspect}>
      <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={`${ariaLabel}. Move the pointer over a line to inspect the scenario.`}>
        {axis.values.map((value) => {
          const lineY = y(value)
          return <g key={value}><line x1={plot.left} x2={width - plot.right} y1={lineY} y2={lineY} stroke="var(--color-line-strong)" strokeDasharray="8 7" opacity="0.78" /><text x={plot.left - 14} y={lineY + 4} textAnchor="end" fill="var(--color-muted)" fontSize="12" fontFamily="var(--font-mono)">{valueFormatter(value)}</text></g>
        })}
        {series.map((item) => <polyline key={item.id} points={envelope(item.values.length, width, i => x(i, item.values.length), i => item.values[i]).map(i => x(i, item.values.length).toFixed(1) + ',' + y(item.values[i]).toFixed(1)).join(' ')} fill="none" stroke={item.color} strokeWidth={item.id === selectedId ? 2.3 : 1.35} opacity={item.id === selectedId ? 1 : 0.74} vectorEffect="non-scaling-stroke" />)}
        <text x="14" y={height / 2} transform={`rotate(-90 14 ${height / 2})`} textAnchor="middle" fill="var(--color-ink)" fontSize="12" fontWeight="600">{yLabel}</text>
      </svg>
    </Inspector>
  )
}

interface MonteCarloChartProps {
  series: SimulationSeries[]
}

export function MonteCarloChart({ series }: MonteCarloChartProps) {
  return (
    <MultiSeriesChart
      series={series}
      selectedId={series[0]?.id ?? ''}
      yLabel="Balance"
      valueFormatter={(value) => compactMoney.format(value)}
      ariaLabel="Monte Carlo balance simulations"
      includeZero={false}
      tooltipRows={(_, index) => series.slice(0, 10).map((item) => ({ label: item.label, value: item.values[index] === undefined ? '—' : money.format(item.values[index]) }))}
    />
  )
}
