import { RotateCcw, X } from 'lucide-react'
import { useState } from 'react'
import { DEFAULT_CHART_APPEARANCE, type ChartAppearanceSettings } from '../../replay/chart-settings'
import type { ChartPaneSettings } from '../../replay/chart-settings-store'
import { settingsKeys, useSettingsFocus } from '../settings/settings-focus'
import { HexColorField } from '../ui/HexColorField'
import { useAppearance } from '../../store/appearance'
import { chartColors } from './display-settings'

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
    <div className="fixed inset-0 z-[135] flex items-center justify-end bg-[var(--ui-overlay)] sm:p-4"
      onContextMenu={event => event.stopPropagation()}
      onMouseDown={event => { if (event.target === event.currentTarget) onCancel() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="chart-settings-title" tabIndex={-1}
        onKeyDown={event => settingsKeys(event, onCancel)}
        className="flex max-h-full w-full max-w-[33rem] flex-col overflow-hidden border border-line-strong bg-surface-1 text-ink shadow-overlay outline-none sm:rounded-panel">
        <header className="flex min-h-(--ui-panel) shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
          <h2 id="chart-settings-title" className="text-ui-section font-semibold">Chart settings</h2>
          <span className="ml-auto text-ui-meta text-muted">Live preview</span>
          <button type="button" className="tool-button" onClick={onCancel} aria-label="Close chart settings"><X size={16} /></button>
        </header>
        <div className="min-h-0 overflow-y-auto px-4 pb-4 sm:px-5">
          <ChartAppearance value={draft.appearance} change={preview} />
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface-0 p-3">
          <button type="button" onClick={() => preview({ ...DEFAULT_CHART_APPEARANCE })} className="secondary-button"><RotateCcw size={14} />Reset</button>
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
const candles = [ ['upColor', 'Body up'], ['downColor', 'Body down'], ['wickUpColor', 'Wick up'], ['wickDownColor', 'Wick down'],
  ['borderUpColor', 'Border up'], ['borderDownColor', 'Border down'] ] as const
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
  const color = ([name, label]: typeof candles[number] | typeof canvas[number] | readonly ['lineColor', 'Line color']) => (
    <HexColorField key={name} label={label} value={colors[name]} onChange={hex => {
      if (hex === colors[name]) return
      // Editing one color must not switch the other from light to dark.
      if (name === 'backgroundColor' || name === 'textColor') {
        patch({ backgroundColor: colors.backgroundColor, textColor: colors.textColor,
          horizontalGridColor: colors.horizontalGridColor, verticalGridColor: colors.verticalGridColor, [name]: hex })
      } else patch({ [name]: hex })
    }} />
  )
  const toggle = (name: 'showVolume' | 'showGrid' | 'borderVisible', label: string) => (
    <label className="flex min-h-(--ui-button) items-center gap-2 text-ui-table text-muted">
      <input type="checkbox" className="size-4 accent-active" checked={value[name]} onChange={event => patch({ [name]: event.target.checked })} />{label}
    </label>
  )
  return <div className="divide-y divide-line">
    <div className="flex flex-wrap items-center justify-between gap-2 py-4">
      <label className="flex items-center gap-3 text-ui-control font-medium">Chart type
        <select className="field-input" aria-label="Chart type" value={value.chartType} onChange={event => {
          const chartType = event.target.value
          if (chartType === 'candles' || chartType === 'line') patch({ chartType })
        }}><option value="candles">Candles</option><option value="line">Line</option></select>
      </label>
      <button type="button" className="secondary-button" onClick={() => patch(trueVisionDark)}>Use TrueVision dark colors</button>
    </div>
    <section className="py-3">
      <div className="mb-2 flex min-h-(--ui-button) items-center justify-between gap-2">
        <h3 className="text-ui-control font-semibold">{value.chartType === 'line' ? 'Line' : 'Candles'}</h3>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {value.chartType === 'candles' && toggle('borderVisible', 'Show border')}
          <button type="button" className="secondary-button" onClick={() => reset(value.chartType === 'line'
            ? ['lineColor'] : [...candles.map(([key]) => key), 'borderVisible'])}>
            {value.chartType === 'line' ? 'Reset line' : 'Reset candles'}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3 sm:grid-cols-2">
        {value.chartType === 'line' ? color(['lineColor', 'Line color']) : candles.map(color)}
      </div>
    </section>
    <section className="pt-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-4">
        <h3 className="mr-auto text-ui-control font-semibold">Canvas</h3>
        {toggle('showGrid', 'Show grid')}{toggle('showVolume', 'Show volume')}
        <button type="button" className="secondary-button" onClick={() => reset([...canvas.map(([key]) => key), 'showGrid', 'showVolume'])}>Reset canvas</button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3 sm:grid-cols-2">{canvas.map(color)}</div>
      <p className="mt-3 text-ui-meta text-muted">Reset to follow Theme Studio. Grid opacity: {prefs.gridOpacity}%.</p>
    </section>
  </div>
}
