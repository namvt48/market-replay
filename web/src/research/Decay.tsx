import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { cash, EvidenceTable } from './ResearchTables'
import { pct, riskR } from './risk-evidence'
import { tone } from './research-format'
import { currentStage, history, moves, toolLink, utc, value, type Policy } from './registry-history'
import { RecordForm, type Scope } from './registry-controls'
import { useAccess } from './registry-scope'
import { useReviewWorker } from './review-worker'
import { cohortsFor, liveSources } from './decay-source'
import { widths, windowAt, type Cohort, type DecayInput, type PhaseReport, type Rolling } from './decay-core'
import type { Catalog } from './records'
import type { LabProps } from './workbench'

const worker = () => new Worker(new URL('./decay-worker.ts', import.meta.url), { type: 'module' })
const stamp = (seconds: number) => utc(seconds * 1000)
interface Sources { cohorts: Cohort[]; unavailable: string[] }
interface LockProps extends Scope { catalog: Catalog; live: string; select: (id: string) => void }
function Settings({ catalog, live, select, ...scope }: LockProps): ReactElement {
  const first = scope.entries[0]
  if (first?.event.type === 'lock') {
    const p = first.event.policy
    return <section><h2>Locked alarms · {utc(first.at)} UTC</h2>
      <p>{p.width} closes · net below {cash(p.minMean)} per close · win rate below {p.minWin}% · PF below {p.minPF} · cost above {cash(p.maxCost)} · KS ≥ {p.shift}</p>
      <p>CUSUM allowance {cash(p.allowance)} · limit {cash(p.limit)} · live account: {liveSources(catalog).find(s => s.id === live)?.name || live || 'Not linked'}</p>
      <p>Only new, subsequently enrolled and locked confirmatory samples and linked live entries after the lock count. No retroactive scoring. A new policy needs a new version.</p>
    </section>
  }
  return <section><h2>Set alarms before collecting new evidence</h2>
    <p>The limits are permanent for this version. Only future enrollments and live entries after the lock qualify. Use cents per close, not per contract.</p>
    <RecordForm {...scope} label="Lock alarms" build={data => {
      const n = (key: string) => Number(value(data, key))
      const width = widths.find(w => w === n('width'))
      if (!width) throw new Error('Choose a rolling window.')
      return { type: 'lock', policy: { width, live: live || null, minMean: n('minMean'), minWin: n('minWin'), minPF: n('minPF'),
        maxCost: n('maxCost'), shift: n('shift'), allowance: n('allowance'), limit: n('limit') } }
    }}>
      <label>Alarm window<select name="width">{widths.map(w => <option key={w}>{w}</option>)}</select></label>
      <label>Minimum expectancy · ¢<input name="minMean" type="number" required min={-1e9} max={1e9} defaultValue={0}/></label>
      <label>Minimum win rate · %<input name="minWin" type="number" required min={0} max={100} step="0.01" defaultValue={40}/></label>
      <label>Minimum profit factor<input name="minPF" type="number" required min={0} step="0.01" max={1000} defaultValue={1}/></label>
      <label>Maximum cost · ¢<input name="maxCost" type="number" required min={0} max={1e9}/></label>
      <label>KS distance limit<input name="shift" type="number" required min="0.01" max={1} step="0.01" defaultValue="0.3"/></label>
      <label>CUSUM allowance · ¢<input name="allowance" type="number" required min={0} max={1e9} defaultValue={0}/></label>
      <label>CUSUM limit · ¢<input name="limit" type="number" required min={1} max={1e9}/></label>
      <label>Live comparison<select value={live} onChange={e => select(e.target.value)}><option value="">No linked account</option>
        {liveSources(catalog).map(s => <option key={s.id} value={s.id}>{s.name || s.id} · {s.config?.stage === 'funded' ? 'Funded' : 'Evaluation'}</option>)}</select></label>
    </RecordForm>
  </section>
}

function Windows({ windows }: { windows: Rolling[] }): ReactElement {
  return <div className="lab-table lab-numeric"><table aria-label="Rolling execution and returns">
    <thead><tr><th>Closes</th><th>From · UTC</th><th>Net / close</th><th>Mean R</th><th>Win rate</th><th>PF</th><th>Cost / close</th><th>Fees / close</th><th>Stop slip / close</th><th>KS</th></tr></thead>
    <tbody>{windows.map(w => <tr key={w.width}><td>{w.width}</td><td>{stamp(w.from)}</td>
      <td className={tone(w.gains - w.losses)}>{cash((w.gains - w.losses) / w.width)}</td>
      <td>{w.risk === w.width ? riskR(w.sum / w.width) : '—'}</td><td>{pct(w.wins / w.width)}</td>
      <td>{w.losses ? (w.gains / w.losses).toFixed(2) : w.gains ? 'No losses' : '—'}</td>
      <td>{cash((w.fees + w.stop) / w.width)}{w.unknown > 0 && ' incomplete'}</td>
      <td>{cash(w.fees / w.width)}</td><td>{w.unknown ? '—' : cash(w.stop / w.width)}</td><td>{w.shift?.toFixed(3) ?? '—'}</td>
    </tr>)}</tbody>
  </table></div>
}

interface TrailProps { cohort: Cohort; report: PhaseReport; inspect: LabProps['inspect'] }
function Trail({ cohort: { rows, label }, report, inspect }: TrailProps): ReactElement {
  const [at, setAt] = useState(rows.length)
  const windows = widths.map(w => windowAt(rows, at, w)).filter((w): w is Rolling => !!w)
  const point = report.point
  if (!rows.length) return <p>No eligible closes in this phase.</p>
  return <section><h2>Rolling windows · {label}</h2>
    {rows.length < 20 ? <p>Need 20 closes for the shortest window.</p> : <>
      <div className="lab-row"><label>End at close #{at} / {rows.length}<input type="range" min={20} max={rows.length} value={at} onChange={e => setAt(e.target.valueAsNumber)}/></label>
        <button disabled={at <= 20} onClick={() => setAt(at - 1)}>Previous close</button>
        <button disabled={at >= rows.length} onClick={() => setAt(at + 1)}>Next close</button>
        <button disabled={at >= rows.length} onClick={() => setAt(rows.length)}>Latest</button>
        <button onClick={() => inspect(rows[at - 1])}>Inspect {stamp(rows[at - 1].exitTs)} UTC</button></div>
      <Windows windows={windows}/>
      <p>KS compares net P/L distributions in two consecutive, disjoint windows of equal size. Zero means identical, one means separated. Descriptive only.</p>
    </>}
    <h2>Retrospective change point · full {label} sample</h2>
    {point ? <p className="lab-flag">{stamp(point.day * 86400).slice(0,10)} UTC · max |CUSUM| {riskR(point.score)} · permutation p = {point.p.toFixed(3)} across {point.candidates} candidate splits.</p>
      : <p>No split identified. Requires complete R, at least ten active UTC days and a nonconstant cumulative path.</p>}
    <p>Five days per side, 999 UTC day permutations, seed 20250816. Assumes exchangeable days. This full-sample search never drives prospective alarms.</p>
  </section>
}

function Alerts({ reports }: { reports: PhaseReport[] }): ReactElement {
  return <section><h2>Prospective alarms</h2>
    {!reports.some(r => r.alarm) && <p>Waiting for eligible post-lock closes.</p>}
    {reports.map(({ label, alarm: a }) => a && <div key={label}>
      <p className="lab-flag">{label} · {a.current.join(' · ') || 'No current breach'}{a.partial && ' · incomplete checks'} · {a.count} eligible closes</p>
      <p>CUSUM {cash(a.cusum)} · peak {cash(a.peak)} · {a.flagged} flagged closes · {a.windowCount} complete windows</p>
      {a.flagged > 0 && <p>First breach: {stamp(a.first)} UTC · {a.firstFlags.join(' · ')} · latest {stamp(a.last)} UTC</p>}
      {a.latest && <Windows windows={[a.latest]}/>}
    </div>)}
    <p>CUSUM starts at zero for each phase. At each close add the locked expectancy floor minus the allowance and actual net, flooring at zero. Reaching the limit triggers an alarm even before a full window.</p>
  </section>
}

interface LifecycleProps extends Scope { reports: PhaseReport[]; accepted: boolean; missingLive: boolean }
function Lifecycle({ reports, accepted, missingLive, ...scope }: LifecycleProps): ReactElement {
  const stage = currentStage(scope.entries)
  const alarms = reports.filter(r => r.alarm)
  const breach = alarms.some(r => r.alarm?.current.length)
  const forward = alarms.find(r => r.label === 'Forward')?.alarm
  const choices = moves[stage].filter(next => {
    if (next === 'Validated') return accepted
    if (next === 'Active') return accepted && !!forward && !forward.partial && !breach && !missingLive
    return true
  })
  const evidence = alarms.map(r => [r.label, r.alarm!.count, cash(r.alarm!.cusum), r.alarm!.current.join(', ') || 'No current breach'].join(' · ')).join('; ')
  return <section><h2>Lifecycle · {stage}</h2>
    <p>Manual research decisions only. Alarms never change the stage or enable trading.</p>
    {stage === 'Candidate' && !accepted && <p>Record acceptance of a passing independent sample in the registry first.</p>}
    {moves[stage].includes('Active') && !choices.includes('Active') && <p>Activation requires an accepted sample, complete post-lock Forward checks, any linked account and no current breach.</p>}
    {scope.entries.some(e => e.event.type === 'move' && e.event.stage === 'Revalidate') && <p>To reactivate, enroll a fresh Forward sample after revalidation and record a new Forward acceptance.</p>}
    {!!choices.length && <RecordForm {...scope} label="Record transition" build={data => {
      const next = choices.find(s => s === value(data, 'stage'))
      if (!next) throw new Error('Unavailable stage.')
      return { type: 'move', stage: next, reason: value(data, 'reason'), evidence: evidence || 'No eligible post-lock closes' }
    }}>
      <label>Next stage<select name="stage">{choices.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
      <label className="wide">Transition rationale<textarea name="reason" required maxLength={2000}/></label>
    </RecordForm>}
    {scope.entries.map(({id, at, event}) => event.type === 'move' && <details key={id}><summary>{utc(at)} UTC · {event.stage}</summary>
      <p>{event.reason}</p><p>{event.evidence}</p></details>)}
  </section>
}

interface AnalysisProps extends Sources { lab: LabProps; policy?: Policy; lifecycle?: Scope; accepted: boolean }
function Analysis({ lab, cohorts, unavailable, policy, lifecycle, accepted }: AnalysisProps): ReactElement {
  const [choice, setChoice] = useState<string>(lab.phase)
  const input = useMemo(() => ({ cohorts, policy }), [cohorts, policy])
  const result = useReviewWorker<DecayInput, PhaseReport[]>(worker, input)
  const selected = cohorts.find(c => c.label === choice) ?? cohorts[0]
  if (!result) return <p role="status">Checking rolling performance…</p>
  if (!result.value) return <p role="alert">{result.error}</p>
  const reports = result.value
  return <>
    {policy && <Alerts reports={reports}/>}
    {lifecycle && <Lifecycle {...lifecycle} reports={reports} accepted={accepted} missingLive={!!policy?.live && !reports.some(r => r.label === 'Live')}/>}
    <section><h2>Compare phases</h2>
      {unavailable.length > 0 && <p>Unassigned, active or sealed: {unavailable.join(' · ')}</p>}
      {selected ? <EvidenceTable samples={reports.map(r => [r.label, r.stats])} active={selected.label} onSelect={setChoice}/> : <p>No available samples. Exit active sessions before reviewing them.</p>}
      {reports.map(r => !!r.notes.length && <p key={r.label}>{r.label}: {r.notes.join(' · ')}</p>)}
      <p>Choose a sample above to inspect rolling windows. Phases stay separate. Each partial exit counts once. Costs are reported fees plus known protective stop slippage, not all market impact or delays. Net already includes execution effects.</p>
    </section>
    {selected && <Trail key={selected.label} cohort={selected} report={reports.find(r => r.label === selected.label)!} inspect={lab.inspect}/>}
  </>
}

function Monitor({ lab }: { lab: LabProps }): ReactElement {
  const { study, catalog, phase, all, batches } = lab
  const audit = useMemo(() => study && history(catalog, study.id), [catalog, study])
  const [choice, setChoice] = useState('')
  const first = audit?.monitor[0]
  const policy = first?.event.type === 'lock' ? first.event.policy : undefined
  const live = policy ? policy.live ?? '' : choice
  const at = first?.at ?? 0
  const source = useMemo(() => ({ study, catalog, phase, all, batches, live, at }), [study, catalog, phase, all, batches, live, at])
  const [pending, setPending] = useState<{ source: typeof source; data?: Sources; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    void cohortsFor(lab, live, at, controller.signal).then(data => {
      if (!controller.signal.aborted) setPending({source, data})
    }, err => { if (!controller.signal.aborted) setPending({source, error: String(err)}) })
    return () => controller.abort()
  }, [source, lab, live, at])
  if (audit?.error) return <p role="alert">{audit.error}</p>
  const ready = pending?.source === source ? pending : undefined
  const scope = study && audit ? { study, phase, entries: audit.monitor } : undefined
  const receipt = audit?.registry.findLast(e => e.event.type === 'decision')
  const decision = receipt?.event
  const revalidation = audit?.monitor.findLast(e => e.event.type === 'move' && e.event.stage === 'Revalidate')
  const fresh = !revalidation || (!!receipt && decision?.type === 'decision' && decision.phase === 'Forward' && receipt.at > revalidation.at && catalog.assignments.some(p =>
    p.experimentId === study?.id && p.phase === 'Forward' && p.updatedAt > revalidation.at && p.updatedAt < receipt.at))
  const accepted = fresh && decision?.type === 'decision' && decision.verdict === 'Accepted' &&
    !!ready?.data?.cohorts.some(c => c.label === decision.phase && c.independent && c.rows.length === decision.sample?.count)
  return <><p>Active ledger only, without journal filters or extra cost stress. Refresh to include newly saved closes.</p>
    {scope ? <><a href={toolLink(scope.study.id, phase)}>Experiment registry</a><Settings {...scope} catalog={catalog} live={live} select={setChoice}/></>
      : <p>Open a strategy version in Experiments to lock alarms, compare phases and record lifecycle decisions.</p>}
    {ready?.error ? <p role="alert">{ready.error}</p> : ready?.data ?
      <Analysis {...ready.data} lab={lab} policy={policy} lifecycle={policy ? scope : undefined} accepted={accepted}/> : <p role="status">Reading available phases…</p>}
  </>
}

export function Decay(lab: LabProps): ReactElement {
  const locked = useAccess(lab)
  if (locked) return <p>{locked}</p>
  return <Monitor key={lab.study?.id ?? lab.batches[0]?.session.id} lab={lab}/>
}
