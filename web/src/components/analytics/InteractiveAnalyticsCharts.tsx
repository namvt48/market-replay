import { useId, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { formatFullTime, indexAtOrBefore, normalizeTimes, tickCountForWidth, timeTicks } from './time-axis'
import { useElementWidth } from './use-element-width'
import { envelope } from './plot-envelope'
import type { PointDatum, SplitPointDatum } from './analytics-view-model'

const colors = {
  grid: 'var(--color-line)', axis: 'var(--color-dim)', text: 'var(--color-muted)', blue: 'var(--color-active)', blueBright: 'var(--color-active-bright)',
  green: 'var(--color-profit)', greenBright: 'var(--color-profit-bright)', red: 'var(--color-loss)', redBright: 'var(--color-loss-bright)', track: 'var(--color-surface-2)',
} as const

type Tone = 'default' | 'profit' | 'loss' | 'blue'

interface TooltipRow { label: string; value: string; tone?: Tone }
interface TooltipData { title: string; rows: TooltipRow[] }
interface TooltipState extends TooltipData { x: number; y: number; placement: 'above' | 'below' }

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format
const signedMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', signDisplay: 'exceptZero', maximumFractionDigits: 2,
}).format

function encodeTip(data: TooltipData): string {
  return JSON.stringify(data)
}

function decodeTip(value: string | undefined): TooltipData | null {
  if (!value) return null
  const parsed: unknown = JSON.parse(value)
  if (typeof parsed !== 'object' || parsed === null || !('title' in parsed) || !('rows' in parsed)) return null
  return parsed as TooltipData
}

interface TooltipSurfaceProps {
  children: ReactNode
  className: string
  inspectAtRatio?: (ratio: number) => TooltipData
  /** Plot rectangle as fractions of the container; the pointer only inspects inside it. */
  plot?: { left: number; right: number; top: number; bottom: number }
  measureRef?: Ref<HTMLDivElement>
}

function TooltipSurface({ children, className, inspectAtRatio, plot, measureRef }: TooltipSurfaceProps) {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const [crosshairX, setCrosshairX] = useState<number | null>(null)

  const position = (_container: HTMLDivElement, clientX: number, clientY: number): Pick<TooltipState, 'x' | 'y' | 'placement'> => {
    const halfWidth = 112
    return {
      x: Math.min(window.innerWidth - halfWidth - 8, Math.max(halfWidth + 8, clientX)),
      y: clientY,
      placement: clientY < 170 ? 'below' : 'above',
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const target = event.target instanceof Element ? event.target.closest('[data-chart-tip]') : null
    const marked = decodeTip(target?.getAttribute('data-chart-tip') ?? undefined)
    const point = position(event.currentTarget, event.clientX, event.clientY)
    const bounds = event.currentTarget.getBoundingClientRect()
    const fx = (event.clientX - bounds.left) / Math.max(1, bounds.width)
    const fy = (event.clientY - bounds.top) / Math.max(1, bounds.height)
    const area = plot ?? { left: 0, right: 0, top: 0, bottom: 0 }
    if (!marked && (fx < area.left || fx > 1 - area.right || fy < area.top || fy > 1 - area.bottom)) { setTooltip(null); setCrosshairX(null); return }
    const ratio = Math.min(1, Math.max(0, (fx - area.left) / Math.max(1e-6, 1 - area.left - area.right)))
    setCrosshairX(inspectAtRatio && !marked ? fx * 100 : null)
    const data = marked ?? inspectAtRatio?.(ratio)
    setTooltip(data ? { ...data, ...point } : null)
  }

  const onFocus = (event: FocusEvent<HTMLDivElement>): void => {
    const target = event.target instanceof Element ? event.target.closest('[data-chart-tip]') : null
    const data = decodeTip(target?.getAttribute('data-chart-tip') ?? undefined)
    if (!data || !target) return
    const targetBounds = target.getBoundingClientRect()
    const bounds = event.currentTarget.getBoundingClientRect()
    setCrosshairX(((targetBounds.left + targetBounds.width / 2 - bounds.left) / Math.max(1, bounds.width)) * 100)
    setTooltip({ ...data, ...position(event.currentTarget, targetBounds.left + targetBounds.width / 2, targetBounds.top) })
  }

  const toneClass = (tone: Tone | undefined): string => {
    if (tone === 'profit') return 'text-profit-bright'
    if (tone === 'loss') return 'text-loss-bright'
    if (tone === 'blue') return 'text-active-bright'
    return 'text-ink'
  }

  return (
    <div ref={measureRef} className={`relative ${className}`} onPointerMove={onPointerMove} onPointerLeave={() => { setTooltip(null); setCrosshairX(null) }} onFocus={onFocus} onBlur={() => { setTooltip(null); setCrosshairX(null) }}>
      {children}
      {crosshairX !== null ? <span aria-hidden="true" className="pointer-events-none absolute z-10 border-l border-dashed border-muted/45" style={{ left: `${crosshairX}%`, top: `${(plot?.top ?? 0) * 100}%`, bottom: `${(plot?.bottom ?? 0) * 100}%` }} /> : null}
      {tooltip && typeof document !== 'undefined' ? createPortal(<div role="tooltip" style={{ left: tooltip.x, top: tooltip.y }} className={`pointer-events-none fixed z-[140] min-w-48 -translate-x-1/2 rounded-control border border-line-strong bg-surface-0 px-3 py-2 shadow-overlay ${tooltip.placement === 'above' ? '-translate-y-[calc(100%+12px)]' : 'translate-y-3'}`}>
        <p className="whitespace-nowrap text-ui-meta font-medium text-muted">{tooltip.title}</p>
        <dl className="mt-1.5 space-y-1">
          {tooltip.rows.map((row) => <div key={`${row.label}-${row.value}`} className="flex items-center justify-between gap-5 text-ui-meta"><dt className="whitespace-nowrap text-muted">{row.label}</dt><dd className={`whitespace-nowrap font-mono font-semibold tabular-nums ${toneClass(row.tone)}`}>{row.value}</dd></div>)}
        </dl>
      </div>, document.body) : null}
    </div>
  )
}

interface LineChartProps {
  values: number[]
  compact?: boolean
  reportSized?: boolean
  ariaLabel: string
  valueLabel?: string
  valueFormatter?: (value: number) => string
  /** Shorter formatter for y-axis ticks; defaults to valueFormatter. */
  axisFormatter?: (value: number) => string
  referenceLines?: readonly LineChartReferenceLine[]
  /** P&L charts need a zero baseline; absolute equity charts do not. */
  includeZero?: boolean
  showPoints?: boolean
  fillArea?: boolean
  xLabels?: readonly string[]
  /** Epoch ms per value; when given the x axis is proportional to time instead of trade index. */
  times?: ReadonlyArray<number | null>
  timeZone?: string
  pairedDrawdown?: number[]
}

export interface LineChartReferenceLine {
  value: number
  label: string
  tone: 'profit' | 'loss'
}


interface ChartPlot { left: number; right: number; top: number; bottom: number }

const AXIS_FONT = 12


function plotFractions(plot: ChartPlot, width: number, height: number): ChartPlot {
  return { left: plot.left / width, right: plot.right / width, top: plot.top / height, bottom: plot.bottom / height }
}

export function LineChart({ values, compact = false, reportSized = false, ariaLabel, valueLabel = 'Value', valueFormatter = number, axisFormatter, referenceLines = [], includeZero = false, showPoints = false, fillArea = false, xLabels = [], times, pairedDrawdown, timeZone }: LineChartProps) {
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null)
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const areaId = useId().replaceAll(':', '')
  // Report charts draw in real pixels (viewBox = measured width) so axis text
  // stays a constant size on wide screens instead of stretching.
  const useReportScale = reportSized && !compact
  const formatAxis = axisFormatter ?? valueFormatter
  const width = compact ? 1000 : useReportScale ? Math.max(480, measuredWidth) : 640
  const height = compact ? 92 : useReportScale ? 320 : 260
  if (!values.length) return <p className="p-4 text-ui-body text-muted">No observations available.</p>
  const plottedValues = values
  let low = includeZero ? 0 : Infinity
  let high = includeZero ? 0 : -Infinity
  let trough = 0
  for (let i = 0; i < plottedValues.length; i++) {
    low = Math.min(low, plottedValues[i])
    high = Math.max(high, plottedValues[i])
    if (pairedDrawdown) trough = Math.min(trough, pairedDrawdown[i])
  }
  for (const line of referenceLines) {
    low = Math.min(low, line.value)
    high = Math.max(high, line.value)
  }
  const axis = domainAxisTicks(low, high)
  const gutter = useReportScale ? Math.max(84, ...axis.values.map(value => formatAxis(value).length * 7.5 + 20), pairedDrawdown ? formatAxis(trough).length * 7.5 + 24 : 0) : 116
  const plot = compact
    ? { left: 4, right: 4, top: 8, bottom: 8 }
    : useReportScale
      ? { left: gutter, right: 16, top: 14, bottom: times || xLabels.length > 0 ? 36 : 16 }
      : { left: 116, right: 16, top: 18, bottom: xLabels.length > 0 ? 38 : 22 }
  const timeline = times && times.length === plottedValues.length ? normalizeTimes(times) : null
  const startTime = timeline?.[0] ?? 0
  const endTime = timeline?.at(-1) ?? 0
  const plotWidth = width - plot.left - plot.right
  const timeX = (time: number): number => plot.left + (endTime > startTime ? (time - startTime) / (endTime - startTime) : 0.5) * plotWidth
  const plotHeight = pairedDrawdown ? height - 100 : height
  const xAt = (index: number) => timeline && endTime > startTime ? timeX(timeline[index])
    : plot.left + index / Math.max(1, values.length - 1) * plotWidth
  const axisTimes = timeline && times?.some(value => value != null) ? timeTicks(startTime, endTime, tickCountForWidth(plotWidth), timeZone) : []
  const yForValue = (value: number): number => plot.top + (axis.maximum - value) / Math.max(Number.EPSILON, axis.maximum - axis.minimum) * (plotHeight - plot.top - plot.bottom)
  const describe = (index: number): TooltipData => {
    const value = plottedValues[index]
    const title = timeline ? times?.[index] == null ? 'Opening balance' : formatFullTime(timeline[index], timeZone) : xLabels[index] ?? 'Observation ' + (index + 1)
    const rows: TooltipRow[] = [{ label: valueLabel, value: valueFormatter(value), tone: value > 0 ? 'profit' : value < 0 ? 'loss' : 'default' }]
    if (pairedDrawdown) rows.push({ label: 'Drawdown', value: valueFormatter(pairedDrawdown[index]), tone: pairedDrawdown[index] < 0 ? 'loss' : 'default' })
    return { title, rows }
  }
  const inspect = (ratio: number) => describe(timeline && endTime > startTime
    ? indexAtOrBefore(timeline, startTime + ratio * (endTime - startTime))
    : Math.round(ratio * Math.max(0, plottedValues.length - 1)))
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>): void => {
    if (event.key === 'Escape') { setKeyboardIndex(null); return }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    setKeyboardIndex((current) => Math.min(plottedValues.length - 1, Math.max(0, (current ?? 0) + delta)))
  }
  const pointAt = (index: number) => ({ x: xAt(index), y: yForValue(values[index]) })
  const points = envelope(values.length, width, xAt, i => values[i]).map(pointAt)
  const active = keyboardIndex === null || keyboardIndex >= values.length ? null : pointAt(keyboardIndex)
  const labelIndexes = !timeline && xLabels.length > 0
    ? Array.from(new Set([0, Math.round((values.length - 1) / 3), Math.round((values.length - 1) * 2 / 3), values.length - 1]))
    : []
  const lowerAxis = pairedDrawdown ? domainAxisTicks(Math.min(-1, trough), 0, 3) : null
  const lowerY = (value: number) => height - plot.bottom - 70 + value / (lowerAxis?.minimum ?? -1) * 70
  const ddPath = pairedDrawdown && envelope(values.length, width, xAt, i => pairedDrawdown[i])
    .map(i => (i ? 'H' + xAt(i) + 'V' : 'M' + xAt(i) + ' ') + lowerY(pairedDrawdown[i])).join(' ')
  const readout = active && keyboardIndex !== null ? describe(keyboardIndex) : null
  const fontSize = useReportScale ? AXIS_FONT : 13
  return (
    <TooltipSurface measureRef={measureRef} className={`w-full ${compact ? 'h-20' : useReportScale ? '' : 'h-64 min-w-[35rem]'}`} inspectAtRatio={inspect} plot={compact ? undefined : plotFractions(plot, width, height)}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={useReportScale ? undefined : 'none'} role="img" aria-label={`${ariaLabel}. Move the pointer or use arrow keys to inspect values.`} tabIndex={0} onKeyDown={onKeyDown} onFocus={() => setKeyboardIndex(0)} onBlur={() => setKeyboardIndex(null)} className={`${useReportScale ? 'block h-auto' : 'h-full'} w-full outline-none focus-visible:ring-2 focus-visible:ring-active`}>
        {fillArea ? <defs><linearGradient id={areaId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={colors.blue} stopOpacity="0.26" /><stop offset="100%" stopColor={colors.blue} stopOpacity="0.02" /></linearGradient></defs> : null}
        {compact ? null : axis.values.map((value) => { const y = yForValue(value); const zero = Math.abs(value) < Number.EPSILON; return <g key={value}><line x1={plot.left} x2={width - plot.right} y1={y} y2={y} stroke={zero ? colors.axis : colors.grid} strokeOpacity={zero ? '0.8' : undefined} strokeDasharray={zero ? undefined : '6 6'} vectorEffect="non-scaling-stroke" /><text x={plot.left - 10} y={y + 4} textAnchor="end" fill={colors.text} fontSize={fontSize} fontFamily="var(--font-mono)">{formatAxis(value)}</text></g> })}
        {referenceLines.map((line) => {
          const y = yForValue(line.value)
          const color = line.tone === 'profit' ? colors.greenBright : colors.redBright
          return <g key={`${line.label}-${line.value}`}><line x1={plot.left} x2={width - plot.right} y1={y} y2={y} stroke={color} strokeWidth="1.25" vectorEffect="non-scaling-stroke" /><text x={width - plot.right - 4} y={Math.max(14, y - 6)} textAnchor="end" fill={color} fontSize="12" fontWeight="600">{line.label}</text></g>
        })}
        {fillArea ? <polygon points={`${points[0]?.x ?? plot.left},${height - plot.bottom} ${points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} ${points.at(-1)?.x ?? width - plot.right},${height - plot.bottom}`} fill={`url(#${areaId})`} /> : null}
        <polyline points={points.map(({ x, y }, i) => (pairedDrawdown && i ? x + ',' + points[i - 1].y + ' ' : '') + x + ',' + y).join(' ')} fill="none" stroke={colors.blueBright} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {showPoints || points.length === 1 ? points.map((point, index) => <circle key={`${point.x}-${point.y}-${index}`} cx={point.x} cy={point.y} r="2.75" fill="var(--color-surface-0)" stroke="var(--color-ink)" strokeWidth="1.25" vectorEffect="non-scaling-stroke" aria-hidden="true" />) : null}
        {ddPath && lowerAxis && <g>
          {lowerAxis.values.map(v => <g key={v}><line x1={plot.left} x2={width - plot.right} y1={lowerY(v)} y2={lowerY(v)} stroke={v ? colors.grid : colors.axis} /><text x={plot.left - 10} y={lowerY(v) + 4} textAnchor="end" fill={colors.text} fontSize={AXIS_FONT} fontFamily="var(--font-mono)">{formatAxis(v)}</text></g>)}
          <path d={ddPath + ' V' + lowerY(0) + ' H' + points[0].x + ' Z'} fill={colors.red} fillOpacity="0.18" />
          <path d={ddPath} fill="none" stroke={colors.redBright} strokeWidth="1.75" />
        </g>}
        {labelIndexes.filter((index, i, list) => xLabels[index] && list.findIndex(j => xLabels[j] === xLabels[index]) === i).map((index) => <text key={`${index}-${xLabels[index] ?? ''}`} x={xAt(index)} y={height - 12} textAnchor={index === values.length - 1 ? 'end' : 'middle'} fill={colors.text} fontSize="12" fontFamily="var(--font-mono)">{xLabels[index]}</text>)}
        {axisTimes.map((tick, index) => { const tx = timeX(tick.time); return <g key={tick.time}><line x1={tx} x2={tx} y1={height - plot.bottom} y2={height - plot.bottom + 5} stroke={colors.axis} /><text x={tx} y={height - plot.bottom + 22} textAnchor={index === 0 && axisTimes.length > 1 ? 'start' : index === axisTimes.length - 1 && axisTimes.length > 1 ? 'end' : 'middle'} fill={colors.text} fontSize={AXIS_FONT} fontFamily="var(--font-mono)">{tick.label}</text></g> })}
        {active ? <circle cx={active.x} cy={active.y} r="5" fill="var(--color-surface-0)" stroke="var(--color-ink)" strokeWidth="2" vectorEffect="non-scaling-stroke" /> : null}
        {active && pairedDrawdown && keyboardIndex !== null && <circle cx={active.x} cy={lowerY(pairedDrawdown[keyboardIndex])} r="4" fill={colors.redBright} />}
      </svg>
      {readout && <span role="status" className="pointer-events-none absolute right-3 top-1 rounded-control bg-desk px-2 py-1 text-ui-meta text-ink">{readout.title} · {readout.rows.map(row => row.label + ' ' + row.value).join(' · ')}</span>}
    </TooltipSurface>
  )
}

interface VerticalBarsProps { data: PointDatum[]; ariaLabel: string; tone?: 'blue' | 'green'; valueSuffix?: string }

function niceStep(maximum: number, targetTicks = 4): number {
  const rough = Math.max(Number.EPSILON, maximum / targetTicks)
  if (maximum <= 4) return Math.max(0.25, Math.ceil(rough * 4) / 4)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const normalized = rough / magnitude
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10
  return factor * magnitude
}

function axisTicks(maximum: number, targetTicks = 4): { maximum: number; step: number; values: number[] } {
  const step = niceStep(maximum, targetTicks)
  const axisMaximum = Math.max(step, Math.ceil(maximum / step) * step)
  const count = Math.round(axisMaximum / step)
  return { maximum: axisMaximum, step, values: Array.from({ length: count + 1 }, (_, index) => index * step) }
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

function domainAxisTicks(minimum: number, maximum: number, maxLines = 5): { minimum: number; maximum: number; values: number[] } {
  let low = Math.min(minimum, maximum)
  let high = Math.max(minimum, maximum)
  if (Math.abs(high - low) < Number.EPSILON) {
    low = Math.min(0, low)
    high = Math.max(0, high)
    if (Math.abs(high - low) < Number.EPSILON) high = 1
  }
  const span = high - low
  let step = niceStep(span, maxLines - 1)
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

/** Show every n-th category label so labels never collide. */
function labelStride(slot: number, minSpacing = 44): number {
  return Math.max(1, Math.ceil(minSpacing / Math.max(1, slot)))
}

export function VerticalBars({ data, ariaLabel, tone = 'blue', valueSuffix = '' }: VerticalBarsProps) {
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const width = Math.max(480, measuredWidth)
  const height = 300
  const min = Math.min(0, ...data.map(datum => datum.value))
  const max = Math.max(min < 0 ? 0 : 1, ...data.map(datum => datum.value))
  const axis = domainAxisTicks(min, max)
  const plot = { left: 64, right: 12, top: 14, bottom: 32 }
  const plotHeight = height - plot.top - plot.bottom
  const slot = (width - plot.left - plot.right) / Math.max(1, data.length)
  const barWidth = Math.max(4, Math.min(48, slot * 0.62))
  const stride = labelStride(slot)
  const scale = plotHeight / (axis.maximum - axis.minimum)
  const base = plot.top + axis.maximum * scale
  return <TooltipSurface measureRef={measureRef} className="w-full"><svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={ariaLabel}>
    {axis.values.map((value) => { const y = base - value * scale; return <g key={value}><line x1={plot.left} y1={y} x2={width - plot.right} y2={y} stroke={colors.grid} strokeDasharray="6 6" /><text x={plot.left - 10} y={y + 4} textAnchor="end" fill={colors.text} fontSize={AXIS_FONT} fontFamily="var(--font-mono)">{number(value)}{valueSuffix}</text></g> })}
    {data.map((datum, index) => { const barHeight = datum.value * scale; const cx = plot.left + slot * index + slot / 2; return <g key={datum.label}><rect tabIndex={0} aria-label={`${datum.label}, ${number(datum.value)}${valueSuffix}`} data-chart-tip={encodeTip({ title: datum.label, rows: [{ label: ariaLabel.split(' by ')[0] ?? 'Value', value: `${number(datum.value)}${valueSuffix}`, tone: tone === 'green' ? 'profit' : 'blue' }] })} x={cx - barWidth / 2} y={Math.min(base, base - barHeight)} width={barWidth} height={Math.abs(barHeight)} rx="3" fill={datum.value < 0 ? colors.red : tone === 'green' ? colors.green : colors.blue} fillOpacity="0.8" stroke={datum.value < 0 ? colors.redBright : tone === 'green' ? colors.greenBright : colors.blueBright} strokeWidth="0.7" className="cursor-help focus-visible:outline-active" />{index % stride === 0 ? <text x={cx} y={height - 10} textAnchor="middle" fill={colors.text} fontSize={AXIS_FONT}>{datum.label}</text> : null}</g> })}
  </svg></TooltipSurface>
}

interface SplitBarsProps { data: SplitPointDatum[]; ariaLabel: string; valueFormatter?: (value: number) => string; axisFormatter?: (value: number) => string }

export function SplitBars({ data, ariaLabel, valueFormatter = signedMoney, axisFormatter }: SplitBarsProps) {
  const formatAxis = axisFormatter ?? valueFormatter
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const width = Math.max(480, measuredWidth)
  const height = 320
  const max = Math.max(1, ...data.flatMap((datum) => [Math.abs(datum.profit), Math.abs(datum.loss)]))
  const axis = axisTicks(max, 2)
  const ticks = [...axis.values.slice(1).map((value) => -value).reverse(), ...axis.values]
  const gutter = Math.max(...ticks.map((value) => formatAxis(value).length)) * 7.4 + 18
  const plot = { left: gutter, right: 12, top: 14, bottom: 32 }
  const half = (height - plot.top - plot.bottom) / 2
  const zero = plot.top + half
  const slot = (width - plot.left - plot.right) / Math.max(1, data.length)
  const barWidth = Math.max(4, Math.min(48, slot * 0.62))
  const stride = labelStride(slot)
  return <TooltipSurface measureRef={measureRef} className="w-full"><svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={ariaLabel}>
    {ticks.map((value) => { const y = zero - value / axis.maximum * half; return <g key={value}><line x1={plot.left} y1={y} x2={width - plot.right} y2={y} stroke={colors.grid} strokeDasharray="6 6" /><text x={plot.left - 10} y={y + 4} textAnchor="end" fill={colors.text} fontSize={AXIS_FONT} fontFamily="var(--font-mono)">{formatAxis(value)}</text></g> })}<line x1={plot.left} y1={zero} x2={width - plot.right} y2={zero} stroke={colors.axis} />
    {data.map((datum, index) => { const profitHeight = Math.abs(datum.profit) / axis.maximum * half; const lossHeight = Math.abs(datum.loss) / axis.maximum * half; const cx = plot.left + slot * index + slot / 2; const x = cx - barWidth / 2; const tip = encodeTip({ title: datum.label, rows: [{ label: 'Profit', value: valueFormatter(datum.profit), tone: 'profit' }, { label: 'Loss', value: valueFormatter(datum.loss), tone: 'loss' }, { label: 'Net', value: valueFormatter(datum.profit + datum.loss), tone: datum.profit + datum.loss >= 0 ? 'profit' : 'loss' }] }); return <g key={datum.label}><rect tabIndex={0} aria-label={`${datum.label}, profit ${valueFormatter(datum.profit)}`} data-chart-tip={tip} x={x} y={zero - profitHeight} width={barWidth} height={profitHeight} rx="3" fill={colors.green} fillOpacity="0.68" stroke={colors.greenBright} strokeWidth="0.7" className="cursor-help focus-visible:outline-active" /><rect tabIndex={0} aria-label={`${datum.label}, loss ${valueFormatter(datum.loss)}`} data-chart-tip={tip} x={x} y={zero} width={barWidth} height={lossHeight} rx="3" fill={colors.red} fillOpacity="0.72" stroke={colors.redBright} strokeWidth="0.7" className="cursor-help focus-visible:outline-active" />{index % stride === 0 ? <text x={cx} y={height - 10} textAnchor="middle" fill={colors.text} fontSize={AXIS_FONT}>{datum.label}</text> : null}</g> })}
  </svg></TooltipSurface>
}

interface DayData { label: string; profit: number; loss: number; winRate: number | null }
interface HorizontalDayBarsProps { data: DayData[] }

export function HorizontalDayBars({ data }: HorizontalDayBarsProps) {
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(1100)
  const width = Math.max(480, measuredWidth)
  const rowHeight = 38
  const top = 34
  const height = top + data.length * rowHeight + 6
  const labelWidth = 56
  const rateWidth = 76
  const barsLeft = labelWidth
  const barsRight = width - rateWidth - 20
  const center = (barsLeft + barsRight) / 2
  const halfSpan = (barsRight - barsLeft) / 2 - 4
  const max = Math.max(...data.flatMap((datum) => [Math.abs(datum.profit), Math.abs(datum.loss)]), 1)
  return <TooltipSurface measureRef={measureRef} className="w-full"><svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label="Profit, loss and win rate by weekday">
    <text x={width - rateWidth / 2} y="18" textAnchor="middle" fill={colors.text} fontSize={AXIS_FONT} fontWeight="600">Win rate</text><text x={center - 8} y="18" textAnchor="end" fill={colors.redBright} fontSize={AXIS_FONT}>Loss</text><text x={center + 8} y="18" fill={colors.greenBright} fontSize={AXIS_FONT}>Profit</text><line x1={center} y1={top - 6} x2={center} y2={height - 4} stroke={colors.axis} />
    {data.map((datum, index) => { const y = top + index * rowHeight; const mid = y + rowHeight / 2; const lossWidth = Math.abs(datum.loss) / max * halfSpan; const profitWidth = Math.max(0, datum.profit) / max * halfSpan; const winRate = datum.winRate === null ? '—' : `${datum.winRate.toFixed(1)}%`; const tip = encodeTip({ title: datum.label, rows: [{ label: 'Profit', value: signedMoney(datum.profit), tone: 'profit' }, { label: 'Loss', value: signedMoney(datum.loss), tone: 'loss' }, { label: 'Net', value: signedMoney(datum.profit + datum.loss), tone: datum.profit + datum.loss >= 0 ? 'profit' : 'loss' }, { label: 'Win rate', value: winRate, tone: 'profit' }] }); const rateTone = datum.winRate === null ? colors.track : datum.winRate >= 50 ? colors.green : colors.red; return <g key={datum.label}><line x1={barsLeft} y1={mid} x2={barsRight} y2={mid} stroke={colors.grid} strokeDasharray="4 6" /><text x="4" y={mid + 4} fill={colors.text} fontSize="13">{datum.label}</text><rect tabIndex={0} aria-label={`${datum.label}, loss ${signedMoney(datum.loss)}`} data-chart-tip={tip} x={center - lossWidth} y={mid - 9} width={lossWidth} height="18" rx="3" fill={colors.red} fillOpacity="0.85" className="cursor-help focus-visible:outline-active" /><rect tabIndex={0} aria-label={`${datum.label}, profit ${signedMoney(datum.profit)}`} data-chart-tip={tip} x={center} y={mid - 9} width={profitWidth} height="18" rx="3" fill={colors.green} fillOpacity="0.85" className="cursor-help focus-visible:outline-active" /><rect tabIndex={0} aria-label={`${datum.label}, win rate ${winRate}`} data-chart-tip={tip} x={width - rateWidth} y={mid - 11} width={rateWidth} height="22" rx="4" fill={rateTone} fillOpacity="0.25" stroke={rateTone} strokeOpacity="0.6" className="cursor-help focus-visible:outline-active" /><text x={width - rateWidth / 2} y={mid + 4} textAnchor="middle" fill="var(--color-ink)" fontSize={AXIS_FONT} fontWeight="600" fontFamily="var(--font-mono)">{winRate}</text></g> })}
  </svg></TooltipSurface>
}

interface FrequencyChartProps { labels: string[]; values: number[]; ariaLabel: string }

export function FrequencyChart({ labels, values, ariaLabel }: FrequencyChartProps) {
  const [measureRef, measuredWidth] = useElementWidth<HTMLDivElement>(380)
  const width = Math.max(240, measuredWidth)
  const height = 200
  const max = Math.max(...values, 1)
  const axis = axisTicks(max)
  const plot = { left: 40, right: 6, top: 10, bottom: 26 }
  const base = height - plot.bottom
  const plotHeight = base - plot.top
  const slot = (width - plot.left - plot.right) / Math.max(1, values.length)
  const barWidth = Math.max(4, Math.min(32, slot * 0.6))
  const stride = labelStride(slot, labels.some(label => label.length > 4) ? 60 : 32)
  return <TooltipSurface measureRef={measureRef} className="w-full"><svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={ariaLabel}>
    {axis.values.map((value) => { const y = base - value / axis.maximum * plotHeight; return <g key={value}><line x1={plot.left} x2={width - plot.right} y1={y} y2={y} stroke={colors.grid} strokeDasharray="5 5" /><text x={plot.left - 8} y={y + 4} textAnchor="end" fill={colors.text} fontSize="12" fontFamily="var(--font-mono)">{number(value)}</text></g> })}
    {values.map((value, index) => { const barHeight = value / axis.maximum * plotHeight; const cx = plot.left + slot * index + slot / 2; return <g key={`${labels[index]}-${index}`}><rect tabIndex={0} aria-label={`${labels[index]}, ${number(value)} trades`} data-chart-tip={encodeTip({ title: labels[index] ?? `Period ${index + 1}`, rows: [{ label: 'Trades', value: number(value), tone: 'blue' }] })} x={cx - barWidth / 2} y={base - barHeight} width={barWidth} height={barHeight} rx="3" fill={colors.blue} className="cursor-help focus-visible:outline-active" />{index % stride === 0 ? <text x={cx} y={height - 8} textAnchor="middle" fill={colors.text} fontSize="12">{labels[index]}</text> : null}</g> })}
  </svg></TooltipSurface>
}
