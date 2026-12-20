import type { TradeMarker } from './chart-adapter'

// Execution identity belongs to the interaction layer, not the renderer.
// Markers may share timestamps and prices, so never deduplicate by coordinates.
const executions = new WeakMap<TradeMarker, string>()
export function executionMarker(id: string | undefined, marker: TradeMarker): TradeMarker {
  if (id) executions.set(marker, id)
  return marker
}
export function markerTrade(marker: TradeMarker) { return executions.get(marker) }
