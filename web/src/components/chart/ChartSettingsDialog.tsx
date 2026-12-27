import { ArrowDown, ArrowUp, Moon, RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { DEFAULT_CHART_APPEARANCE, type ChartAppearanceSettings } from '../../replay/chart-settings'
import type { ChartPaneSettings } from '../../replay/chart-settings-store'
import { settingsKeys, useSettingsFocus } from '../settings/settings-focus'
import { HexColorField } from '../ui/HexColorField'
import { useAppearance } from '../../store/appearance'
import { chartColors } from './display-settings'
import './chart-settings.css'

interface ChartSettingsDialogProps {
  value: ChartPaneSettings
  onPreview: (value: ChartPaneSettings) => void
  onApply: (value: ChartPaneSettings) => void
  onCancel: () => void
}

export function ChartSettingsDialog({ value, onPreview, onApply, onCancel }: ChartSettingsDialogProps) {
  const [draft, setDraft] = useState(value)
  const ref = useSettingsFocus()
  const preview = (appearance: ChartAppearanceSettings) => {
    const next = { ...value, appearance }
    setDraft(next)
    onPreview(next)
  }
  return (
    <div className="fixed inset-0 z-[135] flex items-center justify-end bg-black/20 sm:p-4"
      onContextMenu={event => event.stopPropagation()}
      onMouseDown={event => { if (event.target === event.currentTarget) onCancel() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="chart-settings-title" tabIndex={-1}
        onKeyDown={event => settingsKeys(event, onCancel)}
        className="chart-settings-window flex max-h-full w-full max-w-[32rem] flex-col overflow-hidden border border-line-strong bg-surface-1 text-ink shadow-overlay outline-none sm:rounded-xl">
        <header className="flex min-h-(--ui-panel) shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
          <h2 id="chart-settings-title" className="text-ui-section font-semibold">Chart settings</h2>
          <span className="ml-auto text-ui-meta text-muted">Live preview</span>
          <button type="button" className="tool-button" onClick={onCancel} aria-label="Close chart settings"><X size={16} /></button>
        </header>
        <div className="min-h-0 overflow-y-auto px-4 pb-4 sm:px-5">
          <ChartAppearance value={draft.appearance} change={preview} />
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface-0 p-3">
          <button type="button" onClick={() => preview({ ...DEFAULT_CHART_APPEARANCE })} className="settings-reset"><RotateCcw size={14} />Reset</button>
          <div className="flex gap-2"><button type="button" onClick={onCancel} className="secondary-button">Cancel</button>
            <button type="button" onClick={() => onApply(draft)} className="primary-button">Apply</button>
          </div>
        </footer>
      </div>
    </div>
  )
}

const trueVisionDark = {
  backgroundColor: '#161616', textColor: '#898989', verticalGridColor: '#1f1f1f', horizontalGridColor: '#1f1f1f', showGrid: true,
  upColor: '#22ab94', wickUpColor: '#22ab94', borderUpColor: '#22ab94', downColor: '#f23645', wickDownColor: '#f23645', borderDownColor: '#f23645', borderVisible: true,
}
const candles = [
  { part: 'Body', up: 'upColor', down: 'downColor' },
  { part: 'Wick', up: 'wickUpColor', down: 'wickDownColor' },
  { part: 'Border', up: 'borderUpColor', down: 'borderDownColor' },
] as const
const canvas = [ ['backgroundColor', 'Background'], ['textColor', 'Price & time text'], ['verticalGridColor', 'Vertical grid'], ['horizontalGridColor', 'Horizontal grid'] ] as const

interface AppearanceProps {
  value: ChartAppearanceSettings
  change: (value: ChartAppearanceSettings) => void
}

export function ChartAppearance({ value, change }: AppearanceProps) {
  const patch = (changes: Partial<ChartAppearanceSettings>) => change({ ...value, ...changes })
  const prefs = useAppearance()
  const colors = chartColors(value, prefs)
  const reset = (keys: readonly (keyof ChartAppearanceSettings)[]) => {
    patch(Object.fromEntries(keys.map(key => [key, DEFAULT_CHART_APPEARANCE[key]])))
  }
  const line = value.chartType === 'line'
  const color = (name: typeof candles[number]['up' | 'down'] | typeof canvas[number][0] | 'lineColor', label: string) => (
    <HexColorField key={name} label={label} value={colors[name]} onChange={hex => {
      if (hex === colors[name]) return
      // Editing one color must not switch the other from light to dark.
      if (name === 'backgroundColor' || name === 'textColor') {
        patch({ backgroundColor: colors.backgroundColor, textColor: colors.textColor,
          horizontalGridColor: colors.horizontalGridColor, verticalGridColor: colors.verticalGridColor, [name]: hex })
      } else patch({ [name]: hex })
    }} />
  )
  const toggle = (name: 'showVolume' | 'showGrid' | 'borderVisible' | 'hollow', label: string) => (
    <label className="flex min-h-(--ui-button) cursor-pointer items-center gap-2 text-ui-table text-muted hover:text-ink">
      <input type="checkbox" className="size-4 accent-active" checked={value[name] ?? false} onChange={event => patch({ [name]: event.target.checked })} />{label}
    </label>
  )
  return <div className="chart-appearance">
    <div className="flex flex-wrap items-center justify-between gap-2 py-4">
      <label className="flex items-center gap-3 text-ui-control font-medium">Chart type
        <select className="field-input" aria-label="Chart type" value={value.chartType} onChange={event => {
          const chartType = event.target.value
          if (chartType === 'candles' || chartType === 'line') patch({ chartType })
        }}><option value="candles">Candles</option><option value="line">Line</option></select>
      </label>
      <button type="button" className="secondary-button" onClick={() => patch(trueVisionDark)} aria-label="Use TrueVision dark colors">
        <Moon size={14} />TrueVision dark
      </button>
    </div>
    <div className="chart-color-groups">
      <section>
        <div className="chart-color-heading">
          <h3>{line ? 'Line' : 'Candles'}</h3>
          <button type="button" className="settings-reset" aria-label={line ? 'Reset line' : 'Reset candles'}
            onClick={() => reset(line ? ['lineColor'] : [...candles.flatMap(row => [row.up, row.down]), 'borderVisible', 'hollow'])}>
            <RotateCcw size={13} />Reset
          </button>
        </div>
        {line ? <div className="chart-canvas-colors">{color('lineColor', 'Line color')}</div> : <>
          <div className="chart-candle-colors">
            <div className="chart-directions" aria-hidden="true">
              <span><ArrowUp size={14} />Up</span>
              <span><ArrowDown size={14} />Down</span>
            </div>
            {candles.map(({ part, up, down }) => <div key={part}>
              <span aria-hidden="true">{part}</span>
              {color(up, part + ' up')}
              {color(down, part + ' down')}
            </div>)}
          </div>
          {toggle('borderVisible', 'Show border')}
          {toggle('hollow', 'Hollow candles')}
        </>}
      </section>
      <section>
        <div className="chart-color-heading">
          <h3>Canvas</h3>
          <button type="button" className="settings-reset" aria-label="Reset canvas"
            onClick={() => reset([...canvas.map(([key]) => key), 'showGrid', 'showVolume'])}>
            <RotateCcw size={13} />Reset
          </button>
        </div>
        <div className="chart-canvas-colors">{canvas.map(([key, label]) => color(key, label))}</div>
        <div className="flex flex-wrap gap-x-5">
          {toggle('showGrid', 'Show grid')}{toggle('showVolume', 'Show volume')}
        </div>
      </section>
    </div>
    <p className="mt-2 text-ui-table text-muted">Reset colors to use Appearance defaults. Grid opacity is {prefs.gridOpacity}%.</p>
  </div>
}
