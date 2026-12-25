import type { IndicatorColor, IndicatorInputDescriptor, IndicatorInputValue } from '../../../api/types'
import { defaults, fields } from './settings.js'

type Primitive = string | number | boolean
export type Options = Record<string, Primitive>
interface Field {
  k?: string; label?: string; section?: string; type?: string; min?: number; max?: number
  step?: number; options?: string[][]; items?: Field[]
}

const sourceDefaults: Record<string, Options> = defaults
const sourceFields: Record<string, Field[]> = fields
export const ids = Object.keys(sourceDefaults)

function rgba(hex: string): IndicatorColor {
  const value = parseInt(hex.slice(1), 16)
  return { r: value >> 16, g: value >> 8 & 255, b: value & 255, a: 1 }
}
function byte(n: number): string { return Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0') }

export function descriptors(id: string): IndicatorInputDescriptor[] {
  const out: IndicatorInputDescriptor[] = []
  let group = 'Data'
  for (const field of sourceFields[id]) {
    if (field.section) { group = field.section; continue }
    for (const f of field.items ?? [field]) {
      const key = f.k!, value = sourceDefaults[id][key]
      const kind = f.type === 'color' ? 'color' : f.type === 'check' ? 'bool' : f.type === 'number' ? ((f.step ?? 1) % 1 || !Number.isInteger(value) ? 'float' : 'int') : 'str'
      const label = field.items ? `${field.label}: ${f.label || key}` : f.label || key
      out.push({ kind, key, label, group, min: f.min, max: f.max, step: f.step,
        options: f.options?.map(([k]) => k), default: kind === 'color' ? rgba(String(value)) : value })
    }
  }
  // The web terminal saves these keys from its canvas context menu; replay settings persist a text field.
  if (id.startsWith('TV_PROFILE') || id.startsWith('TV_FE_')) out.push({ kind: 'str', key: 'merges',
    label: 'Merge these session/leg starts into the previous profile (Unix seconds, comma-separated)', group: 'Merge / split', default: '' })
  if (['TV_PROFILE','TV_PROFILE2','TV_PANEL_VP','TV_PANEL_VP2'].includes(id)) {
    out.push({key:'useFootprint', label:'Use recorded footprint', group:'Replay data', kind:'bool', default:true})
  }
  return out
}

export function readOptions(id: string, definitions: IndicatorInputDescriptor[], input: Record<string, IndicatorInputValue>): Record<string, Primitive | number[]> {
  const options: Record<string, Primitive | number[]> = { ...sourceDefaults[id] }
  for (const f of definitions) {
    const value = input[f.key]
    if (value == null) continue
    if (f.key === 'merges') {
      if (typeof value !== 'string' || !value.trim()) continue
      const starts = value.trim().split(/[\s,]+/).map(Number)
      if (!starts.every(t => Number.isSafeInteger(t) && t > 0 && Number.isSafeInteger(t * 1000))) throw new Error('Profile merges need Unix timestamps in seconds')
      options.merges = id.startsWith('TV_FE_') ? starts.map(t => t * 1000) : starts
      continue
    }
    if (f.kind === 'color' && typeof value === 'object') {
      options[f.key] = `#${byte(value.r)}${byte(value.g)}${byte(value.b)}${value.a < 1 ? byte(value.a * 255) : ''}`
    } else if (f.kind === 'color' && typeof value === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(value)) options[f.key] = value
    else if (f.kind === 'bool' && typeof value === 'boolean') options[f.key] = value
    else if (f.kind === 'str' && typeof value === 'string' && (!f.options || f.options.includes(value))) options[f.key] = value
    else if ((f.kind === 'int' || f.kind === 'float') && typeof value === 'number' && Number.isFinite(value) && (f.kind !== 'int' || Number.isInteger(value)) && value >= (f.min ?? -Infinity) && value <= (f.max ?? Infinity)) options[f.key] = value
  }
  return options
}
