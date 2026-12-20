import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { useResearchDefaults } from '../store/research-defaults'
import { HypothesisComparison, PinHypothesis, PinnedRules } from './Hypotheses'
import { useHypotheses, pinLimit, type Pins } from './use-hypotheses'
import { IntervalMark } from './IntervalMark'
import { useAdvanced } from './lab-view'
import { EvidenceTable, cash, keyOf } from './ResearchTables'
import { conditionLabel, featureLabel, tone } from './research-format'
import { measure, type Row, type WindowStats } from './metrics'
import { saveRecord, type Experiment } from './records'
import type { LabProps } from './workbench'
import { confluence, discover, indexFeatures, matchesCondition, prepare,
  type Condition, type Finding, type Search } from './discovery-core'

const r = (value: number | null): string => value === null ? '—' : (value > 0 ? '+' : '') + value.toFixed(3) + 'R'
const day = (ts: number): string => new Date(ts * 1000).toISOString().slice(0, 10)

export function Discovery(props: LabProps): ReactElement {
  if (!props.study) return <p>Open an experiment and pin Discovery sessions to search for conditions.</p>
  if (props.study.condition) return <p>This version already has a locked condition. Use the original experiment for new searches.</p>
  const ids = new Set(props.pins.filter(p => p.experimentId === props.study?.id && p.phase === 'Discovery').map(p => p.sessionId))
  if (props.phase !== 'Discovery' || props.all.some(row => row.phase !== 'Discovery' || !ids.has(row.sessionId))) {
    return <p>Automatic searches are limited to pinned Discovery data. Other phases are reserved for testing.</p>
  }
  return <Analysis {...props} rows={props.all} automatic />
}

export function Confluence(props: LabProps): ReactElement {
  if (props.phase !== 'Discovery' || props.pins.some(p => p.phase !== 'Discovery')) {
    return <p>Choose the Discovery phase to explore confluence. Later phases are reserved for locked rules.</p>
  }
  return <Analysis {...props} automatic={false} />
}

interface AnalysisProps extends LabProps { automatic: boolean }
interface Run { search: Search; rows: Row[]; contexts: LabProps['contexts']; through: number; id: string }
const noFindings: Finding[] = []

function Analysis(props: AnalysisProps): ReactElement {
  const { rows, contexts, automatic, study, batches } = props
  const { stressCents } = useResearchDefaults()
  const index = useMemo(() => indexFeatures(rows.map(row => ({ row, context: contexts.get(keyOf(row)) }))), [rows, contexts])
  const [selected, setSelected] = useState<Condition>([])
  const [run, setRun] = useState<Run>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const minDays = Math.max(10, study?.minDays ?? 10)
  const through = batches.reduce((end, b) => Math.max(end, b.session.cursorTs), rows.at(-1)?.exitTs ?? 0)
  const current = run?.rows === rows && run.contexts === contexts ? run : undefined
  const scope = study ? 'study:' + study.id : 'sessions:' + JSON.stringify(batches.map(b => b.session.id))
  const hypotheses = useHypotheses((automatic ? 'edge:' : 'confluence:') + scope, current?.search.findings ?? noFindings)
  const terms = selected.filter(([k,v]) => index.terms.some(t => t.pair[0] === k && t.pair[1] === v))
  if (!rows.length) return <p>No closed trades in this sample.</p>
  if (rows.some(row => row.rewoundAt || row.phase !== 'Discovery')) return <p>Return to the active Discovery ledger to compare conditions.</p>
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const extraCents = Number(new FormData(event.currentTarget).get('stress'))
    setBusy(true); setError(''); setRun(undefined)
    try {
      if (!Number.isInteger(extraCents) || extraCents < 1 || extraCents > 1000000) throw new Error('Enter whole cents from 1 to 1,000,000.')
      const design = prepare(rows, minDays, extraCents, automatic ? index.familySize : 1 + 2 * terms.length)
      const id = crypto.randomUUID()
      if (study) {
        const criteria = JSON.stringify({ phase: 'Discovery', method: 'paired-UTC-exit-jackknife/Bonferroni-95/v1',
          mode: automatic ? 'all singles + cross-feature pairs' : 'confluence vs singles and baseline',
          scope: automatic ? 'unfiltered' : 'selection', rows: rows.length, through, ...design.design,
          features: automatic ? [...new Set(index.terms.map(t => t.pair[0]))].sort() : terms })
        const record = { type: 'filter' as const, experimentId: study.id, id, updatedAt: Date.now(), criteria }
        await saveRecord(record)
        props.onFilterSaved?.(record)
      }
      const search = automatic ? discover(index, design) : confluence(index, design, terms)
      setRun({ search, rows, contexts, id, through })
    } catch (err) { setError(String(err)) } finally { setBusy(false) }
  }
  return <>
    {!current && <div className="lab-brief" role="group" aria-label="Result summary">
      <strong>{rows.length} trades · {automatic ? index.familySize + ' possible comparisons' : terms.length + ' selected features'}</strong>
      <span>{automatic ? 'Next: search the full Discovery sample, ignoring journal filters.' : 'Next: pick at least two features to compare their overlap.'}</span>
    </div>}
    {!current && <p>Exploration only. Repeated searches may overfit. Validate on untouched sessions.</p>}
    {batches.some(b => b.changed || b.rewound.length || b.session.rewound) && <p className="lab-flag">This sample has revisions, missing cost pins or data changes. Treat its results as exploratory only.</p>}
    <form onSubmit={submit} onChange={() => setRun(undefined)}>
      {!automatic && <Picker options={index.terms.map(t => t.pair)} selected={terms} onChange={setSelected} busy={busy} />}
      <div className="lab-row lab-run">
        <label>Extra cents / side / contract<input name="stress" type="number" required min={1} max={1000000} defaultValue={stressCents} disabled={busy} /></label>
        <button className="primary-button" disabled={busy || (!automatic && terms.length < 2)}>{busy ? 'Recording…' : automatic ? 'Search Discovery' : 'Compare conditions'}</button>
        <small>{minDays} UTC exit days required for matches and nonmatches. {study ? 'Each run is recorded.' : 'Standalone journal · not recorded.'}</small>
      </div>
    </form>
    {error && <p role="alert">Analysis unavailable: {error}</p>}
    {hypotheses.unsaved && <p role="alert">Could not save pins in this browser.</p>}
    {!current && <PinnedRules pins={hypotheses} />}
    {current ? <Results key={current.id} {...props} run={current} hypotheses={hypotheses} /> : <details><summary>Methodology</summary>
      <p>Uses side, inferred pre-entry setup, market labels and trend alignment. Unavailable labels and terms over 100 characters cannot match. Missing observations remain in the baseline.</p>
    </details>}
  </>
}

interface PickerProps { options: Condition; selected: Condition; onChange: (terms: Condition) => void; busy: boolean }
function Picker({ options, selected, onChange, busy }: PickerProps): ReactElement {
  const fields = new Map<string, string[]>()
  for (const [key, value] of options) {
    const levels = fields.get(key)
    if (levels) levels.push(value)
    else fields.set(key, [value])
  }
  if (fields.size < 2) return <p>At least two observed features are needed. Add a planned setup or market snapshot.</p>
  return <div className="lab-grid">{[...fields].map(([key, levels]) => {
    const value = selected.find(([k]) => k === key)?.[1] ?? ''
    return <label key={key}>{featureLabel(key)}<select value={value} disabled={busy || (!value && selected.length >= 10)} onChange={e => {
      const others = selected.filter(([k]) => k !== key)
      onChange(e.target.value ? [...others, [key, e.target.value]] : others)
    }}><option value="">Any</option>{levels.sort().map(v => <option key={v}>{v}</option>)}</select></label>
  })}</div>
}

interface ResultProps extends AnalysisProps { run: Run; hypotheses: Pins }
function Results(props: ResultProps): ReactElement {
  const { run, automatic } = props
  const { findings, design, baseline, skipped, singles } = run.search
  const [limit, setLimit] = useState(40)
  const [advanced, setAdvanced] = useAdvanced()
  const pins = props.hypotheses
  const results = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<Finding>()
  const details = useRef<HTMLElement>(null)
  const [candidatesOnly, setCandidatesOnly] = useState(false)
  const [query, setQuery] = useState('')
  const { candidates, extent } = useMemo(() => {
    let count = 0, maximum = 0
    for (const f of findings) {
      if (f.status === 'Discovery candidate') count++
      if (f.interval) maximum = Math.max(maximum, Math.abs(f.interval[0]), Math.abs(f.interval[1]))
    }
    return { candidates: count, extent: maximum }
  }, [findings])
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!candidatesOnly && !term) return findings
    return findings.filter(f => (!candidatesOnly || f.status === 'Discovery candidate') &&
      (!term || conditionLabel(f.condition).toLowerCase().includes(term) || conditionLabel(f.reference).toLowerCase().includes(term)))
  }, [findings, query, candidatesOnly])
  const origin = useRef<HTMLButtonElement>(null)
  function select(finding: Finding, button: HTMLButtonElement) {
    origin.current = button
    if (finding === active) focusEvidence(details.current)
    else setActive(finding)
  }
  return <>
    <div className="lab-brief lab-discovery-summary" role="group" aria-label="Result summary">
      <div><strong>{candidates} Discovery {candidates === 1 ? 'candidate' : 'candidates'}</strong>
        <span role="status">{baseline.count} trades · {baseline.eligible} with R · {baseline.blocks.size} UTC exit dates with R · {design.familySize} comparisons</span>
      </div>
      {candidates > 0 ? <button onClick={() => {
        setCandidatesOnly(true); setQuery(''); setLimit(40); setActive(undefined); focusEvidence(results.current)
      }}>Review candidates</button> : <span>Next: check day coverage and stress sensitivity.</span>}
    </div>
    <div className="lab-row lab-baseline">
      <span>Baseline <strong className={tone(baseline.mean)}>{r(baseline.mean)}</strong></span>
      <span>Stressed baseline <strong>{r(baseline.stressed)}</strong> (+{cash(design.extraCents)} / side / contract)</span>
      {automatic && <small>{singles} singles · {skipped} below support or empty</small>}
    </div>
    <p className="lab-caveat">Exploration only. Repeated searches can overfit. Validate on untouched sessions. Family 95% intervals adjust for this run only and assume independent days.</p>
    <HypothesisComparison pins={pins} select={select} format={r} />
    {!findings.length ? <p>No comparison has {design.minDays} distinct UTC exit dates on each side. Collect more independent days or vary the observed conditions.</p> : <>
      <div className="lab-row lab-findings" tabIndex={-1} ref={results}>
        <input type="search" aria-label="Find conditions" placeholder="Find conditions" value={query} onChange={e => { setQuery(e.target.value); setLimit(40); setActive(undefined) }} />
        <button aria-pressed={candidatesOnly} onClick={() => { setCandidatesOnly(!candidatesOnly); setLimit(40); setActive(undefined) }}>Candidates only</button>
        <button aria-pressed={advanced} onClick={() => setAdvanced(!advanced)}>Advanced columns</button>
        <small>{visible.length} results · Pin up to {pinLimit} to compare</small>
        <details><summary>Methodology · How to read these estimates</summary>
        <p>Features: direction, inferred pre-entry setup, market labels and trend alignment. Missing observations remain in the baseline. Unavailable labels and terms over 100 characters cannot match.</p>
        <p>Lift is the difference in mean R from the named reference. {baseline.blocks.size > 1 && <>Early / late splits at {day(design.splitDay * 86400)} UTC.</>}</p>
        <p>Approximate family-wide 95% lift intervals and two-sided p-values use Bonferroni across this run, including unsupported comparisons. This does not correct for repeated runs or earlier choices.</p>
        <p>We remove each UTC exit date from both means together and estimate the standard error by jackknife. Student reference degrees of freedom use the smaller of matched and unmatched day counts minus one. Days are assumed independent; serial dependence or heavy tails can invalidate these bounds.</p>
        <p>Candidates need positive corrected lower lift, positive mean and lift under stress, positive lift in both halves, at least {Math.ceil(design.minDays / 3)} matched and unmatched days per half, complete R and unambiguous fills. These checks do not establish an edge. A dash indicates unavailable evidence.</p>
        </details>
      </div>
      {visible.length ? <div className="lab-table lab-numeric lab-findings-table"><table aria-label="Conditional expectancy and incremental lift">
        <thead><tr><th>Condition</th>{(!automatic || advanced) && <th>Reference</th>}<th>Trades</th><th>Mean R</th><th>Max DD</th><th>Lift</th><th>95% family lift</th><th>Evidence</th>
          {advanced && ['R eligible','Days in / out','Win rate','Adjusted p','Early / late lift','Stressed mean / lift'].map(h => <th key={h}>{h}</th>)}
        </tr></thead>
        <tbody>{visible.slice(0, limit).map((f,i) => <tr key={i} data-active={active === f} onClick={e => select(f, e.currentTarget.querySelector('button')!)}>
          <td><div className="lab-rule-name"><button className="lab-cell" aria-pressed={active === f} onClick={e => { e.stopPropagation(); select(f, e.currentTarget) }}>{conditionLabel(f.condition)}</button>
            <PinHypothesis pins={pins} finding={f} /></div></td>
          {(!automatic || advanced) && <td className="lab-wrap">{conditionLabel(f.reference)}</td>}
          <td>{f.sample.count}</td><td>{r(f.sample.mean)}</td><td>{f.sample.count ? cash(f.sample.drawdown) : '—'}</td>
          <td className={tone(f.lift)}>{r(f.lift)}</td>
          <td>{f.interval ? <div className="lab-lift"><IntervalMark bounds={f.interval} value={f.lift} extent={extent} />
            <small>{f.interval.map(r).join(' … ')}</small></div> : '—'}</td>
          <td className={f.status === 'Discovery candidate' ? 'text-active-bright' : 'text-muted'}>{f.status}</td>
          {advanced && <><td>{f.sample.eligible}</td><td>{f.days} / {f.otherDays}</td>
            <td>{f.sample.count ? (100 * f.sample.wins / f.sample.count).toFixed(1) + '%' : '—'}</td>
            <td>{f.adjustedP?.toPrecision(3) ?? '—'}</td>
            <td>{r(f.early)} / {r(f.late)}</td><td>{r(f.sample.stressed)} / {r(f.stressLift)}</td></>}
        </tr>)}</tbody>
      </table></div> : <p>No matching conditions. Clear the search or include non-candidates.</p>}
      {visible.length > limit && <button onClick={() => setLimit(limit + 40)}>Show more comparisons</button>}
      {active && <Evidence key={findings.indexOf(active)} {...props} finding={active} details={details} back={() => { setActive(undefined); origin.current?.focus() }} />}
    </>}
  </>
}

function focusEvidence(node: HTMLElement | null) {
  if (node) {
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'start' })
  }
}

interface EvidenceProps extends ResultProps { finding: Finding; back: () => void; details: { current: HTMLElement | null } }
function Evidence({ back, details, rows, contexts, run, inspect, finding, study, automatic, refresh }: EvidenceProps): ReactElement {
  const [limit, setLimit] = useState(40)
  const { condition, reference } = finding
  useEffect(() => { focusEvidence(details.current) }, [details, finding])
  const { matches, samples } = useMemo(() => {
    const cost = run.search.design.extraCents
    const filter = (terms: Condition): Row[] => rows.filter(row => matchesCondition(row, contexts.get(keyOf(row)), terms))
    const matches = filter(condition)
    const base = reference.length ? filter(reference) : rows
    const samples: [string, WindowStats][] = [['Reference', measure(base)], ['Condition', measure(matches)],
      ['Reference + stress', measure(base, cost)], ['Condition + stress', measure(matches, cost)]]
    return { matches, samples }
  }, [condition, reference, contexts, rows, run])
  return <section className="lab-detail" tabIndex={-1} ref={details} aria-label="Finding details">
    <div className="lab-row"><h2>{conditionLabel(condition)}</h2><button className="lab-actions" onClick={back}>Back to results</button></div>
    <p className="lab-caveat">Exploratory only. {automatic && study ? 'Next: review the trades, then lock a new version for independent validation.' : 'Next: check the overlap against each reference on fresh data.'}</p>
    <p>{finding.status} · Lift {r(finding.lift)} · Family 95% {finding.interval?.map(r).join(' … ') ?? '—'} · Adjusted p {finding.adjustedP?.toPrecision(3) ?? '—'} · Days in / out {finding.days} / {finding.otherDays}</p>
    <p>Reference: {conditionLabel(reference)}. Intervals below describe each sample separately, without search correction. Use the paired bounds above to compare them.</p>
    <EvidenceTable samples={samples} />
    {matches.length ? <details><summary>Inspect {matches.length} matching trades</summary>
      {matches.slice(-limit).reverse().map(row => <div className="lab-row" key={keyOf(row)}>
        <button onClick={() => inspect(row)}>{day(row.entryTs)} UTC · {row.symbol} {row.side} · {row.id.slice(-8)}</button>
        <small>{row.title} · {row.plan?.setup ?? 'No linked plan'} · {cash(row.realizedCents)} · {r(row.rMultiple)}</small></div>)}
      {matches.length > limit && <button onClick={() => setLimit(limit + 40)}>Show more trades</button>}
    </details> : <p>No trades match the full intersection.</p>}
    {automatic && study && <Lock study={study} run={run} condition={condition} refresh={refresh} />}
  </section>
}

interface LockProps { study: Experiment; condition: Condition; run: Run; refresh: LabProps['refresh'] }
function Lock({ study, condition, run, refresh }: LockProps): ReactElement {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function lock(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const version = String(new FormData(event.currentTarget).get('version')).trim()
    setBusy(true); setError('')
    try {
      const id = crypto.randomUUID()
      await saveRecord({ ...study, id, updatedAt: Date.now(), version, condition, discoveryThrough: run.through,
        hypothesis: 'Prospective test of ' + condition.map(([k,v]) => k + ': ' + v).join(' + ') + ' · source ' + study.id + ' · search ' + run.id,
        minDays: run.search.design.minDays })
      refresh(id, 'Validation')
    } catch (err) { setError(String(err)); setBusy(false) }
  }
  return <details><summary>Create strategy from finding</summary>
    <p>Lock {conditionLabel(condition)} on a new version of {study.strategy}. Keep the source rules and risk limits, require {run.search.design.minDays} days, and start with no enrolled sessions. Test on an untouched replay after {day(run.through)} UTC. This is a hypothesis, not an out-of-sample result.</p>
    <form className="lab-row" onSubmit={lock}><label>New version<input required name="version" maxLength={32} /></label>
      <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Lock and open Validation'}</button></form>
    {error && <p role="alert">Could not lock version: {error}</p>}
  </details>
}
