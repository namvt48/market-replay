import { useState, type ReactNode } from 'react'
import { Check, Link2, RotateCcw } from 'lucide-react'
import { normalizeHexColor } from '../../replay/drawing-appearance'
import { appearanceDefaults, themeLabels, themeNames, useAppearance, type Appearance } from '../../store/appearance'
import { handleTabKeys } from '../analytics/tab-keys'
import { HexColorField } from '../ui/HexColorField'
import { ChartPreview, ThemePicker } from './ThemePreview'
import './theme-studio.css'

const tabs = ['Theme', 'Chart defaults', 'Type & layout'] as const
const themes = themeNames.map(name => [name, themeLabels[name]] as const)
const chartFonts = [['mono', 'JetBrains Mono'], ['inter', 'Inter'], ['system', 'System']] as const
const accents = [
  ['Default', 'auto'], ['Indigo', '#5856d6'], ['Violet', '#8946cc'],
  ['Teal', '#087f79'], ['Orange', '#d86722'], ['Rose', '#c73a6b'],
] as const

type Save = (patch: Partial<Appearance>) => void
interface EditorProps { prefs: Appearance; save: Save }

interface GroupProps extends EditorProps {
  title: string
  fields: (keyof Appearance)[]
  detail?: ReactNode
  children: ReactNode
}

function Group({ title, fields, prefs, save, detail, children }: GroupProps) {
  const changed = fields.some(key => prefs[key] !== appearanceDefaults[key])
  return <section className="theme-group">
    <div className="theme-group-title">
      <h3>{title}</h3>
      {detail}
      {changed && <button type="button" className="settings-reset" aria-label={'Reset ' + title.toLowerCase()}
        onClick={() => save(Object.fromEntries(fields.map(key => [key, appearanceDefaults[key]])))}>
        <RotateCcw size={13} aria-hidden="true" />Reset
      </button>}
    </div>
    {children}
  </section>
}

interface ChoiceProps<K extends keyof Appearance> extends EditorProps {
  label: string
  name: K
  options: readonly (readonly [Appearance[K], string])[]
  segmented?: boolean
}

function Choice<K extends keyof Appearance>({ label, name, options, segmented, prefs, save }: ChoiceProps<K>) {
  if (segmented) return <fieldset className="field-label min-w-0">
    <legend>{label}</legend>
    <div className="theme-segments">
      {options.map(([key, text]) => <label key={key}>
        <input type="radio" name={name} value={key} checked={prefs[name] === key} onChange={() => save({ [name]: key })} />
        {text}
      </label>)}
    </div>
  </fieldset>
  return <label className="field-label min-w-0">{label}
    <select aria-label={label} className="field-input min-w-0" value={prefs[name]} onChange={e => {
      const selected = options.find(([value]) => String(value) === e.currentTarget.value)
      if (selected) save({ [name]: selected[0] })
    }}>
      {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>
}

function PaletteControls({ prefs, save }: EditorProps) {
  const auto = normalizeHexColor(getComputedStyle(document.documentElement).getPropertyValue('--theme-accent').trim(), '#295edc')
  const accent = prefs.accent === 'auto' ? auto : prefs.accent
  return <>
    <Group title="Interface theme" fields={['theme']} prefs={prefs} save={save}
      detail={prefs.chartTheme !== 'auto' && <div className="theme-override">
        Chart uses {themeLabels[prefs.chartTheme]}
        <button type="button" className="settings-reset" onClick={() => save({ chartTheme: 'auto' })}>
          <Link2 size={14} aria-hidden="true" />Match UI
        </button>
      </div>}>
      <ThemePicker prefs={prefs} change={theme => save({ theme })} />
      {prefs.theme === 'custom' && <div className="theme-surface">
        <HexColorField label="Panel color" value={prefs.customSurface} onChange={customSurface => save({ customSurface })} />
        {prefs.customSurface !== appearanceDefaults.customSurface &&
          <button type="button" className="settings-reset" aria-label="Reset custom surface"
            onClick={() => save({ customSurface: appearanceDefaults.customSurface })}>
            <RotateCcw size={13} aria-hidden="true" />Reset
          </button>}
      </div>}
    </Group>
    <Group title="Accent and borders" fields={['accent', 'borderContrast']} prefs={prefs} save={save}>
      <div className="theme-fields theme-palette">
        <fieldset className="field-label">
          <legend>Accent presets</legend>
          <div className="theme-accents">
            {accents.map(([label, color]) => <label key={color} title={label}
              style={{ backgroundColor: color === 'auto' ? auto : color }}>
              <input type="radio" name="accent" aria-label={label} value={color} checked={prefs.accent === color}
                onChange={() => save({ accent: color })} />
              {prefs.accent === color && <Check size={15} strokeWidth={3} aria-hidden="true" />}
            </label>)}
          </div>
        </fieldset>
        <HexColorField label="Accent color" value={accent} onChange={color => { if (color !== accent) save({ accent: color }) }} />
        <Choice label="Border contrast" name="borderContrast" segmented options={[['soft', 'Soft'], ['standard', 'Standard'], ['strong', 'Strong']]} prefs={prefs} save={save} />
      </div>
    </Group>
  </>
}

function ChartControls({ prefs, save }: EditorProps) {
  const custom = prefs.chartTheme === 'custom' || (prefs.chartTheme === 'auto' && prefs.theme === 'custom')
  return <>
    <ChartPreview prefs={prefs} />
    <Group title="Chart colors" fields={['chartTheme', 'candleUp', 'candleDown']} prefs={prefs} save={save}>
      <div className="theme-fields">
        <Choice label="Chart theme" name="chartTheme" options={[[ 'auto', 'Match UI' ], ...themes]} prefs={prefs} save={save} />
        <HexColorField label="Up candle" value={prefs.candleUp} onChange={candleUp => save({ candleUp })} />
        <HexColorField label="Down candle" value={prefs.candleDown} onChange={candleDown => save({ candleDown })} />
      </div>
    </Group>
    {custom && <Group title="Custom canvas" fields={['customBackground', 'customGrid']} prefs={prefs} save={save}>
      <div className="theme-fields">
        <HexColorField label="Chart background" value={prefs.customBackground} onChange={customBackground => save({ customBackground })} />
        <HexColorField label="Grid color" value={prefs.customGrid} onChange={customGrid => save({ customGrid })} />
      </div>
    </Group>}
    <Group title="Grid and crosshair" fields={['gridOpacity', 'crosshairStyle', 'crosshairWidth']} prefs={prefs} save={save}>
      <div className="theme-fields theme-grid-controls">
        <label className="field-label">Grid opacity
          <span className="flex h-(--ui-input) items-center gap-2">
            <input type="range" aria-label="Grid opacity" className="min-w-0 flex-1" min={0} max={100} value={prefs.gridOpacity}
              onChange={e => save({ gridOpacity: e.currentTarget.valueAsNumber })} />
            <span className="w-12 text-right font-mono text-ui-table text-ink">{prefs.gridOpacity}%</span>
          </span>
        </label>
        <Choice label="Crosshair style" name="crosshairStyle" segmented options={[[ 'dashed', 'Dashed' ], [ 'solid', 'Solid' ], [ 'dotted', 'Dotted' ]]} prefs={prefs} save={save} />
        <Choice label="Crosshair width" name="crosshairWidth" segmented options={[[1, '1 px'], [2, '2 px']]} prefs={prefs} save={save} />
      </div>
    </Group>
    <p className="theme-note">Colors set on an individual chart take priority.</p>
  </>
}

function LayoutControls({ prefs, save }: EditorProps) {
  return <>
    <Group title="Workspace" fields={['scale', 'density']} prefs={prefs} save={save}>
      <div className="theme-fields">
        <Choice label="UI scale" name="scale" segmented options={[[90, '90%'], [100, '100%'], [110, '110%'], [125, '125%']]} prefs={prefs} save={save} />
        <Choice label="Density" name="density" options={[[ 'auto', 'Auto' ], [ 'compact', 'Compact' ], [ 'standard', 'Standard' ], [ 'comfortable', 'Comfortable' ]]} prefs={prefs} save={save} />
      </div>
    </Group>
    <Group title="Interface typography" fields={['font', 'weight', 'timeframeStyle']} prefs={prefs} save={save}>
      <div className="theme-fields">
        <Choice label="Interface font" name="font" options={[[ 'inter', 'Inter' ], [ 'system', 'System' ]]} prefs={prefs} save={save} />
        <Choice label="Font weight" name="weight" options={[[ 'regular', 'Regular' ], [ 'medium', 'Medium' ], [ 'semibold', 'Semibold' ]]} prefs={prefs} save={save} />
        <Choice label="Timeframe style" name="timeframeStyle" options={[[ 'trader', 'Trader' ], [ 'segmented', 'Segmented' ], [ 'minimal', 'Minimal' ]]} prefs={prefs} save={save} />
      </div>
    </Group>
    <Group title="Chart typography" fields={['chartFont', 'priceFont']} prefs={prefs} save={save}>
      <div className="theme-fields">
        <Choice label="Chart font" name="chartFont" options={chartFonts} prefs={prefs} save={save} />
        <Choice label="Price axis font" name="priceFont" options={chartFonts} prefs={prefs} save={save} />
      </div>
      <div className="theme-type-sample" role="img" aria-label="Chart and price axis font preview">
        <span>NQ · 5m</span>
        <span className="theme-sample-range">H 18,247.25&nbsp; L 18,236.50</span>
        <span className="theme-sample-price">18,245.00</span>
      </div>
    </Group>
  </>
}

export function ThemeStudio() {
  const prefs = useAppearance()
  const [tab, setTab] = useState<typeof tabs[number]>('Theme')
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
  const message = status === 'error' ? 'Could not save. Check browser storage.' : status === 'saved' ? 'Saved on this device' : 'Saved automatically'
  const Controls = tab === 'Theme' ? PaletteControls : tab === 'Chart defaults' ? ChartControls : LayoutControls
  return <section className="theme-studio">
    <div className="theme-heading">
      <h2>Appearance</h2>
      <span role="status" className={status === 'error' ? 'text-loss-bright' : 'text-muted'}>
        {status === 'saved' && <Check size={15} aria-hidden="true" />}{message}
      </span>
    </div>
    <div role="tablist" aria-label="Appearance settings" onKeyDown={handleTabKeys} className="theme-tabs">
      {tabs.map((label, index) => <button type="button" role="tab" key={label} id={'appearance-tab-' + index}
        aria-selected={tab === label} tabIndex={tab === label ? 0 : -1} aria-controls="appearance-panel" onClick={() => setTab(label)}>
        {label}
      </button>)}
    </div>
    <div id="appearance-panel" role="tabpanel" aria-labelledby={'appearance-tab-' + tabs.indexOf(tab)}>
      <Controls prefs={prefs} save={save} />
    </div>
  </section>
}
