import type { IndicatorPlotLegend, IndicatorPlotPoint } from '../api/types'

function lowerBound(points: readonly IndicatorPlotPoint[], time: number, from: number, to: number): number {
  while (from < to) {
    const mid = (from + to) >>> 1
    if (points[mid].time < time) from = mid + 1
    else to = mid
  }
  return from
}

/** Single-series readouts round the raw sample once, not the native legend text. */
export function singlePlotValue(points: readonly IndicatorPlotPoint[], time: number | null): number | undefined {
  if (time === null) return points.at(-1)?.value
  const point = points[lowerBound(points, time, 0, points.length)]
  return point?.time === time ? point.value : undefined
}

function compact(value: number): string {
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(2)}M`
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}K`
  return String(Math.round(value))
}

/** Read the existing sorted plot points. A warm-up/gap has no value, not its neighbour's. */
export function plotLegendAt(legend: IndicatorPlotLegend, points: readonly IndicatorPlotPoint[], time: number | undefined): string | undefined {
  let text = '', count = 0, rowStart: number | undefined
  if (time !== undefined) for (const field of legend.fields) {
    if (field.key === 'h' || field.key === 'l' || field.title === '') continue
    const end = field.end ?? points.length
    if (field.start === undefined && rowStart === undefined) rowStart = lowerBound(points, time, 0, end)
    const start: number = field.start === undefined ? rowStart! : lowerBound(points, time, field.start, end)
    for (let i = start; i < end && points[i].time === time; i++) {
      const { key, value } = points[i]
      if (key !== field.key || !Number.isFinite(value)) continue
      text += `${count ? ' · ' : ''}${(field.title ?? `${key}:`).trim()} ${legend.compact ? compact(value) : value.toFixed(legend.precision)}`
      count++
      break
    }
    if (count === 5) break
  }
  if (legend.note) return text ? `${text} · ${legend.note}` : legend.note
  return text || undefined
}
