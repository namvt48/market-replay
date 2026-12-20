import type { TVCanvas } from './canvas'
import { paintFlowOverlay } from './flow/paint'
import { paintLevelOverlay } from './levels/paint'
import { paintOptionOverlay } from './options/paint'
import { paintProfileOverlay } from './profiles/paint'
import { paintRangeOverlay } from './range/paint'
import { paintTechnicalOverlay } from './technical/paint'

/** Import painters directly: the chart must not pull in the worker's study registry. */
export const overlayPainters = {
  tvFlow: paintFlowOverlay,
  tvLevels: paintLevelOverlay,
  tvOptions: paintOptionOverlay,
  tvProfile: paintProfileOverlay,
  tvRange: paintRangeOverlay,
  tvTechnical: paintTechnicalOverlay,
} satisfies Record<string, (canvas: TVCanvas, payload: unknown) => void>

export const overlayKeys = Object.keys(overlayPainters) as (keyof typeof overlayPainters)[]
