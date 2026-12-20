import type { IndicatorInputDescriptor, IndicatorInputValue } from '../../../api/types'
import { defaults, fields } from './source-settings.js'

type OptionValue = string | number | boolean
export type Settings = Record<string, OptionValue>
function rgba(hex: string) {
  return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16), a: 1 }
}
export function descriptors(id: string) {
  let group = ''
  const out: IndicatorInputDescriptor[] = []
  for (const f of fields[id]) {
    if (f.section) { group = f.section; continue }
    const key = f.k!, value = defaults[id][key]
    const kind = f.type === 'check' ? 'bool' : f.type === 'select' ? 'str' : f.type === 'color' ? 'color' :
      (f.step !== undefined && f.step % 1 !== 0) || Number(value) % 1 !== 0 ? 'float' : 'int'
    out.push({ key, label: f.label ?? key, group, kind, default: kind === 'color' ? rgba(String(value)) : value,
      min: f.min, max: f.max, step: f.step, options: f.options?.map(([v]) => v) })
  }
  return out
}
function hexChannel(x: number) { return Math.round(x).toString(16).padStart(2, '0') }
export function readSettings(id: string, inputs: Record<string, IndicatorInputValue>): Settings {
  const result = { ...defaults[id] }
  for (const { k, min, max, type, options } of fields[id]) {
    if (!k) continue
    const v = inputs[k]
    if (v === undefined) continue
    if (typeof v === 'number' && type === 'number' && Number.isFinite(v)) result[k] = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v))
    else if (type === 'check' && typeof v === 'boolean') result[k] = v
    else if (type === 'select' && typeof v === 'string' && options?.some(([x]) => x === v)) result[k] = v
    else if (type === 'color') {
      if (typeof v === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(v)) result[k] = v
      else if (v && typeof v === 'object' && [v.r, v.g, v.b, v.a * 255].every(x => x >= 0 && x <= 255)) {
        result[k] = '#' + [v.r, v.g, v.b].map(hexChannel).join('') + (v.a === 1 ? '' : hexChannel(v.a * 255))
      }
    }
  }
  return result
}
