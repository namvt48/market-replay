import { useContext, useState } from 'react'
import { ChartWorkspaceContext } from '../../chart-workspace/use-chart-workspace'
import type { ChartSyncFlags } from '../../chart-workspace/types'
import { DEFAULT_CHART_APPEARANCE, type ChartAppearanceSettings } from '../../replay/chart-settings'
import { replayEngine, SPEEDS } from '../../replay/replay-engine'
import { availableReplayStepTimeframes, sortTimeframes } from '../../replay/timeframe'
import { intervalLabel } from '../../replay/timeframe-preferences'
import { useReplaySelector } from '../../replay/use-replay'
import { challengeRoute } from '../../research/challenge-guard'
import { useUiStore } from '../../store/ui-store'
import { ChartAppearance } from '../chart/ChartSettingsDialog'
import { SettingRow, SettingsPage, Switch } from './Controls'

const syncOptions = [
  ['crosshair', 'Crosshair', 'Share the cursor time and price across charts.'],
  ['dateRange', 'Date range', 'Keep the same dates in view as you pan.'],
  ['lockZoom', 'Zoom', 'Use the same horizontal zoom span on every chart.'],
] as const

interface SyncProps { value: ChartSyncFlags; change: (patch: Partial<ChartSyncFlags>) => void }

export function ChartSynchronization({ value, change }: SyncProps) {
  return <SettingsPage title="Chart synchronization" description="Changes apply to every chart in the current layout.">
    {syncOptions.map(([flag, label, detail]) => <SettingRow key={flag} label={label} detail={detail}>
      <Switch name={'Sync ' + label.toLowerCase() + ' across charts'} value={value[flag]} change={next => change({ [flag]: next })} />
    </SettingRow>)}
  </SettingsPage>
}

export function ActiveChartSettings() {
  const workspace = useContext(ChartWorkspaceContext)
  const pane = workspace?.state.panes[workspace.state.activePaneId]
  const [message, setMessage] = useState('')
  if (!workspace || !pane) return <p role="status" className="p-6 text-ui-body text-muted">Open a chart to adjust its appearance.</p>
  const change = (appearance: ChartAppearanceSettings) => {
    workspace.dispatch({ type: 'set-pane-settings', paneId: pane.id, settings: { ...pane.settings, appearance } })
    setMessage('Applied to the active chart')
  }
  return <SettingsPage title="Active chart" description={'Changes apply immediately to the ' + intervalLabel(pane.timeframe) + ' chart. Other charts keep their own colors.'}>
    <SettingRow label="Price scale" detail="Toggle a mode again to return to the normal scale. These actions affect the current view only.">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="secondary-button" onClick={() => replayEngine.toggleInvertScale()}>Invert</button>
        <button type="button" className="secondary-button" onClick={() => replayEngine.togglePriceScaleMode('logarithmic')}>Toggle log</button>
        <button type="button" className="secondary-button" onClick={() => replayEngine.togglePriceScaleMode('percentage')}>Toggle %</button>
      </div>
    </SettingRow>
    <ChartAppearance value={pane.settings.appearance} change={change} />
    <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
      <button type="button" className="secondary-button" onClick={() => change({ ...DEFAULT_CHART_APPEARANCE })}>Reset chart appearance</button>
      <span role="status" className="text-ui-table text-muted">{message}</span>
    </div>
  </SettingsPage>
}

function Playback() {
  const workspace = useContext(ChartWorkspaceContext)
  const { speed, step, selecting, timeframe } = useReplaySelector(s => ({ speed: s.speed, step: s.stepTimeframe,
    selecting: s.replayMode === 'selecting', timeframe: s.timeframe }))
  const minimum = workspace ? sortTimeframes(Object.values(workspace.state.panes).map(pane => pane.timeframe))[0] : timeframe
  const intervals = availableReplayStepTimeframes(minimum)
  return <>
    <SettingRow label="Replay speed" detail={selecting ? 'Finish choosing the replay start bar first.' : 'Number of replay intervals played per second.'}>
      <select className="field-input w-40 max-w-full font-mono" aria-label="Replay speed" value={speed} disabled={selecting}
        onChange={event => replayEngine.setSpeed(Number(event.currentTarget.value))}>
        {SPEEDS.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
      </select>
    </SettingRow>
    <SettingRow label="Step interval" detail={intervals.length ? 'Steps cannot be shorter than the smallest chart timeframe.' : 'Add a chart at 4h or below to change the step.'}>
      <select className="field-input w-40 max-w-full font-mono" aria-label="Step interval" value={step} disabled={selecting || !intervals.length}
        onChange={event => {
          const value = intervals.find(interval => interval === event.currentTarget.value)
          if (value) replayEngine.setStepTimeframe(value)
        }}>
        {!intervals.includes(step) && <option disabled value={step}>{intervalLabel(step)}</option>}
        {intervals.map(interval => <option key={interval} value={interval}>{intervalLabel(interval)}</option>)}
      </select>
    </SettingRow>
  </>
}

export function ReplaySettings() {
  const follow = useUiStore(s => s.followLatest)
  const blind = useUiStore(s => s.blindReplay)
  const pause = useUiStore(s => s.newsAutoPause)
  const setBlind = useUiStore(s => s.setBlindReplay)
  const setPause = useUiStore(s => s.setNewsAutoPause)
  const setFollow = useUiStore(s => s.setFollowLatest)
  return <SettingsPage title="Replay" description="These controls update the current workspace immediately. They are not permanent startup defaults.">
    <Playback />
    <SettingRow label="Follow latest bar" detail="Return to the cursor and keep the newest bar in view.">
      <Switch name="Follow latest bar" value={follow} change={next => { setFollow(next); if (next) replayEngine.focusCursor() }} />
    </SettingRow>
    <SettingRow label="Blind Replay" detail={challengeRoute ? 'Locked for this challenge.' : 'Hide dates, session names and upcoming news while replaying.'}>
      <Switch name="Blind Replay" value={blind} change={setBlind} disabled={challengeRoute} />
    </SettingRow>
    <SettingRow label="Pause before news" detail={blind ? 'Unavailable in Blind Replay.' : 'Pause within five minutes of a high-impact event on the calendar.'}>
      <Switch name="Pause before news" value={!blind && pause} change={setPause} disabled={blind} />
    </SettingRow>
  </SettingsPage>
}
