import type { SerializedDrawing } from 'lightweight-charts-drawing'
import type { Time } from 'lightweight-charts'
import type { DisplayBar } from './chart-adapter'

function containingBarTime(timestamp: number, history: DisplayBar[]): number {
  if (history.length === 0 || timestamp < history[0].time) return timestamp
  let low = 0
  let high = history.length
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (history[middle].time <= timestamp) low = middle + 1
    else high = middle
  }
  return history[Math.max(0, low - 1)]?.time ?? timestamp
}

/** Projects canonical epoch/price anchors into the containing candle of the active timeframe. */
export function projectDrawingsToHistory(drawings: SerializedDrawing[], history: DisplayBar[]): SerializedDrawing[] {
  return drawings.map((drawing) => {
    const anchors = drawing.anchors.map(anchor => ({ ...anchor,
      time: (typeof anchor.time === 'number' ? containingBarTime(anchor.time, history) : anchor.time) as Time,
    }))
    if (!anchors.some((anchor, index) => anchor.time !== drawing.anchors[index].time)) return { ...drawing, anchors }
    const projection = { id: drawing.id, original: drawing.anchors.map(a => a.time), projected: anchors.map(a => a.time) }
    return { ...drawing, anchors, options: { ...drawing.options, projection } }
  })
}

// A color/lock/price edit in a coarse pane must not move the original minute
// anchors to the beginning of an hour. A moved anchor uses its new timestamp.
export function restoreAnchorTimes(drawing: SerializedDrawing): SerializedDrawing {
  if (!('projection' in drawing.options)) return drawing
  const { projection, ...options } = drawing.options as SerializedDrawing['options'] & {
    projection?: { id: string; original: Time[]; projected: Time[] }
  }
  if (!projection || !Array.isArray(projection.original) || !Array.isArray(projection.projected)) return { ...drawing, options }
  if (projection.id !== drawing.id) return { ...drawing, options }
  const anchors = drawing.anchors.map((anchor, i) => anchor.time === projection.projected[i]
    ? { ...anchor, time: projection.original[i] } : anchor)
  return { ...drawing, options, anchors }
}
