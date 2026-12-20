import { RotateCcw } from 'lucide-react'
import { useCallback, useState } from 'react'
import type { IndicatorInputDescriptor, IndicatorInputValue } from '../../api/types'
import { asHex, fromHex } from './study-palette'
import { StudyColorPicker } from './StudyColorPicker'

interface Props {
  descriptor: IndicatorInputDescriptor
  value: IndicatorInputValue
  onChange: (value: IndicatorInputValue) => void
}
function ColorField({ descriptor, value, onChange }: Props) {
  const rgb = typeof value === 'object' ? value : fromHex(typeof value === 'string' && value ? value : '#000000', 1)
  const hex = asHex(rgb)
  const [anchor, setAnchor] = useState<HTMLButtonElement|null>(null)
  const close = useCallback(() => setAnchor(null), [])
  return <div className="tv-study-field" title={descriptor.tooltip}><span>{descriptor.label}</span>
    <button type="button" className="tv-study-swatch" aria-label={descriptor.label + ' colour picker'} aria-expanded={!!anchor}
      title={value === '' ? 'Automatic (follows the theme)' : hex}
      onClick={e => setAnchor(anchor ? null : e.currentTarget)}>
      <i aria-hidden="true" style={{backgroundColor:hex, opacity:value === '' ? 0.35 : rgb.a}} />
      {value === '' ? 'Auto' : <span className="font-mono">{hex} · {Math.round(rgb.a * 100)}%</span>}
    </button>
    {descriptor.default === '' && <button type="button" className="tool-button" title="Automatic: follow the theme" onClick={() => onChange('')} aria-label={descriptor.label + ' automatic colour'}><RotateCcw size={20} aria-hidden="true" /></button>}
    {anchor && <StudyColorPicker name={descriptor.label} rgb={rgb} anchor={anchor} onClose={close} onChange={onChange} />}
  </div>
}

function clock(value: string): string {
  const s = value.padStart(4, '0')
  return s.slice(0, 2) + ':' + s.slice(2, 4)
}
function NumberField({ descriptor: d, value, onChange }: Props) {
  // Retain invalid intermediate text so clearing/retyping never sends a spurious zero to the calculator.
  const [pending, setPending] = useState<string | null>(null)
  return <input className="field-input" type="number" required min={d.min} max={d.max} step={d.step ?? (d.kind === 'int' ? 1 : 'any')} value={pending ?? String(value)} onChange={e => {
    const el = e.currentTarget
    if (!el.validity.valid || !Number.isFinite(el.valueAsNumber)) { setPending(el.value); return }
    setPending(null); onChange(el.valueAsNumber)
  }} />
}
export function IndicatorSettingsField(props: Props) {
  const { descriptor: d, value, onChange } = props
  if (d.kind === 'color') return <ColorField {...props} />
  if (d.kind === 'session') {
    const [start, end] = String(value).split('-')
    return <div className="tv-study-field" title={d.tooltip}><span>{d.label}</span><div className="tv-study-session">
      <input className="field-input" type="time" required aria-label={d.label + ' start'} value={clock(start)} onChange={e => { if(e.target.value) onChange(e.target.value.replace(':','') + '-' + end) }} /> –
      <input className="field-input" type="time" required aria-label={d.label + ' end'} value={clock(end)} onChange={e => { if(e.target.value) onChange(start + '-' + e.target.value.replace(':','')) }} />
    </div></div>
  }
  const control = d.kind === 'bool' ? <input type="checkbox" checked={value === true} onChange={e => onChange(e.target.checked)} />
    : d.kind === 'time' ? <input className="field-input" type="time" required value={clock(String(value))} onChange={e => { if (e.target.value) onChange(Number(e.target.value.replace(':', ''))) }} />
    : d.options?.length ? <select className="field-input" value={String(value)} onChange={e => onChange(e.target.value)}>{d.options.map(o => <option key={o}>{o}</option>)}</select>
    : d.kind === 'int' || d.kind === 'float' ? <NumberField {...props} />
    : <input className="field-input" type="text" value={String(value)} onChange={e => onChange(e.target.value)} />
  return <label className="tv-study-field" title={d.tooltip}><span>{d.label}</span>{control}</label>
}
