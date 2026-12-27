import type { CSSProperties } from 'react'
import { Check } from 'lucide-react'
import { interfaceScheme, themeLabels, themeNames, type Appearance } from '../../store/appearance'

const closes = [64, 60, 70, 61, 49, 44, 51, 42, 29, 34, 26, 33, 46, 41, 53, 50, 44, 33, 36, 25, 18, 29, 26, 19]
const candles = closes.map((close, i) => {
  const open = closes[i - 1] ?? 72
  const top = Math.min(open, close)
  const bottom = Math.max(open, close)
  return { x: i * 12 + 6, top, bottom, up: close < open, high: top - (3 + (i * 3) % 7), low: bottom + (3 + (i * 5) % 9) }
})

function Candles({ prefs }: { prefs: Appearance }) {
  const dash = { dashed: '6 4', solid: 'none', dotted: '1 3' }[prefs.crosshairStyle]
  return <svg className="size-full" viewBox="0 0 288 90" preserveAspectRatio="none" aria-hidden="true">
    <path d="M48 0v90M96 0v90M144 0v90M192 0v90M240 0v90" stroke="var(--color-chart-grid-x)" vectorEffect="non-scaling-stroke" />
    <path d="M0 15h288M0 45h288M0 75h288" stroke="var(--color-chart-grid-y)" vectorEffect="non-scaling-stroke" />
    {candles.map(({ x, up, high, low, top, bottom }) => {
      const color = up ? prefs.candleUp : prefs.candleDown
      return <g key={x}>
        <path d={`M${x} ${high}V${low}`} stroke={color} vectorEffect="non-scaling-stroke" />
        <rect x={x - 3.5} y={top} width="7" height={bottom - top} fill={color} />
      </g>
    })}
    <path d="M150 0v90M0 30h288" stroke="currentColor" strokeDasharray={dash} strokeWidth={prefs.crosshairWidth} vectorEffect="non-scaling-stroke" />
  </svg>
}

interface PickerProps {
  prefs: Appearance
  change: (theme: Appearance['theme']) => void
}

export function ThemePicker({ prefs, change }: PickerProps) {
  return <div className="theme-options" role="radiogroup" aria-label="UI theme">
    {themeNames.map(theme => (
      <label key={theme} className="theme-option">
        <input type="radio" name="ui-theme" value={theme} checked={prefs.theme === theme}
          onChange={() => change(theme)} />
        <span className="theme-mini" aria-hidden="true" data-theme={theme}
          data-scheme={interfaceScheme(theme, prefs.customSurface)} data-border-contrast={prefs.borderContrast}
          style={prefs.accent === 'auto' ? undefined : { '--theme-accent': prefs.accent } as CSSProperties}>
          <span className="theme-mini-sidebar"><i /><i /><i /></span>
          <span className="theme-mini-form">
            <i className="theme-mini-title" />
            <i className="theme-mini-input" />
            <span className="theme-mini-actions"><i /><i /></span>
          </span>
        </span>
        <span className="theme-name">{themeLabels[theme]}{prefs.theme === theme && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}</span>
      </label>
    ))}
  </div>
}

export function ChartPreview({ prefs }: { prefs: Appearance }) {
  return <div role="img" aria-label="Live preview of chart defaults" className="theme-preview">
    <div className="theme-plot">
      <span className="theme-symbol">NQ · 5m</span>
      <Candles prefs={prefs} />
    </div>
    <div className="theme-axis">
      <span>18,260</span>
      <span>18,230</span>
      <span>18,200</span>
      <span className="theme-price">18,245</span>
    </div>
  </div>
}
