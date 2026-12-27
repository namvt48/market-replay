import { ChartInspector } from './ChartInspector'
import type { TooltipData } from './AnalyticsFloatingTooltip'
import { useElementWidth } from './use-element-width'

interface ConfidenceBandProps {
  lower: number
  median: number
  upper: number
  actual: number
}

export function ConfidenceBand({ lower, median, upper, actual }: ConfidenceBandProps) {
  const [measureRef, measured] = useElementWidth<HTMLDivElement>(960)
  const width = Math.max(240, measured)
  const minimum = Math.min(-0.15, actual - 0.1, lower - 0.1)
  const maximum = Math.max(0.15, actual + 0.1, upper + 0.1)
  const inset = 36
  const x = (value: number) => inset + (value - minimum) / (maximum - minimum) * (width - 2 * inset)
  const separateLabels = x(upper) - x(lower) < 70
  const inspect = (): TooltipData => ({
    title: '90% bootstrap interval',
    rows: [
      { label: 'Lower', value: `${lower.toFixed(3)}R` },
      { label: 'Median', value: `${median.toFixed(3)}R` },
      { label: 'Upper', value: `${upper.toFixed(3)}R` },
      { label: 'Observed', value: `${actual.toFixed(3)}R`, tone: actual > 0 ? 'profit' : actual < 0 ? 'loss' : 'default' },
    ],
  })
  const observedColor = actual > 0 ? 'var(--color-profit-bright)' : actual < 0 ? 'var(--color-loss-bright)' : 'var(--color-ink)'
  return (
    <ChartInspector measureRef={measureRef} count={1} className="w-full" inspect={inspect}
      plot={{ left: 0, right: 0, top: 0, bottom: 0 }}>
      <svg viewBox={`0 0 ${width} 146`} className="block h-auto w-full" role="img"
        aria-label={`Expectancy 90 percent confidence interval from ${lower.toFixed(3)}R to ${upper.toFixed(3)}R, median ${median.toFixed(3)}R`}>
        <line x1={inset} x2={width - inset} y1="78" y2="78" stroke="var(--color-line-strong)" strokeDasharray="7 7" />
        <line x1={x(0)} x2={x(0)} y1="54" y2="112" stroke="var(--color-loss)" strokeOpacity="0.75" />
        <rect x={x(lower)} y="64" width={Math.max(2, x(upper) - x(lower))} height="28" rx="7" fill="var(--color-surface-2)" stroke="var(--color-active)" />
        <line x1={x(median)} x2={x(median)} y1="56" y2="100" stroke="var(--color-active-bright)" strokeWidth="3" />
        <circle cx={x(actual)} cy="78" r="6" fill={observedColor} stroke="var(--color-surface-0)" strokeWidth="2" />
        <g fill="var(--color-muted)" fontSize="13" textAnchor="middle">
          <text x={x(0)} y="130">0R</text>
          <text x={x(lower)} y={separateLabels ? 25 : 46}>{lower.toFixed(2)}R</text>
          <text x={x(upper)} y="46">{upper.toFixed(2)}R</text>
        </g>
      </svg>
    </ChartInspector>
  )
}

interface StabilityChartProps {
  windows: Array<{ label: string; expectancyR: number; trades: number }>
}

export function StabilityChart({ windows }: StabilityChartProps) {
  const [measureRef, measured] = useElementWidth<HTMLDivElement>(720)
  const width = Math.max(240, measured)
  const inset = 14
  const slot = (width - inset * 2) / Math.max(1, windows.length)
  const barWidth = Math.min(slot * .74, 88)
  const stride = Math.max(1, Math.ceil(32 / slot))
  const max = Math.max(0.1, ...windows.map(item => Math.abs(item.expectancyR)))
  const inspect = (ratio: number): TooltipData => {
    const item = windows[Math.min(windows.length - 1, Math.max(0, Math.floor(ratio * windows.length)))]
    const value = item?.expectancyR ?? 0
    return {
      title: item?.label ?? 'Window',
      rows: [
        { label: 'Expectancy', value: `${value.toFixed(3)}R`, tone: value > 0 ? 'profit' : value < 0 ? 'loss' : 'default' },
        { label: 'Trades', value: String(item?.trades ?? 0) },
      ],
    }
  }
  return (
    <ChartInspector count={windows.length} measureRef={measureRef} className="w-full" inspect={inspect}
      plot={{ left: inset / width, right: inset / width, top: 0, bottom: 0.1 }}>
      <svg viewBox={`0 0 ${width} 204`} className="block h-auto w-full" role="img" aria-label="Walk-forward expectancy by window">
        <line x1={inset} x2={width - inset} y1="90" y2="90" stroke="var(--color-dim)" />
        {windows.map((item, index) => {
          const center = inset + slot * (index + .5)
          const height = Math.abs(item.expectancyR) / max * 72
          return <g key={item.label}>
            <rect x={center - barWidth / 2} y={item.expectancyR >= 0 ? 90 - height : 90} width={barWidth} height={height} rx="4"
              fill={item.expectancyR >= 0 ? 'var(--color-profit)' : 'var(--color-loss)'} opacity="0.86" />
            {index % stride === 0 && <text x={center} y="189" textAnchor="middle" fill="var(--color-muted)" fontSize="12">{item.label}</text>}
          </g>
        })}
      </svg>
    </ChartInspector>
  )
}

interface DistributionChartProps {
  bins: Array<{ fromInclusiveR: number; toExclusiveR: number | null; count: number }>
}

export function MfeDistributionChart({ bins }: DistributionChartProps) {
  const [measureRef, measured] = useElementWidth<HTMLDivElement>(760)
  const width = Math.max(240, measured)
  const inset = 16
  const slot = (width - inset * 2) / Math.max(1, bins.length)
  const stride = Math.max(1, Math.ceil(34 / slot))
  const barWidth = Math.min(96, slot * .75)
  const max = Math.max(1, ...bins.map(bin => bin.count))
  const inspect = (ratio: number): TooltipData => {
    const bin = bins[Math.min(bins.length - 1, Math.max(0, Math.floor(ratio * bins.length)))]
    const upper = bin?.toExclusiveR === null ? '∞' : (bin?.toExclusiveR ?? 0).toFixed(1)
    return {
      title: `MFE ${(bin?.fromInclusiveR ?? 0).toFixed(1)}–${upper}R`,
      rows: [{ label: 'Trades', value: String(bin?.count ?? 0) }],
    }
  }
  return (
    <ChartInspector count={bins.length} measureRef={measureRef} className="w-full" inspect={inspect}
      plot={{ left: inset / width, right: inset / width, top: 0, bottom: .12 }}>
      <svg viewBox={`0 0 ${width} 210`} className="block h-auto w-full" role="img" aria-label="Maximum favorable excursion distribution">
        <line x1={inset} x2={width - inset} y1="169" y2="169" stroke="var(--color-line-strong)" />
        {bins.map((bin, index) => {
          const center = inset + slot * (index + .5)
          const height = bin.count / max * 130
          return <g key={bin.fromInclusiveR}>
            <rect x={center - barWidth / 2} y={169 - height} width={barWidth} height={height} rx="4" fill="var(--color-active)" opacity="0.82" />
            {index % stride === 0 && <text x={center} y="190" textAnchor="middle" fill="var(--color-muted)" fontSize="12">{bin.fromInclusiveR.toFixed(1)}</text>}
          </g>
        })}
      </svg>
    </ChartInspector>
  )
}
