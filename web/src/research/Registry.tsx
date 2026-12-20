import { useMemo, useState, type ReactElement } from 'react'
import { cash, EvidenceTable } from './ResearchTables'
import { conditionLabel } from './research-format'
import { parseResult, type Result } from './notebook-results'
import { phases, type Catalog, type Experiment, type Phase } from './records'
import { history, registryStatus, toolLink, utc, value, type Receipt } from './registry-history'
import { RecordForm, type Scope } from './registry-controls'
import type { RegistryInput, RegistryOutput } from './registry-core'
import { ordered, useAccess, visibleSource } from './registry-scope'
import { useReviewWorker } from './review-worker'
import type { LabProps } from './workbench'

const worker = () => new Worker(new URL('./registry-worker.ts', import.meta.url), { type: 'module' })
const title = (s: Experiment) => s.strategy + ' / ' + s.version
interface IndexProps { catalog: Catalog; study?: Experiment }

function Index({ catalog, study }: IndexProps): ReactElement {
  const [term, search] = useState('')
  const records = useMemo(() => catalog.studies.map(s => ({ study: s, status: registryStatus(catalog, s.id) })).reverse(), [catalog])
  const matches = records.filter(r => (title(r.study) + ' ' + r.study.hypothesis + ' ' + r.status).toLowerCase().includes(term.toLowerCase().trim()))
  return <section>
    <div className="lab-row"><h2>All experiments · {records.length}</h2>
      <label>Find a version or verdict<input type="search" value={term} onChange={e => search(e.target.value)}/></label></div>
    {matches.length ? <div className="lab-table"><table aria-label="Version registry">
      <thead><tr><th>Strategy / version</th><th>Latest decision · stage</th><th>Locked · UTC</th></tr></thead>
      <tbody>{matches.map(({study: s, status}) => <tr key={s.id} data-active={study?.id === s.id}>
        <td><a href={toolLink(s.id, 'Discovery')}>{title(s)}</a></td><td>{status}</td><td>{utc(s.updatedAt)}</td>
      </tr>)}</tbody></table></div> : <p>{term ? 'No matching experiments.' : 'Use New strategy to lock a hypothesis and its acceptance criteria.'}</p>}
    <p>Each decision is permanent. Rejected and inconclusive studies stay in the registry.</p>
  </section>
}

interface StudyProps extends Scope { catalog: Catalog }
function Definition({ catalog, ...scope }: StudyProps): ReactElement {
  const { study: s, entries } = scope
  const design = entries.find(e => e.event.type === 'design')
  const earlier = catalog.studies.filter(p => p.updatedAt < s.updatedAt).reverse()
  const prior = design?.event.type === 'design' ? design.event.previous : null
  const linked = earlier.find(p => p.id === prior)
  const enrollments = catalog.assignments.filter(p => p.experimentId === s.id && p.phase !== 'Discovery')
  return <section><h2>{title(s)}</h2>
    <p className="lab-flag">{s.hypothesis}</p>
    <p>Acceptance: at least {s.minDays} active UTC dates, mean and lower 90% bound above {s.minR}R, max drawdown ≤ {cash(s.maxDrawdownCents)}.</p>
    <p>Use closed, independent samples with pinned execution, complete risk and no ambiguous fills or rewinds. Bootstrap whole UTC days, 2,000 draws, seed 20250816.</p>
    <p>Locked condition: {conditionLabel(s.condition ?? [])}</p>
    <details><summary>Entry, exit and exclusions</summary><p>Entry: {s.entry}</p><p>Invalidation: {s.invalidation}</p>
      <p>Exit: {s.exit}</p><p>Exclusions: {s.exclusions}</p></details>
    {design?.event.type === 'design' ? <>
      <p>Protocol locked · {utc(design.at)} UTC · {enrollments.some(p => p.updatedAt <= design.at) ? 'Retrospective for earlier enrollments' : 'Before confirmatory enrollment'}</p>
      <p>Parameters: {design.event.parameters}</p><p>Feature definition: {design.event.features}</p>
      <p>Validation protocol: {design.event.validation}</p>
      {prior && <p>Based on: {linked ? <a href={toolLink(linked.id, 'Discovery')}>{title(linked)}</a> : 'Earlier experiment unavailable'}</p>}
    </> : <><p>Document implementation details once. Later changes need a new version. This does not change the locked rules.</p>
      <RecordForm {...scope} label="Lock protocol" build={data => ({ type: 'design', parameters: value(data, 'parameters'),
        features: value(data, 'features'), validation: value(data, 'validation'), previous: value(data, 'previous') || null })}>
        <label>Parameters<textarea name="parameters" required maxLength={2000}/></label>
        <label>Feature definition<textarea name="features" required maxLength={2000}/></label>
        <label>Validation protocol<textarea name="validation" required maxLength={2000}/></label>
        <label>Prior experiment<select name="previous"><option value="">Independent idea</option>
          {earlier.map(p => <option value={p.id} key={p.id}>{title(p)}</option>)}</select></label>
      </RecordForm></>}
    {earlier.some(p => p.strategy === s.strategy) && <details><summary>Earlier versions</summary>
      {earlier.filter(p => p.strategy === s.strategy).map(p => <p key={p.id}><a href={toolLink(p.id, 'Discovery')}>{title(p)}</a></p>)}
    </details>}
  </section>
}

function Pins({ catalog, study }: Required<IndexProps>): ReactElement {
  const pins = phases.flatMap(phase => visibleSource(catalog, study, phase)?.pins ?? [])
  return <section><h2>Dataset and execution pins</h2>
    <p>Sealed, active and incomplete phase groups are omitted. Each fingerprint identifies the enrolled feed, not the filtered ledger.</p>
    {!pins.length && <p>No available pins yet. Use Rules and enrollment to attach a session.</p>}
    {pins.map(p => <details key={p.id}><summary>{p.phase} · {p.cost?.symbol ?? 'External'} · {utc(p.startTs * 1000)} UTC · {p.tf}</summary>
      <p>Session: {p.sessionId}</p><p>Dataset fingerprint · {p.feed} · <code>{p.dataset}</code></p>
      <p>Execution: {p.policy} · seed {p.seed}</p>
      {p.cost ? <><p>Commission {cash(p.cost.commissionPerSideCents)} per side · base slippage {p.cost.slippageTicks} ticks · {cash(p.cost.tickValueCents)} per tick</p>
        {p.cost.executionModel && <p>Execution model: <code>{JSON.stringify(p.cost.executionModel)}</code></p>}</> : <p>No cost pin. Discovery only.</p>}
      <a href={toolLink(study.id, p.phase)}>Open phase</a>
    </details>)}
  </section>
}

function notebook(receipts: Receipt[], phase: Phase) {
  const linked: { id: string; result: Result }[] = []
  let invalid = 0
  for (const receipt of receipts) {
    try {
      const result = parseResult(receipt.payload)
      if (result.experimentId !== receipt.experimentId) invalid++
      else if (result.phase === phase) linked.push({ id: receipt.id, result })
    } catch { invalid++ }
  }
  return { linked, invalid }
}

interface DecisionProps extends Scope { report?: RegistryOutput; receipts: Receipt[] }
function Decide({ report, receipts, ...scope }: DecisionProps): ReactElement {
  const { entries, phase, study } = scope
  const { linked, invalid } = notebook(receipts, phase)
  const accept = report?.passed && entries.some(e => e.event.type === 'design')
  return <section><h2>Record a decision · {phase}</h2>
    {report && <><p className="lab-flag">{report.sample.screen}</p><EvidenceTable samples={[[phase, report.stats]]}/>
      <p>Ledger SHA-256 <code>{report.sample.hash}</code></p></>}
    <div className="lab-row"><a href={toolLink(study.id, phase, 'Research notebook')}>Research notebook</a>
      <a href={toolLink(study.id, phase, 'Edge decay')}>Edge decay</a></div>
    {invalid > 0 && <p role="alert">Invalid notebook receipts: {invalid}</p>}
    {linked.map(({ id, result }) => <details key={id}><summary>{result.validation.method} · {result.rowCount} rows</summary>
      <p>Notebook SHA-256 <code>{result.datasetHash}</code></p><p>Seed {result.seed} · <code>{JSON.stringify(result.hyperparameters)}</code></p>
      <p>Reported metrics: <code>{JSON.stringify(result.validation.metrics)}</code></p></details>)}
    <p>Full active ledger, locked conditions and recorded costs. Notebook exports may use different filters and fingerprints. They never determine acceptance.</p>
    {!accept && <p>Acceptance requires a locked protocol and a passing independent phase. You can reject an idea even before collecting trades.</p>}
    <RecordForm {...scope} label="Save decision" build={data => {
      const verdict = value(data, 'verdict')
      if (verdict !== 'Rejected' && verdict !== 'Inconclusive' && !(verdict === 'Accepted' && accept)) throw new Error('Choose an available decision.')
      return { type: 'decision', phase, verdict, sample: report?.sample ?? null, reason: value(data, 'reason'), result: value(data, 'result') || null }
    }}>
      <label>Decision<select name="verdict" required defaultValue=""><option disabled value="">Choose decision</option>
        <option value="Accepted" disabled={!accept}>Accepted</option><option value="Rejected">Rejected</option><option value="Inconclusive">Inconclusive</option></select></label>
      {!!linked.length && <label>Notebook reference<select name="result"><option value="">No reference</option>
        {linked.map(({ id, result }) => <option key={id} value={id}>{result.validation.method} · {result.datasetHash.slice(0, 12)}</option>)}</select></label>}
      <label className="wide">Reason for decision<textarea name="reason" rows={3} required maxLength={2000}/></label>
    </RecordForm>
  </section>
}

function Decisions({ entries, study, catalog }: StudyProps): ReactElement {
  const visible = new Set(phases.filter(p => visibleSource(catalog, study, p)))
  return <section><h2>Decision history</h2>
    {!entries.some(e => e.event.type === 'decision') && <p>No decisions recorded.</p>}
    {entries.slice().reverse().map(({ event, id, at }) => {
      if (event.type !== 'decision') return null
      if (!visible.has(event.phase) && (event.sample || event.phase === 'Holdout')) return <p key={id}>Phase unavailable.</p>
      const sample = event.sample
      return <details key={id}><summary>{event.verdict} · {event.phase} · {utc(at)} UTC</summary>
        <p>{event.reason}</p>
        {sample ? <><p>{sample.screen} · {sample.count} closes · {sample.days} days · mean {sample.mean?.toFixed(3) ?? '—'} R · net {cash(sample.net)} · max DD {cash(sample.drawdown)}</p>
          <p>Ledger SHA-256 <code>{sample.hash}</code></p></> : <p>No sample recorded.</p>}
        {event.result && <p><a href={toolLink(study.id, event.phase, 'Research notebook')}>Notebook reference</a> <code>{event.result}</code></p>}
      </details>
    })}
  </section>
}

function Detail({ lab, study }: { lab: LabProps; study: Experiment }): ReactElement {
  const { phase, pins, batches, catalog, all } = lab
  const { registry, receipts, error } = useMemo(() => history(catalog, study.id), [catalog, study])
  const source = useMemo(() => visibleSource(catalog, study, phase), [catalog, study, phase])
  const input = useMemo(() => {
    if (!source || !batches.length) return
    // The scorer needs session flags and rewind presence, never runtime snapshots or a second ledger.
    const flags = batches.map(({ session, changed, rewound }) => ({ session: { ...session, config: null }, changed,
      trades: [], rewound: rewound.slice(0, 1) }))
    return { study, phase, pins, batches: flags, rows: all, overlap: !ordered(catalog, study) }
  }, [catalog, study, phase, pins, batches, all, source])
  const report = useReviewWorker<RegistryInput, RegistryOutput>(worker, input)
  const scope = { catalog, study, phase, entries: registry }
  if (error) return <p role="alert">{error}</p>
  return <><Definition {...scope}/><Pins catalog={catalog} study={study}/>
    {report?.error ? <p role="alert">{report.error}</p> : input && !report ? <p role="status">Fingerprinting ledger…</p> :
      !source && (pins.length || phase === 'Holdout') ? <p>Phase unavailable. Use an open report or switch to Discovery.</p> :
        <Decide {...scope} report={report?.value} receipts={source ? receipts : []}/>}
    <Decisions {...scope}/></>
}

export function Registry(lab: LabProps): ReactElement {
  const locked = useAccess(lab)
  if (locked) return <p>{locked}</p>
  return <><Index catalog={lab.catalog} study={lab.study}/>
    {lab.study && <Detail lab={lab} study={lab.study} key={lab.study.id + ':' + lab.phase}/>}</>
}
