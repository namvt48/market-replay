import { setCameraOption, useCamera } from '../../replay/camera-settings'
import { useUiStore } from '../../store/ui-store'
import { replayEngine } from '../../replay/replay-engine'
import { uiText } from '../../locale/text'

const options = [
  ['smart', 'Smart chart camera', 'Adapt right margin and price headroom during replay. Manual price zoom takes priority.'],
  ['dynamic', 'Dynamic auto scale', 'Fit visible prices and nearby orders without stretching the scale for distant overlays.'],
  ['smooth', 'Smooth zoom and pan', 'Keep the bar under the pointer in place while zooming. Scroll sideways to pan.'],
  ['labels', 'Smart price labels', 'Separate overlapping labels and connect them to their true prices.'],
] as const

export function CameraControls() {
  const settings = useCamera()
  const follow = useUiStore(state => state.followLatest)
  const setFollow = useUiStore(state => state.setFollowLatest)
  return (
    <fieldset className="grid min-w-0 gap-1 text-ui-control text-ink">
      <legend className="mb-1 font-semibold">Chart camera</legend>
      <label className="flex cursor-pointer items-center gap-2 py-1">
        <input className="size-4 accent-active" type="checkbox" checked={follow} onChange={event => {
          setFollow(event.target.checked)
          if (event.target.checked) replayEngine.focusCursor()
        }} />
        Follow latest candle
      </label>
      {options.map(([field, label, detail]) => (
        <label key={field} className="flex cursor-pointer items-start gap-2 py-1">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-active" checked={settings[field]} onChange={event => setCameraOption(field, event.target.checked)} />
          <span>{uiText(label)}<span className="block text-ui-meta text-muted">{uiText(detail)}</span></span>
        </label>
      ))}
    </fieldset>
  )
}
