import { z } from 'zod'
import type { IndicatorInputValue } from '../api/types'
import { preferenceStorage } from '../store/preference-sync'

export const DEFAULT_STUDY_TEMPLATE = '★ default'
type Inputs = Record<string, IndicatorInputValue>
const color = z.object({ r: z.number().int().min(0).max(255), g: z.number().int().min(0).max(255), b: z.number().int().min(0).max(255), a: z.number().min(0).max(1) })
const templateList = z.array(z.tuple([z.string(), z.record(z.string(), z.union([z.number().finite(), z.string(), z.boolean(), color]))]))
const storageKey = (id: string) => 'market-replay:study-templates:v1:' + id

export function studyTemplates(id: string): Map<string, Inputs> {
  const raw = preferenceStorage.getItem(storageKey(id))
  if (!raw) return new Map()
  try {
    const parsed = templateList.safeParse(JSON.parse(raw))
    return new Map(parsed.success ? parsed.data : [])
  } catch { return new Map() }
}

export function changeStudyTemplate(id: string, name: string, inputs?: Inputs): Map<string, Inputs> {
  const templates = studyTemplates(id)
  if (inputs) templates.set(name, inputs)
  else templates.delete(name)
  preferenceStorage.setItem(storageKey(id), JSON.stringify([...templates]))
  return templates
}
