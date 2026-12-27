import { useMemo, useSyncExternalStore } from 'react'
import { paneIds } from '../../chart-workspace/layout-presets'
import { loadSavedLayouts, savedLayoutsSnapshot, subscribeSavedLayouts, type SavedChartLayout } from '../../chart-workspace/saved-layouts'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { replayEngine } from '../../replay/replay-engine'
import { useUiStore } from '../../store/ui-store'

export function useSavedChartLayouts() {
  const { loadLayout } = useChartWorkspace()
  const raw = useSyncExternalStore(subscribeSavedLayouts, savedLayoutsSnapshot)
  const saved = useMemo(() => loadSavedLayouts({ getItem: () => raw }), [raw])

  function apply(layout: SavedChartLayout) {
    replayEngine.pause()
    useUiStore.getState().clearMaximizedPane()
    // Layout cũ không lưu study: giữ nguyên indicator của từng pane.
    if (layout.indicatorsByView) {
      for (const id of paneIds(layout.state.root)) {
        replayEngine.applyChartIndicators(id, structuredClone(layout.indicatorsByView[id] ?? []))
      }
    }
    loadLayout(layout.state)
  }
  return { saved, apply }
}
