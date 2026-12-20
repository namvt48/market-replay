import { createStore } from 'zustand/vanilla'
import type { IndicatorRenderResult } from './chart-adapter'

type Readout = Pick<IndicatorRenderResult, 'legend' | 'alert' | 'plotLegend'> & { plots?: IndicatorRenderResult['plots'] }
type Readouts = ReadonlyMap<string, Readout>
export const indicatorReadouts = createStore<ReadonlyMap<string, Readouts>>(() => new Map())

/** Retain plot references only for native per-bar legends; never copy a time series or retain draw payloads. */
export function publishIndicatorReadouts(viewId: string, results: readonly IndicatorRenderResult[]): void {
  const state = indicatorReadouts.getState()
  const previous = state.get(viewId)
  let next: Map<string, Readout> | undefined
  let changed = false
  for (const { indicatorId, legend, alert, plotLegend, plots } of results) {
    if (!legend && !alert && !plotLegend) continue
    const old = previous?.get(indicatorId)
    const points = plotLegend ? plots : undefined
    changed ||= !old || old.legend !== legend || old.plotLegend !== plotLegend || old.plots !== points || old.alert?.time !== alert?.time || old.alert?.message !== alert?.message
    next ??= new Map()
    next.set(indicatorId, { legend, alert, plotLegend, plots: points })
  }
  if (!changed && (previous?.size ?? 0) === (next?.size ?? 0)) return
  const updated = new Map(state)
  if (next) updated.set(viewId, next)
  else updated.delete(viewId)
  indicatorReadouts.setState(updated, true)
}
