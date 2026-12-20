import type { IndicatorColor, IndicatorInputDescriptor, IndicatorInputValue } from '../../../api/types'
import type { TVContext, TVStudy } from '../contract'
import { settings } from './settings.js'
import { prepare } from './prepare.js'

const calendars: Record<string, true> = { TV_CLS: true, TV_CLSNY: true, TV_QT: true }
const required: Record<string, string> = {
  TV_ER: 'historical VIX closes',
}
function hexChannel(value: number): string {
  return Math.min(255, Math.max(0, Math.round(value))).toString(16).padStart(2, '0')
}
function colorObject(hex: string): IndicatorColor {
  const n = Number.parseInt(hex.slice(1, 7), 16)
  return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1 }
}
function option(field: IndicatorInputDescriptor, v: IndicatorInputValue | undefined): string | boolean | number {
  const fallback = field.default as string | boolean | number
  if (v == null) return fallback
  if (field.kind === 'color') {
    if (typeof v === 'string') return /^#[a-f\d]{6}([a-f\d]{2})?$/i.test(v) ? v : fallback
    if (typeof v !== 'object') return fallback
    return '#' + [v.r, v.g, v.b, v.a * 255].map(hexChannel).join('')
  }
  if (field.kind === 'str') return typeof v === 'string' && (!field.options || field.options.includes(v)) ? v : fallback
  if (field.kind === 'bool') return typeof v === 'boolean' ? v : fallback
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  return Math.max(field.min ?? -Infinity, Math.min(field.max ?? Infinity, field.kind === 'int' ? Math.round(v) : v))
}

export const studies: TVStudy[] = Object.entries(settings).map(([id, spec]) => {
  const fields = spec as IndicatorInputDescriptor[]
  const inputs = fields.map(f => {
    return f.kind === 'color' && typeof f.default === 'string' && f.default !== '' ? { ...f, default: colorObject(f.default) } : f
  })
  return {
    id, onMainPanel: !calendars[id], inputs, requires: required[id],
    paneHeight: calendars[id] ? 64 : undefined,
    requiredSymbol: id === 'TV_ER' ? 'VIX' : undefined,
    run: (ctx: TVContext) => prepare(id, ctx, Object.fromEntries(fields.map(f => [f.key, option(f, ctx.inputs[f.key])]))),
  }
})
