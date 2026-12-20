import type { IndicatorDescriptor, IndicatorInputDescriptor, IndicatorInputValue } from '../../api/types'

type Inputs = Record<string, IndicatorInputValue>
export function displayedValue(field: IndicatorInputDescriptor, inputs: Inputs) {
  return field.presetValues?.[String(inputs.preset ?? 'Chart menu')] ?? inputs[field.key] ?? field.default
}
export function studyParameters(descriptor: IndicatorDescriptor, inputs: Inputs): number[] {
  return descriptor.inputs.flatMap(field => {
    if (field.group !== 'Calculation' || !/^p\d+$/.test(field.key)) return []
    const v = displayedValue(field, inputs)
    return typeof v === 'number' && (v !== 0 || !field.presetValues) ? [v] : []
  })
}
export function studyGroups(descriptor: IndicatorDescriptor, inputs: Inputs) {
  const list = new Map<string, IndicatorInputDescriptor[]>()
  const params = descriptor.inputs.some(f => f.presetValues) ? studyParameters(descriptor, inputs) : null
  for (const field of descriptor.inputs) {
    if (params && field.key === 'preset') continue // Existing period presets live in the Template menu.
    if (field.presetValues && inputs.preset !== 'Custom' && !displayedValue(field, inputs)) continue
    const stroke = params && /^stroke(Color|Width)(\d+)$/.exec(field.key)
    const i = stroke ? Number(stroke[2]) : 0
    if (stroke && params && i >= params.length) continue
    const name = field.group === 'Calculation' ? 'Inputs' : field.group || 'Inputs'
    if (!list.has(name)) list.set(name, [])
    const dynamicLabel = stroke && params && /^(EMA|MA)$/.test(descriptor.id)
      ? descriptor.id + params[i] + (stroke[1] === 'Color' ? ' colour' : ' width') : field.label
    list.get(name)!.push(dynamicLabel === field.label ? field : { ...field, label: dynamicLabel })
  }
  if (!list.has('Visibility')) list.set('Visibility', [])
  return list
}
export function editStudyValue(descriptor: IndicatorDescriptor, inputs: Inputs, field: IndicatorInputDescriptor, value: IndicatorInputValue): Inputs {
  if (!field.presetValues || inputs.preset === 'Custom') return { ...inputs, [field.key]: value }
  // Editing a preset's effective period makes it Custom, preserving all its other effective periods.
  const next = { ...inputs, preset: 'Custom' } as Inputs
  for (const f of descriptor.inputs) if (f.presetValues) next[f.key] = displayedValue(f, inputs)
  return { ...next, [field.key]: value }
}
