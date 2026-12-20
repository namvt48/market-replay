import type { IndicatorColor, IndicatorInputDescriptor, IndicatorPlotPoint } from '../../../api/types'
import type { TVContext } from '../contract'
import { layout, style } from './layout'

function parseColour(value: string): IndicatorColor | null {
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    const v = parseInt(value.slice(1), 16)
    return { r: v >> 16, g: v >> 8 & 255, b: v & 255, a: 1 }
  }
  const rgba = /^rgba\((\d+),(\d+),(\d+),([.\d]+)\)$/.exec(value)
  return rgba ? { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: +rgba[4] } : null
}

export function lineInputs(id: string): IndicatorInputDescriptor[] {
  // VWAP and EMA5 own their colours in their options; adding a second style would not be truthful.
  if (id === 'TV_EMA5' || id === 'TV_VWAP') return []
  const l = layout(id), fields: IndicatorInputDescriptor[] = []
  l.fields.forEach((f, index) => {
    const original = style(id, f.key, {}, l, index)
    const color = parseColour(original.color ?? '')
    if (!color || (original.kind && original.kind !== 'line')) return
    const name = f.title.replace(/:\s*$/, '')
    fields.push({ key: 'strokeColor' + index, label: name + ' colour', kind: 'color', group: 'Style', default: color },
      { key: 'strokeWidth' + index, label: name + ' width', kind: 'float', group: 'Style', min: 1, max: 4, step: 0.1, default: original.lineWidth ?? 1 })
  })
  return fields
}

export function applyLineStyle(original: Partial<IndicatorPlotPoint>, index: number, inputs: TVContext['inputs']): Partial<IndicatorPlotPoint> {
  const color = inputs['strokeColor' + index], width = inputs['strokeWidth' + index]
  if ((typeof color !== 'object' && typeof width !== 'number') || (original.kind && original.kind !== 'line')) return original
  const base = parseColour(original.color ?? '')
  if (!base) return original
  let next = original
  if (typeof color === 'object' && (color.r !== base.r || color.g !== base.g || color.b !== base.b || color.a !== base.a)) {
    const hex = (v: number) => Math.round(v).toString(16).padStart(2, '0')
    next = { ...original, color: '#' + hex(color.r) + hex(color.g) + hex(color.b) + (color.a !== 1 ? hex(color.a * 255) : '') }
  }
  return typeof width === 'number' && width >= 1 && width <= 4 && width !== original.lineWidth ? { ...next, lineWidth: width } : next
}
