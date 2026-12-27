import { useRef, useState, type FormEvent, type ReactElement } from 'react'
import { chartTimezoneDateTimeValue, chartTimezoneTimestampFromDateTimeValue, timezoneLabel, type ChartTimezone } from '../../replay/chart-timezone'
import { SessionModal } from './SessionModal'

interface ReplaySessionDialogProps {
  mode: 'new' | 'save'
  initialTimestamp?: number
  timezone: ChartTimezone
  onClose: () => void
  onSubmit: (name: string, timestamp?: number) => Promise<void> | void
}

export function ReplaySessionDialog({ mode, initialTimestamp, timezone, onClose, onSubmit }: ReplaySessionDialogProps): ReactElement {
  const [name, setName] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const length = Array.from(name.trim()).length
  const [dateTime, setDateTime] = useState(() => chartTimezoneDateTimeValue(initialTimestamp ?? Math.floor(Date.now() / 1000), timezone))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = mode === 'new' ? 'New replay session' : 'Save replay session'

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName || length > 80) {
      setError(trimmedName ? 'Use at most 80 characters.' : 'Enter a session name.')
      input.current?.focus()
      return
    }
    const timestamp = mode === 'new' ? chartTimezoneTimestampFromDateTimeValue(dateTime, timezone) : undefined
    if (mode === 'new' && timestamp === null) { setError('Choose a valid replay start date and time.'); return }
    setBusy(true)
    setError(null)
    try { await onSubmit(trimmedName, timestamp ?? undefined); onClose() } catch { setError('The session could not be saved. Please try again.') } finally { setBusy(false) }
  }

  return (
    <SessionModal title={title} busy={busy} onClose={onClose}
      subtitle={mode === 'new' ? 'Choose the starting bar for this saved replay.' : 'Keep this temporary replay and its trade history.'}>
      <form onSubmit={event => void submit(event)} className="overflow-y-auto p-4 sm:p-5">
        <label className="block text-ui-body font-medium text-ink">Session name
          <input ref={input} aria-invalid={length > 80 || (!!error && !name.trim())} aria-required="true" value={name} onChange={event => { setName(event.target.value); setError(null) }} placeholder="e.g. NQ opening range" className="field-input mt-2 w-full" />
          {length >= 60 && <span aria-hidden="true" className={'mt-1 block text-right font-mono text-ui-meta ' + (length > 80 ? 'text-loss-bright' : 'text-muted')}>{length}/80</span>}
        </label>
        {mode === 'new' && <label className="mt-4 block text-ui-body font-medium text-ink">Replay start <span className="text-ui-meta text-muted">({timezoneLabel(timezone)})</span>
          <input type="datetime-local" aria-label="Replay start" value={dateTime} onChange={event => { setDateTime(event.target.value); setError(null) }} className="field-input mt-2 w-full" />
        </label>}
        {error && <p role="alert" className="mt-3 text-ui-body text-loss-bright">{error}</p>}
        <footer className="mt-5 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} disabled={busy} className="secondary-button">Cancel</button>
          <button type="submit" disabled={busy} className="primary-button">{busy ? 'Saving…' : mode === 'new' ? 'Start replay' : 'Save session'}</button>
        </footer>
      </form>
    </SessionModal>
  )
}
