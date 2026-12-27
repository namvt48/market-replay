import { useMemo, type ReactElement } from 'react'
import { DEFAULT_CHART_TIMEZONE, formatChartTime, timezoneLabel, type ChartTimezone } from '../../replay/chart-timezone'
import { useUiStore } from '../../store/ui-store'
import { useHoverBar, type HoverBarStore } from '../../replay/hover-bar-store'
import './chart-hud.css'

const formatVolume = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function VolumeLegend({ store, top }: { store: HoverBarStore; top: number }) {
  const bar = useHoverBar(store)
  return <div className="chart-volume" style={{ top: `calc(var(--chart-header-space, 0px) + ${top}px)` }} aria-label="Volume"><span>Vol</span> {bar?.volume === undefined ? '—' : formatVolume.format(bar.volume)}</div>
}

interface OhlcLegendProps {
  store: HoverBarStore
  precision: number
  textColor: string
  timezone?: ChartTimezone
  compact?: boolean
  seconds?: boolean
}

function isDarkText(color: string): boolean {
  const hex = color.trim()
  if (!hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) return false
  const full = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex
  const r = parseInt(full.slice(1, 3), 16)
  const g = parseInt(full.slice(3, 5), 16)
  const b = parseInt(full.slice(5, 7), 16)
  return (0.299 * r + 0.587 * g + 0.114 * b) < 128
}

export function OhlcLegend({ store, precision, textColor, timezone = DEFAULT_CHART_TIMEZONE, seconds = false, compact = false }: OhlcLegendProps): ReactElement {
  const bar = useHoverBar(store)
  const timestamp = bar?.time
  const blind = useUiStore((state) => state.blindReplay)
  const time = useMemo(() => timestamp === undefined ? null : formatChartTime(timestamp, timezone, !blind, seconds), [blind, timestamp, timezone, seconds])
  if (!bar) return <div className="chart-ohlc" aria-label="OHLC unavailable" />
  const change = bar.close - bar.open
  const percent = bar.open === 0 ? null : change / bar.open * 100
  const sign = change >= 0 ? '+' : ''
  // Preserve the direction of a one-tick move even on a high-priced contract.
  const percentText = percent !== null && percent !== 0 && Math.abs(percent) < 0.005
    ? percent.toPrecision(2) : percent?.toFixed(2)
  const onLightChart = isDarkText(textColor)
  const changeColor = change > 0 ? 'chart-rise' : change < 0 ? 'chart-fall' : ''
  return (
    <div className="chart-ohlc" data-light={onLightChart || undefined} data-default-color={textColor === '#a3a6af' || undefined} aria-label="OHLC values" style={{ color: textColor }}>
      <div className="chart-ohlc-line">
        {(['open', 'high', 'low', 'close'] as const).map(field => (
          <span key={field} className="chart-price"><span>{field[0].toUpperCase()}</span> <b>{bar[field].toFixed(precision)}</b></span>
        ))}
        <span className={'chart-change ' + changeColor}>{sign}{change.toFixed(precision)}</span>
        <span className={'chart-change ' + changeColor}>{percent === null ? '—' : '(' + sign + percentText + '%)'}</span>
        <span className="chart-bar-time">
          {!compact && !bar.hovered && <span>latest</span>}
          <time dateTime={blind ? undefined : new Date(bar.time * 1000).toISOString()}>{time} {timezoneLabel(timezone)}</time>
        </span>
      </div>
    </div>
  )
}
