import type { ChartBarTicks } from '../../../api/types'
import type { TVContext } from '../contract'
import type { StudyID } from './settings'

/** State is study-specific and serialized unchanged from the worker to its matching branch in drawing.js. */
export function calculateRange(id: StudyID, options: Record<string, string | number | boolean>, ctx: TVContext,
  minutes: readonly ChartBarTicks[] | undefined): { state: unknown; dev?: number | null; candles?: readonly unknown[] }
