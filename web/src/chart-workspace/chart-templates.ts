import { z } from 'zod'
import { chartPaneSettingsSchema } from '../replay/chart-settings-store'
import { timeframeSchema } from '../replay/timeframe'
import { withoutRetiredInstances } from '../replay/retired-indicators'
import { preferenceStorage } from '../store/preference-sync'
import { stylesSchema } from './drawing-styles'

const templateKey = 'market-replay:chart-templates:v1'
const channel = z.number().int().min(0).max(255)
const color = z.object({ r: channel, g: channel, b: channel, a: z.number().min(0).max(1) })
const study = z.object({
  id: z.string().min(1), name: z.string(), scriptId: z.string().min(1), visible: z.boolean(),
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), color])),
})
export const chartIndicatorsSchema = z.preprocess(withoutRetiredInstances, z.array(study))
const schema = z.object({
  name: z.string().trim().min(1).max(64),
  timeframe: timeframeSchema,
  settings: chartPaneSettingsSchema,
  drawingStyles: stylesSchema,
  indicators: chartIndicatorsSchema,
})
export type ChartTemplate = z.infer<typeof schema>
const library = z.array(schema)
export function readChartTemplates(): ChartTemplate[] {
  const raw = preferenceStorage.getItem(templateKey)
  if (!raw) return []
  return library.parse(JSON.parse(raw))
}

export function saveChartTemplate(name: string, replacement?: ChartTemplate): ChartTemplate[] {
  const next = readChartTemplates().filter(item => item.name.toLowerCase() !== name.trim().toLowerCase())
  if (replacement) next.unshift(schema.parse(replacement))
  preferenceStorage.setItem(templateKey, JSON.stringify(next))
  return next
}
