import { useMemo, type ReactElement } from 'react'
import { DEFAULT_CHART_TIMEZONE, formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { useUiStore } from '../../store/ui-store'
import { useHoverBar, type HoverBarStore } from '../../replay/hover-bar-store'
import './chart-hud.css'

const formatVolume = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function VolumeLegend({ store, top }: { store: HoverBarStore; top: number }) {
  const bar = useHoverBar(store)
  return <div className="chart-volume" style={{ top }} aria-label="Volume"><span>Vol</span> {bar?.volume === undefined ? '—' : formatVolume.format(bar.volume)}</div>
}

interface OhlcLegendProps {
  store: HoverBarStore
  precision: number
  textColor: string
  timezone?: ChartTimezone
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

export function OhlcLegend({ store, precision, textColor, timezone = DEFAULT_CHART_TIMEZONE, seconds = false }: OhlcLegendProps): ReactElement {
  const bar = useHoverBar(store)
  const hoveredAt = bar?.hovered ? bar.time : undefined
  const blind = useUiStore((state) => state.blindReplay)
  const time = useMemo(() => hoveredAt === undefined ? null : formatChartTime(hoveredAt, timezone, !blind, seconds), [blind, hoveredAt, timezone, seconds])
  if (!bar) return <div className="chart-ohlc" aria-label="OHLC unavailable" />
  const change = bar.close - bar.open
  const percent = bar.open === 0 ? null : change / bar.open * 100
  const sign = change >= 0 ? '+' : ''
  const onLightChart = isDarkText(textColor)
  const changeColor = change > 0 ? 'chart-rise' : change < 0 ? 'chart-fall' : ''
  return (
    <div className="chart-ohlc" data-light={onLightChart || undefined} data-default-color={textColor === '#a3a6af' || undefined} aria-label="OHLC values" style={{ color: textColor }}>
      <div className="chart-ohlc-line">
        {(['open', 'high', 'low', 'close'] as const).map(field => (
          <span key={field} className="chart-price"><span>{field[0].toUpperCase()}</span> <b>{bar[field].toFixed(precision)}</b></span>
        ))}
        <span className={'chart-change ' + changeColor}>{sign}{change.toFixed(precision)}</span>
        <span className={'chart-change ' + changeColor}>{percent === null ? '—' : '(' + sign + percent.toFixed(2) + '%)'}</span>
        {time && hoveredAt !== undefined
          ? <time className="chart-bar-time" dateTime={blind ? undefined : new Date(hoveredAt * 1000).toISOString()}>{time}</time>
          : <span className="chart-bar-time">latest</span>}
      </div>
    </div>
  )
}
