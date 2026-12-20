import type { ReactElement } from 'react'

interface IntervalProps {
  bounds: readonly [number, number] | null
  value: number | null
  extent?: number
}

export function IntervalMark({ bounds, value, extent }: IntervalProps): ReactElement | null {
  if (!bounds || value === null) return null
  const [low, high] = bounds
  const limit = Math.max(extent ?? 0, Math.abs(low), Math.abs(high), Math.abs(value)) || 1
  const position = (n: number) => 48 + 43 * (n / limit)
  const start = position(low), end = position(high)
  const direction = low > 0 ? 'Above zero' : high < 0 ? 'Below zero' : 'Includes zero'
  const label = direction + ' · ' + (extent === undefined ? 'Row scale' : 'Shared scale') + ' ±' + limit.toPrecision(3) + 'R'
  return <svg className="lab-interval" role="img" aria-label={label} viewBox="0 0 96 20" width="96" height="20">
    <title>{label}</title>
    <path d="M4 10H92" stroke="var(--color-line-strong)" />
    <path d="M48 1V19" stroke="var(--color-muted)" strokeDasharray="3 2" />
    <path d={`M${start} 5v10m0 -5H${end}m0 -5v10`} stroke="currentColor" strokeWidth="2" />
    <circle cx={position(value)} cy="10" r="3.5" fill="currentColor" />
  </svg>
}
