import { useState, type FormEvent } from 'react'
import { useAppearance, type Appearance } from '../../store/appearance'
import { useResearchDefaults } from '../../store/research-defaults'
import { SettingRow, SettingsPage } from './Controls'
import { ThemeStudio } from './ThemeStudio'

interface PreferenceProps<K extends keyof Appearance> {
  name: K
  label: string
  detail: string
  options: readonly (readonly [Appearance[K], string])[]
  report: (message: string) => void
}

function Preference<K extends keyof Appearance>({ name, label, detail, options, report }: PreferenceProps<K>) {
  const appearance = useAppearance()
  return <SettingRow label={label} detail={detail}>
    <select className="field-input w-48 max-w-full" aria-label={label} value={appearance[name]}
      onChange={event => {
        const option = options.find(([key]) => String(key) === event.currentTarget.value)
        if (!option) return
        try {
          appearance.update({ [name]: option[0] })
          report(label + ' saved on this device.')
        } catch { report('Could not save ' + label.toLowerCase() + '. Check browser storage and try again.') }
      }}>
      {options.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
    </select>
  </SettingRow>
}

export function DevicePreferences({ general }: { general: boolean }) {
  const [message, report] = useState('')
  return <SettingsPage title={general ? 'General' : 'Appearance'} description={general
    ? 'Choose how Market Replay opens on this device.'
    : 'Changes apply immediately on this device. Colors saved on individual charts take priority.'}>
    {general ? <>
      <Preference report={report} name="language" label="Application language" detail="Choose the language for menus, settings and workspaces."
        options={[[ 'en', 'English' ], [ 'vi', 'Tiếng Việt' ]]} />
      <Preference report={report} name="startup" label="Startup workspace" detail="Open this workspace by default. Direct links still open their destination."
        options={[['home', 'Research home'], ['replay', 'Replay'], ['live', 'Live'], ['journal', 'Journal'], ['analytics', 'Analytics'], ['research', 'Research'], ['practice', 'Practice']]} />
      <p role="status" className="mt-4 text-ui-table text-muted">{message}</p>
    </> : <ThemeStudio />}
  </SettingsPage>
}

const fields = [
  { name: 'minDays', label: 'Minimum active days', detail: 'Minimum sample for new study rules.', min: 2, max: Number.MAX_SAFE_INTEGER, step: 1 },
  { name: 'minR', label: 'Net expectancy above · R', detail: 'Threshold in risk units for study rules and risk analysis.', min: 0, max: 10_000, step: 0.01 },
  { name: 'stressCents', label: 'Extra cents per side', detail: 'Additional cost per contract in Discovery and simulated paths.', min: 1, max: 1_000_000, step: 1 },
  { name: 'paths', label: 'Paths per method', detail: 'Run 100 to 10,000 paths for each simulation method.', min: 100, max: 10_000, step: 1 },
] as const

export function ResearchPreferences() {
  const defaults = useResearchDefaults()
  const [status, setStatus] = useState('')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    try {
      defaults.update({ minDays: Number(values.get('minDays')), minR: Number(values.get('minR')),
        stressCents: Number(values.get('stressCents')), paths: Number(values.get('paths')) })
      setStatus('Saved on this device')
    } catch { setStatus('Could not save. Check your inputs and browser storage.') }
  }
  return <SettingsPage title="Research defaults" description="Prefill new study and simulation forms. Existing rules, holdouts and recorded results stay unchanged.">
    <form onSubmit={submit} data-unsaved={status === 'Unsaved changes' || status.startsWith('Could not save')} onChange={() => setStatus('Unsaved changes')}>
      {fields.map(({ label, detail, name, min, max, step }) => <SettingRow key={name} label={label} detail={detail}>
        <input required aria-label={label} name={name} type="number" min={min} max={max} step={step}
          defaultValue={defaults[name]} className="field-input w-40 max-w-full text-right font-mono" />
      </SettingRow>)}
      <SettingRow label="Confidence levels" detail="Fixed by each research method.">
        <span className="text-ui-table text-muted">Cohort <strong className="font-mono text-ink">90%</strong> · Discovery <strong className="font-mono text-ink">95%</strong></span>
      </SettingRow>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="submit" className="primary-button">Save defaults</button>
        <span role="status" className="text-ui-table text-muted">{status}</span>
      </div>
    </form>
  </SettingsPage>
}
