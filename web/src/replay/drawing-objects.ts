import type { DrawingOptions, SerializedDrawing } from 'lightweight-charts-drawing'
import type { Timeframe } from '../api/types'
import type { ChartSyncFlags } from '../chart-workspace/types'
import { DEFAULT_DRAWING_VISIBILITY, type DrawingVisibility, type DrawingVisibilityUnit } from './drawing-appearance'
import { parseTimeframe, type TimeframeUnit } from './timeframe'
import { restoreAnchorTimes } from './drawing-projection'

interface ObjectOptions extends DrawingOptions {
  objectName?: string
  objectGroup?: string
  sourceTf?: Timeframe
  workbench?: { objectHidden?: boolean; visibility?: DrawingVisibility }
}
interface ObjectDocument {
  drawings: SerializedDrawing[]
  createdTimeframes: Map<string, Timeframe>
}
export const objectOptions = (drawing: SerializedDrawing): ObjectOptions => drawing.options
const units: Record<TimeframeUnit, DrawingVisibilityUnit> = {
  s: 'seconds', m: 'minutes', h: 'hours', d: 'days', w: 'weeks', M: 'months',
}
const allFrames = { ...DEFAULT_DRAWING_VISIBILITY, minutes: { enabled: true, min: 1, max: 1440 } }
export function timeframeVisibility(timeframe: Timeframe | 'all'): DrawingVisibility {
  if (timeframe === 'all') return allFrames
  const parsed = parseTimeframe(timeframe)
  if (!parsed) throw new Error('Invalid timeframe')
  const visibility = structuredClone(allFrames)
  for (const rule of Object.values(visibility)) rule.enabled = false
  visibility[units[parsed.unit]] = { enabled: true, min: parsed.multiplier, max: parsed.multiplier }
  return visibility
}

export function visibleInFrame(drawing: SerializedDrawing, timeframe: Timeframe): boolean {
  const parsed = parseTimeframe(timeframe)
  if (!parsed) return false
  const visibility = objectOptions(drawing).workbench?.visibility ?? DEFAULT_DRAWING_VISIBILITY
  const rule = visibility[units[parsed.unit]]
  return rule.enabled && parsed.multiplier >= rule.min && parsed.multiplier <= rule.max
}

export function visibilityLabel(drawing: SerializedDrawing): string {
  const visibility = objectOptions(drawing).workbench?.visibility ?? DEFAULT_DRAWING_VISIBILITY
  const enabled = (Object.keys(units) as TimeframeUnit[]).filter(unit => visibility[units[unit]].enabled)
  if (enabled.length === 1) {
    const rule = visibility[units[enabled[0]]]
    if (rule.min === rule.max) return String(rule.min) + enabled[0]
  }
  return Object.values(units).every(unit => {
    const rule = visibility[unit]
    const defaults = DEFAULT_DRAWING_VISIBILITY[unit]
    return rule.enabled && rule.min <= defaults.min && rule.max >= defaults.max
  }) ? 'All' : 'Custom'
}

export function changeObject(drawing: SerializedDrawing, patch: ObjectOptions): SerializedDrawing {
  const options: ObjectOptions = { ...drawing.options, ...patch }
  if (patch.workbench) options.workbench = { ...drawing.options.workbench, ...patch.workbench }
  return { ...drawing, options }
}

// Vendors attach and hit-test in insertion order. Persist a rank so a database
// query sorted by anchor time cannot silently undo the user's layer order.
export function moveLayers(drawings: SerializedDrawing[], ids: ReadonlySet<string>, front: boolean): SerializedDrawing[] {
  const selected = drawings.filter(drawing => ids.has(drawing.id))
  const others = drawings.filter(drawing => !ids.has(drawing.id))
  const ordered = front ? others.concat(selected) : selected.concat(others)
  return ordered.map((drawing, i) => changeObject(drawing, { zIndex: i + 1 }))
}

export function paneDrawings(document: ObjectDocument, timeframe: Timeframe, flags: ChartSyncFlags): SerializedDrawing[] {
  if (flags.drawings !== false) return document.drawings
  return document.drawings.filter(d => document.createdTimeframes.get(d.id) === timeframe)
}

export function snapshotDrawings(document: ObjectDocument): SerializedDrawing[] {
  return document.drawings.map(d => changeObject(d, { sourceTf: document.createdTimeframes.get(d.id) }))
}

export function recoverObjectFrames(drawings: SerializedDrawing[], previous: Map<string, Timeframe>, fallback: Timeframe): Map<string, Timeframe> {
  return new Map(drawings.map(d => {
    const frame = objectOptions(d).sourceTf
    return [d.id, (typeof frame === 'string' && parseTimeframe(frame)?.value) || previous.get(d.id) || fallback]
  }))
}

export function mergePaneDrawings(document: ObjectDocument, incoming: SerializedDrawing[], timeframe: Timeframe,
  flags: ChartSyncFlags, drawingId?: string): SerializedDrawing[] {
  const current = document.drawings
  if (drawingId) {
    const changed = incoming.find(d => d.id === drawingId)
    const index = current.findIndex(d => d.id === drawingId)
    if (!changed) return index < 0 ? current : current.toSpliced(index, 1)
    const next = restoreAnchorTimes(changed)
    if (index >= 0) {
      // The source adapter does not know about ranks assigned after creation.
      const zIndex = current[index].options.zIndex
      return current.with(index, zIndex ? changeObject(next, { zIndex }) : next)
    }
    const rank = current.at(-1)?.options.zIndex
    return current.concat(rank || next.options.zIndex ? changeObject(next, { zIndex: (rank ?? 0) + 1 }) : next)
  }
  const updated = incoming.map(restoreAnchorTimes)
  if (flags.drawings !== false) {
    if (!current.at(-1)?.options.zIndex) return updated
    return updated.map((d, index) => d.options.zIndex === index + 1 ? d : changeObject(d, { zIndex: index + 1 }))
  }
  // Clear, unlock, undo and bulk edits affect this timeframe only. Preserve the
  // other timeframes' relative layer slots, even if this edit reordered ours.
  let i = 0
  const merged: SerializedDrawing[] = []
  for (const drawing of current) {
    if (document.createdTimeframes.get(drawing.id) !== timeframe) merged.push(drawing)
    else if (i < updated.length) merged.push(updated[i++])
  }
  while (i < updated.length) merged.push(updated[i++])
  return merged.map((d, index) => changeObject(d, { zIndex: index + 1 }))
}

let revision = 0
const listeners = new Set<() => void>()
export const drawingObjectsRevision = () => revision
export function subscribeDrawingObjects(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function notifyDrawingObjects() {
  revision++
  listeners.forEach(listener => listener())
}
