import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { replaySessionDisplayName } from '../sources/source-name'
import { comparisonSources, comparisonStats, lockedRows, sourceRows, type ComparisonSource } from './comparison-data'
import { cash, keyOf } from './ResearchTables'
import { loadBatches, type Batch, type Catalog } from './records'
import { Evidence, dateOf, type Group } from './risk-evidence'
import { dayOf, defaultSeed } from './risk-paths'
import { contextsFor, type LabProps } from './workbench'

interface Pair {
  catalog: Catalog
  baseline: ComparisonSource
  variant: ComparisonSource
  inspect: LabProps['inspect']
}

function describe(source: ComparisonSource, byStudy: boolean): string {
  const { study, sessions } = source
  if (study && byStudy) return study.strategy + ' / ' + study.version + ' · ' + sessions.length + (sessions.length === 1 ? ' session' : ' sessions')
  const session = sessions[0]
  return (study ? study.strategy + ' / ' + study.version : session.kind) + ' · ' + replaySessionDisplayName(session) + ' · ' + session.symbol
}

function warnings(batches: Batch[]): string[] {
  const notes: string[] = []
  if (batches.some(b => b.changed)) notes.push('Source data or execution costs differ from enrollment or could not be verified.')
  if (batches.some(b => b.session.rewound || b.rewound.length)) notes.push('Rewinds recorded. Only active trades count.')
  if (batches.some(b => b.session.status !== 'stopped')) notes.push('Open sessions can still change.')
  const sessions = batches.map(b => b.session).sort((a, b) => a.startTs - b.startTs)
  if (sessions.some((s, i) => i > 0 && Math.floor(s.startTs / 86400) <= Math.floor(sessions[i - 1].cursorTs / 86400))) {
    notes.push('Sessions on this side share dates. Replayed trades may count the same market move twice.')
  }
  return notes
}

async function loadPair({ catalog, baseline, variant }: Omit<Pair, 'inspect'>, signal: AbortSignal) {
  const sessions = [...baseline.sessions, ...variant.sessions]
  if (baseline.phase !== variant.phase || new Set(sessions.map(s => s.id)).size !== sessions.length) {
    throw new Error('Choose distinct sources in the same phase.')
  }
  const batches = await loadBatches(sessions, [...baseline.pins, ...variant.pins], signal)
  signal.throwIfAborted()
  async function cohort(source: ComparisonSource, members: Batch[]) {
    const rows = sourceRows(source, members, catalog.plans)
    const needsMarket = source.study?.condition?.some(([k]) => k !== 'side' && k !== 'setup')
    const points = needsMarket ? await contextsFor(rows, signal) : undefined
    signal.throwIfAborted()
    const matched = lockedRows(rows, source.study, row => points?.get(keyOf(row)))
    return { rows: matched, total: rows.length, notes: warnings(members), condition: source.study?.condition }
  }
  const split = baseline.sessions.length
  return Promise.all([cohort(baseline, batches.slice(0, split)), cohort(variant, batches.slice(split))])
}

type Cohorts = Awaited<ReturnType<typeof loadPair>>
interface ResultProps {
  cohorts: Cohorts
  extra: number
  inspect: LabProps['inspect']
}

function Summary({ name, cohort }: { name: string; cohort: Cohorts[number] }): ReactElement {
  const { rows, total, notes, condition } = cohort
  return <p><strong>{name}</strong> · {rows.length} of {total} closes
    {rows.length > 0 && <> · {dateOf(rows[0])} to {dateOf(rows[rows.length - 1])}</>}
    {condition && <> · Locked: {condition.map(([k, v]) => k + ' = ' + v).join(' + ')}</>}
    {' '}{notes.join(' ')}</p>
}

function Difference({ result }: { result: ReturnType<typeof comparisonStats> }): ReactElement {
  const { baseline, variant, common, baseTotal, variantTotal, mean, interval } = result
  const totals: [string, number, number][] = [
    ['Recorded', baseline.recorded, variant.recorded],
    ['After extra costs', baseline.stats.net, variant.stats.net],
  ]
  if (common.size) totals.push(['Shared days after costs', baseTotal, variantTotal])
  return <><div className="lab-table"><table aria-label="Net P&L comparison">
    <thead><tr><th>Net P&amp;L</th><th>Baseline</th><th>Variant</th><th>Variant − baseline</th></tr></thead>
    <tbody>{totals.map(([label, a, b]) => <tr key={label}><td>{label}</td><td>{cash(a)}</td><td>{cash(b)}</td>
      <td>{cash(b - a)}</td></tr>)}</tbody>
  </table></div>
    <p className="lab-flag">{common.size} shared UTC exit days · {baseline.stats.days - common.size} baseline only · {variant.stats.days - common.size} variant only.
      {mean !== null && <> Mean difference per shared day: <strong>{cash(mean)}</strong> after extra costs.</>}
      {interval ? <> 90% paired interval: {cash(interval[0])} to {cash(interval[1])}.</> : ' Need at least two shared days for a paired interval.'}</p>
    <p>Only dates with closes on both sides are paired. Missing days never count as zero.
      {interval && <> We resample whole daily differences 2,000 times (seed {defaultSeed}). Few dates or correlated days can make this interval misleading.</>}
      {' '}Shared dates do not imply identical trades, instruments, sizing or time at risk. Full totals can cover different periods.</p>
  </>
}

function Result({ cohorts: [a, b], extra, inspect }: ResultProps): ReactElement {
  const result = useMemo(() => {
    try { return comparisonStats(a.rows, b.rows, extra) }
    catch (err) { return String(err) }
  }, [a, b, extra])
  if (typeof result === 'string') return <p role="alert">{result}</p>
  const { common } = result
  const groups: Group[] = [['Baseline', a.rows], ['Variant', b.rows]]
  if (common.size) {
    groups.push(['Baseline · shared days', common.size === result.baseline.stats.days ? a.rows : a.rows.filter(row => common.has(dayOf(row)))],
      ['Variant · shared days', common.size === result.variant.stats.days ? b.rows : b.rows.filter(row => common.has(dayOf(row)))])
  }
  return <section aria-label="Comparison results">
    <Summary name="Baseline" cohort={a} /><Summary name="Variant" cohort={b} />
    {a.rows.length && b.rows.length ? <Difference result={result} /> :
      <p>No matching closes on one or both sides. Choose another source to estimate a difference.</p>}
    <h2>Full samples after extra costs</h2>
    <p>Each side keeps its own recorded costs plus {extra}¢ per contract per side. Trade reviews show the original fills.</p>
    <Evidence groups={groups} stats={[["Baseline", result.baseline.stats], ["Variant", result.variant.stats]]} inspect={inspect} />
  </section>
}

function Run(pair: Pair): ReactElement {
  const [request, setRequest] = useState(0)
  const [report, setReport] = useState<Cohorts | string>()
  const [extra, setExtra] = useState('0')
  const { baseline, variant, catalog, inspect } = pair
  const pending = request > 0 && !report
  const cents = Number(extra)
  const valid = extra !== '' && Number.isSafeInteger(cents) && cents >= 0 && cents <= 1000000
  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    void loadPair({ catalog, baseline, variant }, controller.signal).then(value => {
      if (!controller.signal.aborted) setReport(value)
    }, err => { if (!controller.signal.aborted) setReport(String(err)) })
    return () => controller.abort()
  }, [request, catalog, baseline, variant])
  return <><div className="lab-row">
    <label>Comparison stress · cents / side / contract<input type="number" value={extra} min={0} max={1000000} step={1}
      onChange={e => setExtra(e.target.value)} /></label>
    <button className="primary-button" disabled={!valid || pending} onClick={() => { setReport(undefined); setRequest(v => v + 1) }}>Compare sources</button>
    {pending && <span role="status">Loading both journals…</span>}
  </div>
    {!valid && <p role="alert">Use 0 to 1,000,000 whole cents.</p>}
    {typeof report === 'string' ? <p role="alert">{report}</p> : report && valid && <Result cohorts={report} extra={cents} inspect={inspect} />}
  </>
}

export function Comparison({ study, phase, catalog, batches, pins, inspect }: LabProps): ReactElement {
  const mode = study ? 'studies' : pins.length ? 'pinned' : 'unassigned'
  const scope = mode === 'unassigned' ? 'Discovery' : phase
  const options = useMemo(() => comparisonSources(catalog, scope, mode), [catalog, scope, mode])
  const [base, setBase] = useState(study?.id ?? batches[0]?.session.id)
  const [other, setOther] = useState('')
  const baseline = options.find(s => s.id === base) ?? options[0]
  const variant = options.find(s => s.id === other && s !== baseline) ?? options.find(s => s !== baseline)
  return <section>
    <h2>{mode === 'unassigned' ? 'Unassigned sessions' : phase + (study ? ' strategies' : ' sessions')}</h2>
    <p>Compare active journals with locked conditions, without journal filters. Exploratory only: repeated comparisons and overlap with training dates can bias results.</p>
    {!baseline || !variant ? <p>Need two {study ? 'strategy versions' : mode === 'pinned' ? 'enrolled sessions' : 'unassigned sessions'} in this view.
      {mode !== 'unassigned' && ' Missing or conflicting assignments are excluded. Holdouts must be locked and revealed.'}</p> : <>
      <div className="lab-grid"><label>Baseline<select value={baseline.id} onChange={e => setBase(e.target.value)}>
        {options.map(s => <option key={s.id} value={s.id}>{describe(s, !!study)}</option>)}
      </select></label><label>Variant<select value={variant.id} onChange={e => setOther(e.target.value)}>
        {options.map(s => <option key={s.id} value={s.id} disabled={s === baseline}>{describe(s, !!study)}</option>)}
      </select></label></div>
      <Run key={JSON.stringify([mode, phase, baseline.id, variant.id])} {...{ baseline, variant, catalog, inspect }} />
    </>}
  </section>
}
