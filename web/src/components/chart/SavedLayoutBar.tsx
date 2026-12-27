import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { useSavedChartLayouts } from './use-saved-chart-layouts'

export function SavedLayoutBar() {
  const { state } = useChartWorkspace()
  const { saved, apply } = useSavedChartLayouts()
  if (!saved.length) return null
  const current = saved.find(({ state: candidate }) => candidate.marketSession === state.marketSession &&
    candidate.preset === state.preset && Object.keys(state.panes).length === Object.keys(candidate.panes).length &&
    Object.values(state.panes).every(pane => candidate.panes[pane.id]?.timeframe === pane.timeframe &&
      candidate.panes[pane.id].symbol === pane.symbol))

  return (
    <nav aria-label="Saved chart layouts" className="flex h-8 shrink-0 items-stretch overflow-x-auto border-t border-line bg-desk">
      {saved.map(layout => (
        <button type="button" key={layout.id} aria-pressed={current === layout} onClick={() => apply(layout)}
          className="shrink-0 border-r border-line px-4 text-ui-control font-medium text-muted hover:bg-surface-2 hover:text-ink aria-pressed:bg-surface-2 aria-pressed:text-ink aria-pressed:shadow-[inset_0_2px_var(--color-active)]">
          {layout.name}
        </button>
      ))}
    </nav>
  )
}
