import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { conditions, initialRule, keys, type Condition, type RuleSet } from '../../replay/pause-detectors'
import { applyPauseRule, pauseStore, seeded } from '../../replay/pause-rules'
import { useReplaySelector } from '../../replay/use-replay'
import { loadCatalog, type Playbook } from '../../research/records'
import { uiText } from '../../locale/text'
import { useDisclosure } from '../trading/disclosure'
import { challengeRoute } from '../../research/challenge-guard'

function RuleForm() {
  const { rule, warning, notice } = useSyncExternalStore(pauseStore.subscribe, pauseStore.get)
  const { symbol, playing, cursor, id } = useReplaySelector(s => ({ symbol: s.symbol, playing: s.playing, cursor: s.cursorTs, id: s.sessionId }))
  const [draft, setDraft] = useState(rule ?? initialRule)
  const [books, setBooks] = useState<Playbook[]>()
  const [mapped, setMapped] = useState<(Condition | '')[]>(rule?.book?.checks ?? [])
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [retry, setRetry] = useState(0)
  const book = books?.find(b => b.id === draft.book?.id)
  useEffect(() => {
    let live = true
    void loadCatalog().then(data => {
      if (live) setBooks(data.playbooks.filter(b => b.status !== 'Retired'))
    }, () => { if (live) setError('Cannot read the playbook library.') })
    return () => { live = false }
  }, [retry])
  function change(patch: Partial<RuleSet>) { setSaved(''); setDraft({ ...draft, ...patch }) }
  function selectBook(id: string) {
    const b = books?.find(v => v.id === id)
    setMapped(b ? b.rules.map(() => '') : [])
    change({ book: b ? { id, name: b.strategy + ' / ' + b.setup + ' · ' + b.version, checks: [] } : undefined })
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (playing) return
    try {
      const checks = mapped.filter((key): key is Condition => key !== '')
      if (draft.book && checks.length !== book?.rules.length) return
      applyPauseRule({ ...draft, book: draft.book && { ...draft.book, checks },
        volume: volume ? draft.volume : initialRule.volume, minutes: before ? draft.minutes : initialRule.minutes })
      setSaved('Pause rules enabled on this device.')
    } catch { setSaved('Check conditions and browser storage. Rules were not saved.') }
  }
  function disable() {
    try { applyPauseRule(); setSaved('Pause rules disabled.') }
    catch { setSaved('Cannot disable saved rules. Check browser storage.') }
  }
  const volume = draft.terms.includes('volume') || mapped.includes('volume')
  const before = draft.terms.includes('before') || mapped.includes('before')
  return <form onSubmit={submit} className="branch-desk">
    <div className="flex flex-wrap items-center gap-3"><strong>{rule ? 'Auto-pause on' : 'Auto-pause off'}</strong>
      <span>{symbol?.symbol} · {symbol?.ranges['5s'] ? '5s' : '1m'} native</span>
      {rule && <button type="button" className="secondary-button" disabled={playing} onClick={disable}>Disable rules</button>}
    </div>
    {rule && <p>{[...rule.terms.map(k => uiText(conditions[k])), rule.book?.name].filter(Boolean).join(' ' + rule.mode + ' ')}</p>}
    {notice && rule && symbol && seeded(symbol.symbol, id, cursor) && notice.bar.ts === cursor &&
      <p>Last pause: {notice.reasons.map(k => k === 'book' ? rule.book?.name : uiText(conditions[k])).join(' + ')}</p>}
    {warning && <p role="alert">{warning}</p>}
    <div className="station-choices">
      <label>Check on<select value={draft.timeframe} onChange={e => change({ timeframe: e.target.value === '1m' ? '1m' : 'native' })}>
        <option value="native">Native bars</option><option value="1m">Complete minutes</option></select></label>
      <label>Match<select value={draft.mode} onChange={e => change({ mode: e.target.value === 'OR' ? 'OR' : 'AND' })}>
        <option value="OR">OR · any condition</option><option value="AND">AND · all conditions</option></select></label>
    </div>
    <fieldset className="station-choices"><legend className="mb-2 font-medium">Market conditions</legend>
      {keys.map(k => <label key={k}><input className="accent-active" type="checkbox" checked={draft.terms.includes(k)}
        onChange={e => change({ terms: e.target.checked ? [...draft.terms, k] : draft.terms.filter(t => t !== k) })} />{uiText(conditions[k])}</label>)}
    </fieldset>
    <label>Playbook setup<select className="ml-2 max-w-full bg-surface-2 p-2" value={draft.book?.id ?? ''} onChange={e => selectBook(e.target.value)}>
      <option value="">No playbook</option>
      {draft.book && !book && <option value={draft.book.id}>{draft.book.name}</option>}
      {books?.map(b => <option key={b.id} value={b.id}>{b.strategy} / {b.setup} · {b.version}</option>)}
    </select></label>
    {error && <p role="alert">{error} <button type="button" onClick={() => { setError(''); setRetry(n => n + 1) }}>Retry</button></p>}
    {!books && !error && <p role="status">Loading playbooks…</p>}
    {books?.length === 0 && <p>No active playbooks. <a href="/research?playbooks=1" className="text-active-bright">Manage playbooks</a></p>}
    {book && <><p>Assign a market condition to each check. All checks must pass together. The setup counts as one condition above. Text is not interpreted automatically.</p>
      <div className="station-choices">{book.rules.map((name,i) => <label className="break-words" key={i}>{name}
        <select required value={mapped[i] ?? ''} onChange={e => {
          setSaved('')
          setMapped(mapped.map((v,j) => i === j ? e.target.value as Condition : v))
        }}>
          <option value="">Choose a condition</option>
          {keys.map(k => <option key={k} value={k}>{uiText(conditions[k])}</option>)}
        </select></label>)}</div></>}
    <div className="station-choices">
      {volume && <label>Volume above<input type="number" className="w-28 bg-surface-2 p-2" required min={0} max={1e11} value={Number.isNaN(draft.volume) ? '' : draft.volume} onChange={e => change({ volume: e.target.valueAsNumber })} /></label>}
      {before && <label>Minutes before 09:30 NY<input type="number" className="w-20 bg-surface-2 p-2" required min={1} max={120} value={Number.isNaN(draft.minutes) ? '' : draft.minutes} onChange={e => change({ minutes: e.target.valueAsNumber })} /></label>}
      <label>Side for opportunity census<select value={draft.direction} onChange={e => change({ direction: e.target.value === 'long' ? 'long' : 'short' })}>
        <option value="long">Long</option><option value="short">Short</option></select></label>
    </div>
    <div className="flex flex-wrap items-center gap-3"><button className="primary-button" disabled={playing || !draft.terms.length && !draft.book || !!draft.book && !book}>Apply pause rules</button>
      {playing && <span>Pause replay to apply changes.</span>}{saved && <span role="status">{uiText(saved)}</span>}</div>
    <p>Checks run on each complete clock bar during playback, even at high speed. Resume to continue. Manual steps and jumps do not trigger rules.</p>
    <details><summary className="cursor-pointer text-active-bright">How conditions work</summary>
      <p>PDH and PDL use the last complete weekday 09:30–16:00 New York range, rolling at 18:00. An incomplete prior session disables its levels. VWAP uses volume-weighted HLC3 since 18:00 or 09:30 with no missing bars. Return means reaching or crossing from the previous close’s side.</p>
      <p>Sweeps pierce and close back inside. The 20-bar sweep requires one breached extreme. A breakout closes outside that range. An FVG separates the first and third ranges of three consecutive bars. The open reminder checks the selected weekday minute once, not an exchange holiday calendar.</p>
    </details>
  </form>
}

export function PauseRules() {
  const { blind, sealed, evaluation } = useDisclosure()
  return blind || sealed || evaluation || challengeRoute ? null : <RuleForm />
}
