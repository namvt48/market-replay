import { useState, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { appearanceDefaults, themeNames, useAppearance, type Appearance } from '../../store/appearance'
import { HexColorField } from '../ui/HexColorField'
import { normalizeHexColor } from '../../replay/drawing-appearance'

const themeLabels: Record<Appearance['theme'], string> = {
  graphite: 'Graphite', midnight: 'Midnight', carbon: 'Carbon', slate: 'Slate', light: 'Light',
  paper: 'Paper', 'high-contrast': 'High Contrast', custom: 'Custom',
}
const themes = themeNames.map(name => [name, themeLabels[name]] as const)
const chartFonts = [['mono', 'JetBrains Mono'], ['inter', 'Inter'], ['system', 'System']] as const
const sample = [54, 58, 42, 37, 50, 41, 26, 28, 35, 19, 24, 36, 30, 21, 13, 19]

interface PreviewProps { prefs: Appearance; message: string; failed: boolean }

function Preview({ prefs, message, failed }: PreviewProps) {
  const dash = { dashed: '6 4', solid: 'none', dotted: '1 3' }[prefs.crosshairStyle]
  return <div className="theme-preview border-b border-line bg-surface-1 pb-3 pt-2">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
      <h3 className="text-ui-title font-semibold">Theme Studio</h3>
      <span role="status" className={failed ? 'text-ui-meta text-loss-bright' : 'text-ui-meta text-muted'}>{message}</span>
    </div>
    <div role="img" aria-label="Live preview of chart defaults" className="flex items-stretch overflow-hidden rounded-control border border-line-strong bg-chart text-[color:var(--color-chart-text)]">
      <div className="flex shrink-0 flex-col justify-center gap-2 border-r border-line bg-surface-0 px-3 text-ui-table text-ink">
        <span>Live preview</span>
        <span className="flex items-center gap-2">NQ <span className="rounded-control bg-active px-2 py-1 font-medium text-on-active">5m</span></span>
      </div>
      <div className="relative h-24 min-w-0 flex-1">
        <svg className="size-full" viewBox="0 0 256 72" preserveAspectRatio="none" aria-hidden="true">
          <path d="M32 0v72M64 0v72M96 0v72M128 0v72M160 0v72M192 0v72M224 0v72" stroke="var(--color-chart-grid-x)" vectorEffect="non-scaling-stroke" />
          <path d="M0 18h256M0 36h256M0 54h256" stroke="var(--color-chart-grid-y)" vectorEffect="non-scaling-stroke" />
          {sample.map((close, i) => {
            const open = sample[i - 1] ?? 62
            const y = Math.min(open, close)
            const height = Math.abs(open - close)
            const color = close < open ? prefs.candleUp : prefs.candleDown
            return <g key={i} transform={`translate(${i * 16 + 8} 0)`}>
              <path d={`M0 ${y - 6}v${height + 11}`} stroke={color} vectorEffect="non-scaling-stroke" />
              <rect x="-4" y={y} width="8" height={height} fill={color} />
            </g>
          })}
          <path d="M184 0v72M0 42h256" stroke="currentColor" strokeDasharray={dash} strokeWidth={prefs.crosshairWidth} vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="absolute left-2 top-1 bg-chart px-1 text-ui-table" style={{ fontFamily: 'var(--chart-font-family)' }}>C 18,250</span>
      </div>
      <div className="flex flex-col justify-evenly border-l border-[var(--color-chart-grid-x)] px-2 text-ui-table" style={{ fontFamily: 'var(--price-font-family)' }}>
        <span>18,260</span><span>18,250</span><span>18,240</span>
      </div>
    </div>
  </div>
}

type Save = (patch: Partial<Appearance>) => void
interface GroupProps { title: string; keys: (keyof Appearance)[]; save: Save; children: ReactNode }

function Group({ title, keys, save, children }: GroupProps) {
  return <section className="border-b border-line py-4">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-ui-body font-semibold">{title}</h3>
      <button type="button" className="secondary-button" aria-label={`Reset ${title.toLowerCase()}`}
        onClick={() => save(Object.fromEntries(keys.map(key => [key, appearanceDefaults[key]])))}>
        <RotateCcw size={14} />Reset
      </button>
    </div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] items-start gap-3">{children}</div>
  </section>
}

interface EditorProps { prefs: Appearance; save: Save }

function PaletteControls({ prefs, save }: EditorProps) {
  const customChart = prefs.chartTheme === 'custom' || (prefs.chartTheme === 'auto' && prefs.theme === 'custom')
  const accent = prefs.accent === 'auto'
    ? normalizeHexColor(getComputedStyle(document.documentElement).getPropertyValue('--color-active').trim(), '#285bd7')
    : prefs.accent
  return <>
    <Group title="Themes" keys={['theme', 'chartTheme']} save={save}>
      <Choice label="UI theme" name="theme" options={themes} prefs={prefs} save={save} />
      <Choice label="Chart theme" name="chartTheme" options={[[ 'auto', 'Match UI' ], ...themes]} prefs={prefs} save={save} />
    </Group>
    {(customChart || prefs.theme === 'custom') && <Group title="Custom colors" save={save}
      keys={[...(prefs.theme === 'custom' ? ['customSurface' as const] : []), ...(customChart ? ['customBackground', 'customGrid'] as const : [])]}>
      {prefs.theme === 'custom' && <HexColorField label="Panel color" value={prefs.customSurface} onChange={customSurface => save({ customSurface })} />}
      {customChart && <>
        <HexColorField label="Chart background" value={prefs.customBackground} onChange={customBackground => save({ customBackground })} />
        <HexColorField label="Grid color" value={prefs.customGrid} onChange={customGrid => save({ customGrid })} />
      </>}
    </Group>}
    <Group title="Accent and borders" keys={['accent', 'borderContrast']} save={save}>
      <HexColorField label="Accent color" value={accent} onChange={color => { if (color !== accent) save({ accent: color }) }} />
      <Choice label="Border contrast" name="borderContrast" options={[['soft', 'Soft'], ['standard', 'Standard'], ['strong', 'Strong']]} prefs={prefs} save={save} />
    </Group>
    <Group title="Candles" keys={['candleUp', 'candleDown']} save={save}>
      <HexColorField label="Up candle" value={prefs.candleUp} onChange={candleUp => save({ candleUp })} />
      <HexColorField label="Down candle" value={prefs.candleDown} onChange={candleDown => save({ candleDown })} />
    </Group>
  </>
}

interface ChoiceProps<K extends keyof Appearance> extends EditorProps {
  label: string
  name: K
  options: readonly (readonly [Appearance[K], string])[]
}

function Choice<K extends keyof Appearance>({ label, name, options, prefs, save }: ChoiceProps<K>) {
  return <label className="field-label">{label}
    <select aria-label={label} className="field-input min-w-0" value={prefs[name]} onChange={e => {
      const selected = options.find(([value]) => String(value) === e.currentTarget.value)
      if (selected) save({ [name]: selected[0] })
    }}>
      {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>
}

function ChartControls({ prefs, save }: EditorProps) {
  return <>
    <Group title="Grid and crosshair" keys={['gridOpacity', 'crosshairStyle', 'crosshairWidth']} save={save}>
      <label className="field-label">Grid opacity
        <span className="flex h-(--ui-input) items-center gap-2">
          <input type="range" aria-label="Grid opacity" className="min-w-0 flex-1" min={0} max={100} value={prefs.gridOpacity}
            onChange={e => save({ gridOpacity: e.currentTarget.valueAsNumber })} />
          <span className="w-12 text-right font-mono text-ui-table text-ink">{prefs.gridOpacity}%</span>
        </span>
      </label>
      <Choice label="Crosshair style" name="crosshairStyle" options={[[ 'dashed', 'Dashed' ], [ 'solid', 'Solid' ], [ 'dotted', 'Dotted' ]]} prefs={prefs} save={save} />
      <Choice label="Crosshair width" name="crosshairWidth" options={[[1, '1 px'], [2, '2 px']]} prefs={prefs} save={save} />
    </Group>
    <Group title="Chart typography" keys={['chartFont', 'priceFont']} save={save}>
      <Choice label="Chart font" name="chartFont" options={chartFonts} prefs={prefs} save={save} />
      <Choice label="Price axis font" name="priceFont" options={chartFonts} prefs={prefs} save={save} />
    </Group>
    <Group title="Interface typography" keys={['font', 'weight', 'timeframeStyle']} save={save}>
      <Choice label="Interface font" name="font" options={[[ 'inter', 'Inter' ], [ 'system', 'System' ]]} prefs={prefs} save={save} />
      <Choice label="Font weight" name="weight" options={[[ 'regular', 'Regular' ], [ 'medium', 'Medium' ], [ 'semibold', 'Semibold' ]]} prefs={prefs} save={save} />
      <Choice label="Timeframe style" name="timeframeStyle" options={[[ 'trader', 'Trader' ], [ 'segmented', 'Segmented' ], [ 'minimal', 'Minimal' ]]} prefs={prefs} save={save} />
    </Group>
    <Group title="Sizing" keys={['scale', 'density']} save={save}>
      <Choice label="UI scale" name="scale" options={[[90, '90%'], [100, '100%'], [110, '110%'], [125, '125%']]} prefs={prefs} save={save} />
      <Choice label="Density" name="density" options={[[ 'auto', 'Auto' ], [ 'compact', 'Compact' ], [ 'standard', 'Standard' ], [ 'comfortable', 'Comfortable' ]]} prefs={prefs} save={save} />
    </Group>
  </>
}

export function ThemeStudio() {
  const prefs = useAppearance()
  const [status, report] = useState<'idle' | 'saved' | 'error'>('idle')
  const save: Save = patch => {
    if (Object.entries(patch).every(([key, value]) => prefs[key as keyof Appearance] === value)) return
    try {
      prefs.update(patch)
      report('saved')
    } catch {
      report('error')
    }
  }
  const message = status === 'error' ? 'Not saved. Check browser storage.' : status === 'saved' ? 'Saved on this device' : ''
  return <div className="theme-studio">
    <Preview prefs={prefs} message={message} failed={status === 'error'} />
    <PaletteControls prefs={prefs} save={save} />
    <ChartControls prefs={prefs} save={save} />
  </div>
}
