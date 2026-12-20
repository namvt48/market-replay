import type { TVStudy, TVContext } from '../contract'
import { defaults, fields } from './options.js'

type Definition = NonNullable<TVStudy['inputs']>[number]
export type Options = Record<string, string | number | boolean>
export interface Field { k: string; label?: string; section?: string; type?: string; min?: number; max?: number; step?: number; options?: [string | number, string][]; items?: Field[] }
const optionDefaults: Record<string, Options> = defaults
const panelFields: Record<string, Field[]> = fields
const menu: Record<string, number[]> = { EMA: [21], MA: [20, 50, 200], RSI: [14] }
const names: Record<string, string[]> = {
  SAR: ['Initial AF (%)', 'Step (%)', 'Maximum AF (%)'], MACD: ['Short period', 'Long period', 'Signal period'],
  DC_ICHI: ['Tenkan', 'Kijun / shift', 'Span B'], KDJ: ['Lookback', 'K smoothing', 'D smoothing'],
  DC_STOCH: ['Lookback', 'K smoothing', 'D smoothing'], BOLL: ['Length', 'Standard deviations'],
  DMI: ['Wilder period', 'ADXR period'], DC_T3: ['EMA period', 'Volume factor ×10'],
  DC_KELTNER: ['EMA period', 'ATR period', 'ATR multiplier'], DC_ICC: ['Alpha ×100'],
  SUPERTREND: ['ATR period', 'ATR multiplier'], DC_STDIFF: ['ATR period', 'ATR multiplier'],
  AO: ['Short period', 'Long period'], ROC: ['ROC period', 'MA period'], DC_REGCH: ['Length', 'Standard deviations'],
}

function definition(f: Field, value: Options[string], group: string, multi = ''): Definition {
  const c = typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) ? parseInt(value.slice(1), 16) : undefined
  const kind = f.type === 'color' ? 'color' : f.type === 'select' ? 'str' : typeof value === 'number' ? ((f.step ?? 1) % 1 === 0 ? 'int' : 'float') : typeof value === 'boolean' ? 'bool' : 'str'
  const suffix:Record<string,string>={color:'Colour',number:'Value',select:'Choice',text:'Label',check:'Show'}
  const label = [multi, f.label || (multi ? suffix[f.type ?? ''] : f.k)].filter(Boolean).join(' · ')
  return { key: f.k, kind, label, group, min: f.min, max: f.max, step: f.step, options: f.options?.map(([v]) => String(v)),
    default: c !== undefined ? { r: c >> 16, g: c >> 8 & 255, b: c & 255, a: 1 } : f.type === 'select' ? String(value) : value }
}

export function inputs(id: string, vendor: number[] = []): Definition[] {
  const defs: Definition[] = [], presets = menu[id]
  if (presets) defs.push({key:'preset', kind:'str', label:'Periods', group:'Calculation', default:'Chart menu', options:['Chart menu','Vendor defaults','Custom']})
  vendor.forEach((n, i) => {
    const label = names[id]?.[i] ?? (vendor.length === 1 ? 'Period' : `Period ${i + 1}`)
    const factor = label.includes('multiplier') || label.includes('deviations')
    defs.push({ key: `p${i + 1}`, kind: factor ? 'float' : 'int', label: presets ? 'Length ' + (i + 1) : label, group:'Calculation',
      ...(presets && { presetValues: { 'Chart menu': presets[i] ?? 0, 'Vendor defaults': n } }),
      default: presets ? (presets[i] ?? 0) : n, min: presets ? 0 : (id === 'OBV' || id === 'DC_LINREG' || id === 'DC_REGCH' && i === 0 || id === 'ROC' && i === 1 || id === 'DMI' && i === 1 ? 2 : factor ? 0.1 : 1), step: factor ? 0.1 : 1 })
  })
  let group = 'Appearance'
  for (const f of panelFields[id] ?? []) {
    if (f.section) { group = f.section; continue }
    if (f.items) for (const item of f.items) defs.push(definition(item, optionDefaults[id][item.k], group, f.label))
    else defs.push(definition(f, optionDefaults[id][f.k], group))
  }
  return defs
}

export function parameters(id: string, standard: number[], ctx: TVContext, defs: Definition[]) {
  if (menu[id] && ctx.inputs.preset !== 'Custom') return ctx.inputs.preset === 'Vendor defaults' ? standard : menu[id]
  return standard.map((_, i) => {
    const d = defs[+!!menu[id] + i], value = Number(ctx.inputs[d.key] ?? d.default)
    if (!Number.isFinite(value) || value < (d.min ?? 0) || d.kind === 'int' && !Number.isInteger(value)) throw new Error(`Invalid ${id}.${d.key}`)
    return value
  }).filter(n => n > 0)
}

export function options(id: string, ctx: TVContext): Options {
  const base = optionDefaults[id] ?? {}, out = { ...base }
  for (const [key, value] of Object.entries(ctx.inputs)) {
    if (!Object.hasOwn(base, key)) continue
    if (typeof value === 'object') {
      const hex = (n: number) => Math.round(n).toString(16).padStart(2,'0')
      out[key] = `#${hex(value.r)}${hex(value.g)}${hex(value.b)}${value.a < 1 ? hex(value.a * 255) : ''}`
    } else out[key] = typeof base[key] === 'number' ? Number(value) : value
  }
  return out
}
