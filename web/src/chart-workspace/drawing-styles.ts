import { z } from 'zod'
import type { SerializedDrawing } from 'lightweight-charts-drawing'
import { DRAWING_FAVORITE_TOOL_TYPES } from '../replay/drawing-favorites'
import { FIBONACCI_LEVEL_SLOT_COUNT, getDrawingAppearance, type DrawingAppearance } from '../replay/drawing-appearance'
import type { ChartWorkspaceState } from './types'

// Deliberately omit text, geometry, object names, visibility and risk inputs.
const color = z.string().regex(/^#[a-f0-9]{6}$/i)
const opacity = z.number().min(0).max(1)
const styleSchema = z.object({
  strokeColor: color, strokeOpacity: opacity, lineWidth: z.number().int().min(1).max(8),
  borderStyle: z.enum(['solid', 'dashed', 'dotted']), fillColor: color, fillOpacity: opacity,
  drawingBackgroundVisible: z.boolean(), textColor: color, textOpacity: opacity,
  backgroundColor: color, backgroundOpacity: opacity, textBackgroundVisible: z.boolean(),
  textBorderVisible: z.boolean(), fontSize: z.number().min(8).max(40), bold: z.boolean(), italic: z.boolean(),
  lineStartStyle: z.enum(['normal', 'arrow']), lineEndStyle: z.enum(['normal', 'arrow']),
  rectangleMiddleLine: z.boolean(), rectangleMiddleLineColor: color, rectangleMiddleLineOpacity: opacity,
  rectangleMiddleLineWidth: z.number().min(1).max(8), rectangleMiddleLineStyle: z.enum(['solid', 'dashed', 'dotted']),
  positionStopColor: color, positionStopOpacity: opacity, positionTargetColor: color, positionTargetOpacity: opacity,
  fibonacciLevels: z.array(z.object({ value: z.number(), visible: z.boolean(), color })).length(FIBONACCI_LEVEL_SLOT_COUNT),
  fibonacciTrendLineColor: color, fibonacciTrendLineOpacity: opacity, fibonacciTrendLineWidth: z.number().min(1).max(8),
  fibonacciTrendLineStyle: z.enum(['solid', 'dashed', 'dotted']),
})
export const stylesSchema = z.partialRecord(z.enum(DRAWING_FAVORITE_TOOL_TYPES), styleSchema)
export type DrawingStyles = z.infer<typeof stylesSchema>

let panes: ChartWorkspaceState['panes'] = {}
export function bindDrawingStyles(current: ChartWorkspaceState['panes']) {
  panes = current
  return () => { if (panes === current) panes = {} }
}
export function drawingStyleFor(paneId: string, tool: string) {
  const styles = panes[paneId]?.drawingStyles
  const type = styles && DRAWING_FAVORITE_TOOL_TYPES.find(t => t === tool)
  return type && styles?.[type]
}

export function captureStyles(previous: DrawingStyles | undefined, drawings: SerializedDrawing[], selected: DrawingAppearance | null): DrawingStyles {
  const styles = { ...previous }
  const seen = new Set<string>()
  // The selected object wins over the frontmost example of its tool.
  for (const tool of DRAWING_FAVORITE_TOOL_TYPES) {
    if (selected?.type === tool) {
      styles[tool] = styleSchema.parse(selected)
      seen.add(tool)
    }
  }
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i]
    if (seen.has(d.type)) continue
    const tool = DRAWING_FAVORITE_TOOL_TYPES.find(type => type === d.type)
    if (!tool) continue
    const appearance = getDrawingAppearance(d)
    styles[tool] = styleSchema.parse({ ...appearance, lineWidth: Number.isFinite(appearance.lineWidth) ? appearance.lineWidth : 2 })
    seen.add(tool)
  }
  return styles
}
