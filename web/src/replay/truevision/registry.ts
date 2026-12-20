import type { IndicatorDescriptor, IndicatorRunResult } from '../../api/types'
import type { TVContext, TVStudy } from './contract'
import catalog from './catalog.json'
import { studies as range } from './range'
import { studies as technical } from './technical'
import { studies as levels } from './levels'
import { studies as flow } from './flow'
import { studies as profiles } from './profiles'
import { studies as options } from './options'

const definitions = new Map<string, TVStudy>()
for (const group of [range, technical, levels, flow, profiles, options]) {
  for (const study of group) {
    if (definitions.has(study.id) || !Object.hasOwn(catalog, study.id)) throw new Error(`Invalid TrueVision ID: ${study.id}`)
    definitions.set(study.id, study)
  }
}

export const trueVisionDescriptors: IndicatorDescriptor[] = Object.entries(catalog).map(([id, [name, family, description]]) => {
  const study = definitions.get(id)
  if (!study) throw new Error(`Missing TrueVision study: ${id}`)
  return { id, name, version: 1, inputs: study.inputs ?? [], meta: {
    onMainPanel: study.onMainPanel, family: 'TrueVision · ' + family, description, requires: study.requires,
    paneHeight: study.onMainPanel ? undefined : study.paneHeight ?? 110,
    requiredSymbol: study.requiredSymbol,
  } }
})

export function runTrueVision(id: string, context: TVContext): IndicatorRunResult {
  const study = definitions.get(id)
  if (!study) throw new Error(`Unknown TrueVision study: ${id}`)
  if (study.requires && !context.supplemental) throw new Error(`${id} requires ${study.requires}`)
  return study.run(context)
}
