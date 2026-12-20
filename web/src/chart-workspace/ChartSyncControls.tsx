import { useChartWorkspace } from './use-chart-workspace'
import { uiText } from '../locale/text'

const fields = [
  ['crosshair', 'Crosshair'], ['dateRange', 'Viewport'], ['lockZoom', 'Lock zoom'],
  ['drawings', 'Drawings'], ['time', 'Time focus'],
] as const

export function ChartSyncControls() {
  const { state: { syncFlags }, dispatch } = useChartWorkspace()
  return <fieldset className="min-w-0 text-ui-control">
    <legend className="mb-2 font-semibold">Chart synchronization</legend>
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {fields.map(([field, label]) => <label key={field} className="flex min-h-7 cursor-pointer items-center gap-2 has-disabled:opacity-50">
        <input type="checkbox" checked={syncFlags[field] !== false} disabled={field === 'lockZoom' && !syncFlags.dateRange}
          onChange={event => dispatch({ type: 'set-sync-flags', syncFlags: { [field]: event.target.checked } })} />
        {uiText(label)}
      </label>)}
    </div>
    <p className="mt-1 text-ui-meta text-muted">{syncFlags.drawings === false
      ? 'Drawings stay on their creation timeframe.' : 'Drawings link across timeframes of the same symbol.'}</p>
    <p className="text-ui-meta text-muted">{syncFlags.time === false
      ? 'Time jumps focus the active chart only. Replay keeps one clock.'
      : 'Time jumps focus all charts. Replay keeps one clock.'}</p>
  </fieldset>
}
