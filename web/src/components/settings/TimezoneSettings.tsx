import { timezoneLabel, type ChartTimezone, type ChartTimezonePreset } from '../../replay/chart-timezone'
import { SettingRow, SettingsPage } from './Controls'

const PRESETS: ReadonlyArray<{ id: ChartTimezonePreset; city: string }> = [
  { id: 'ET', city: 'New York' },
  { id: 'CT', city: 'Chicago' },
  { id: 'MT', city: 'Denver' },
  { id: 'PT', city: 'Los Angeles' },
  { id: 'UTC', city: 'Coordinated Universal Time' },
]
const OFFSETS = Array.from({ length: 53 }, (_, index) => -720 + index * 30)

interface TimezoneSettingsProps {
  value: ChartTimezone
  onChange: (timezone: ChartTimezone) => void
}

export function TimezoneSettings({ value, onChange }: TimezoneSettingsProps) {
  return <SettingsPage title="Workspace timezone" description="Charts, calendar, trade timestamps and analytics share this clock.">
    <SettingRow label="Current workspace time" detail="The selected timezone applies immediately.">
      <span className="text-ui-control font-semibold text-active-bright">{timezoneLabel(value)}</span>
    </SettingRow>
    <fieldset className="mt-5 border-b border-line pb-5">
      <legend className="mb-3 text-ui-control font-medium">Market presets</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {PRESETS.map(({ id, city }) => <label key={id} className="flex min-h-(--ui-row) cursor-pointer items-center gap-3 rounded-control border border-line-strong px-3 py-2 hover:bg-surface-2 has-checked:border-active-bright has-checked:bg-[var(--ui-selection)]">
          <input type="radio" name="market-clock" className="size-4 accent-active" checked={value.kind === 'preset' && value.id === id}
            onChange={() => onChange({ kind: 'preset', id })} />
          <strong className="w-8 text-ui-control font-semibold">{id}</strong>
          <span className="text-ui-table text-muted">{city}</span>
        </label>)}
      </div>
    </fieldset>
    <SettingRow label="Fixed UTC offset" detail="Use the same offset year-round, without daylight saving changes.">
      <select aria-label="Workspace fixed UTC offset" value={value.kind === 'offset' ? value.minutes : ''}
        onChange={event => { if (event.target.value !== '') onChange({ kind: 'offset', minutes: Number(event.target.value) }) }} className="field-input w-48 max-w-full">
        <option value="" disabled>Choose an offset</option>
        {OFFSETS.map(minutes => <option key={minutes} value={minutes}>{timezoneLabel({ kind: 'offset', minutes })}</option>)}
      </select>
    </SettingRow>
  </SettingsPage>
}
