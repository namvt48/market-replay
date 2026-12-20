import type { TVCanvas } from '../canvas'
import { paintCalendar } from './calendar.js'
import { idxOf } from './clock.js'
import { paintStudy } from './paint-study.js'

interface Scene {
  id: string
  o: Record<string, unknown>
  BT: { k: string; n: number }
  tick: number
  axis: { timestamp: number }[]
  data: unknown
  chartTz: string
  light: boolean
}

export function paintLevelOverlay(canvas: TVCanvas, payload: unknown): void {
  const scene = payload as Scene
  if (!scene || !Array.isArray(scene.axis) || !(canvas.barSpacing > 0)) return
  const list = scene.axis
  const from = Math.max(0, idxOf(list, canvas.visibleFrom * 1000))
  const to = Math.min(list.length, idxOf(list, canvas.visibleTo * 1000) + 1)
  if (list.length && to <= from) return
  const origin = list.length ? canvas.x(list[from].timestamp / 1000) : 0
  if (origin === null) return
  const xAxis = { convertToPixel: (index: number) => origin + (index - from) * canvas.barSpacing }
  const yAxis = {
    convertToPixel: (p: number) => canvas.y(p) ?? Number.NaN,
    convertFromPixel: (y: number) => canvas.priceAtY(y) ?? Number.NaN,
  }
  const env = {
    ...scene, list, ctx: canvas.ctx, bounding: canvas, barSpace: { bar: canvas.barSpacing },
    chartTz: canvas.chartTimezone ?? scene.chartTz, light: canvas.light ?? scene.light,
    visibleRange: { from, to }, vis: { from, to }, xAxis, yAxis,
  }
  canvas.ctx.save()
  try {
    if (scene.id === 'TV_QT' || scene.id === 'TV_CLS' || scene.id === 'TV_CLSNY') paintCalendar(env)
    else paintStudy(env)
  } finally {
    canvas.ctx.restore()
  }
}
