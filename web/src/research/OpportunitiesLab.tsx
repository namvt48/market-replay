import { useEffect, useMemo, useRef, useState } from 'react'
import { readPauseRule } from '../replay/pause-rules'
import { useUiStore } from '../store/ui-store'
import { cash, EvidenceTable } from './ResearchTables'
import type { LabProps } from './workbench'
import { categories, definitions, type CensusInput, type Observation, type Report } from './opportunities-core'
import type { Reply } from './opportunities-worker'
import { uiText } from '../locale/text'

function at(ts: number) { return new Date(ts * 1000).toISOString().slice(0,19).replace('T',' ') }

function Coverage({ report }: { report: Report }) {
  const { coverage, errors } = report
  return <>
    {errors.length > 0 && <p role="alert">Incomplete census. Some feeds were excluded.</p>}
    <details open={!!errors.length}><summary>Coverage · {coverage.length} feeds · {errors.length} exclusions</summary>
      {errors.map((error,i) => <p role="alert" key={i}>{error}</p>)}
      <p>Missing native bars include closures. Rolling ranges restart after gaps. Unknown means incomplete prior history or an unavailable VWAP. Only complete bars can trigger.</p>
      <div className="lab-table"><table aria-label="Detector coverage"><thead><tr>
        {['Session','Feed','From · UTC','Through cursor · UTC','Bars','Missing','Evaluated','Unknown','Signals','Tick / fee per side / slip','Dataset'].map(h => <th key={h}>{uiText(h)}</th>)}
      </tr></thead><tbody>{coverage.map((c,i) => <tr key={i}>
        <td>{c.name}</td><td>{c.symbol} · {c.step}s</td><td>{at(c.start)}</td><td>{at(c.end)}</td>
        <td>{c.bars}</td><td>{c.gaps}</td><td>{c.evaluated}</td><td>{c.unknown}</td><td>{c.count}</td><td>{uiText(c.costs)}</td><td>{c.version}</td>
      </tr>)}</tbody></table></div>
    </details>
  </>
}

function Results({ report }: { report: Report }) {
  const { total, settled, censored, effects: e, samples, counts } = report
  const selected = samples.find(([name]) => name === 'Selection · taken')?.[1]
  const passed = samples.find(([name]) => name === 'Selection · not taken')?.[1]
  const delta = selected && passed ? selected.net / selected.count - passed.net / passed.count : null
  return <>
    <h2>{total} setups · {counts.Taken} taken · {settled} settled shadows</h2>
    {total === 0 && <p className="lab-flag">No qualifying signals. Check coverage or choose another detector.</p>}
    {counts.Unsettled > 0 && <p className="lab-flag">{counts.Unsettled} setups have no resolved shadow. They remain in the denominator. {censored} decision windows are still open. Check each path below.</p>}
    <Coverage report={report} />
    {!!samples.length && <><h3>Setup and selection</h3>
      <p>Taken minus not taken · mean shadow net per settled setup: <strong>{cash(delta)}</strong></p>
      <EvidenceTable samples={samples} />
    </>}
    <h3>Execution and management</h3>
    {e.count ? <><p>{e.count} matched positions · one shadow contract per setup</p>
      <div className="lab-table"><table aria-label="Attribution reconciliation"><thead><tr>
        {['Shadow net','Sizing','Entry execution','Management','Ledger net'].map(h => <th key={h}>{uiText(h)}</th>)}
      </tr></thead><tbody><tr>{[e.baseline,e.sizing,e.execution,e.management,e.ledger].map((v,i) => <td key={i}>{cash(v)}</td>)}</tr></tbody></table></div>
    </> : <p>No fully priced, unambiguous pairs. Open positions, deviations, missing entry costs and entries after the shadow exit are not attributed.</p>}
  </>
}

interface DetailProps { events: Observation[]; inspect: LabProps['inspect'] }
function Events({ events, inspect }: DetailProps) {
  return <div className="lab-table"><table aria-label="Detected setups and entries"><thead><tr>
    {['Signal / entry · UTC','Session','Direction','Conditions','Decision','Taken','Off-plan','Stop / target · ticks','Shadow path','Shadow net','Entry execution','Management','Ledger net','Review'].map(h => <th key={h}>{uiText(h)}</th>)}
  </tr></thead><tbody>{events.map((e,i) => <tr key={i}>
    <td>{at(e.at)}</td><td>{e.name}</td><td>{e.symbol} · {e.side}</td><td className="lab-wrap">{e.reasons.map(r => uiText(r)).join(' + ') || '—'}</td>
    <td>{uiText(e.choice)} {e.plan}</td><td>{e.open ? 'Open' : e.taken ? 'Yes' : 'No'}</td><td>{e.offPlan ? 'Yes' : 'No'}</td>
    <td>{e.stop == null ? '—' : e.stop + ' / ' + e.target}</td>
    <td>{uiText(e.status)} {e.shadow?.ambiguous && ' · ambiguous'}{e.shadow && <details><summary>Fills</summary>
      {at(e.shadow.entryTs)} @ {e.shadow.entryPriceTicks} → {at(e.shadow.exitTs)} @ {e.shadow.exitPriceTicks}</details>}</td>
    <td>{cash(e.shadow?.realizedCents ?? null)}</td><td>{cash(e.effects?.execution ?? null)}</td><td>{cash(e.effects?.management ?? null)}</td>
    <td>{cash(!e.open && e.actual.length ? e.actual.reduce((n,t) => n + t.realizedCents, 0) : null)}</td>
    <td>{e.actual.map((r,j) => <button key={j} onClick={() => inspect(r)}>Inspect {j+1}</button>)}</td>
  </tr>)}</tbody></table></div>
}

function Census({ run, inspect }: { run: CensusInput; inspect: LabProps['inspect'] }) {
  const worker = useRef<Worker | null>(null)
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState('')
  const [category, select] = useState(categories[0])
  const [offset, move] = useState(0)
  const [page, setPage] = useState<Extract<Reply,{ rows: Observation[] }>>()
  useEffect(() => {
    let active: Worker | undefined
    try {
      active = new Worker(new URL('./opportunities-worker.ts', import.meta.url), { type: 'module', name: 'opportunity-census' })
      worker.current = active
      active.onmessage = ({ data }: MessageEvent<Reply>) => {
        if ('error' in data) setError(data.error)
        else if ('report' in data) setReport(data.report)
        else setPage(data)
      }
      active.onerror = e => setError(e.message || 'Detector scan failed.')
      active.postMessage({ run })
    } catch (reason) { setError(String(reason)) }
    return () => { active?.terminate(); worker.current = null }
  }, [run])
  useEffect(() => { if (report) worker.current?.postMessage({ category, offset }) }, [category, offset, report])
  if (error) return <p role="alert">{error}</p>
  if (!report) return <p role="status">Scanning confirmed bars and replaying shadow orders…</p>
  const count = report.counts[category]
  return <><Results report={report} />
    <h3>Opportunity ledger</h3>
    <div className="lab-row">{categories.map(k => <button key={k} aria-pressed={k === category} onClick={() => { select(k); move(0) }}>{uiText(k)} · {report.counts[k]}</button>)}</div>
    {count === 0 ? <p>No matching observations.</p> : page?.category === category && page.offset === offset
      ? <Events events={page.rows} inspect={inspect} /> : <p role="status">Reading events…</p>}
    {count > 40 && <div className="lab-row"><button disabled={!offset} onClick={() => move(offset-40)}>Newer</button>
      {offset+1}–{Math.min(count, offset+40)} / {count}<button disabled={offset+40 >= count} onClick={() => move(offset+40)}>Older</button></div>}
  </>
}

function Method() {
  return <details><summary>How setups, decisions and fills are counted</summary>
    <p>Each matching bar is one setup, even if shadows overlap. A position matches the first same-side entry on that symbol in the next detector interval. Scale-outs share one entry. Off-plan includes extra or unmatched positions, explicit violations, conflicting decisions and failed checks. Entries without an observable signal window stay unclassified. Neither group adds setups.</p>
    <p>Spotted requires a logged decision other than Missed, at signal time or before entry in the next interval. Saved playbook signals require the same version. A missing log is not evidence of a miss. Skipped and Missed are explicit and may overlap a conflicting take. The last unfilled interval is pending, not a skip.</p>
    <p>One contract at the next native open. Stop one tick past the signal extreme, target twice the close-to-stop distance, flatten at the first open after 30 minutes. The stop wins ties. Fees apply on both sides, slippage to market and stop orders. Paths stop at gaps or the cursor. Missing costs and dynamic execution have no shadow.</p>
    <p>Selection compares the same policy on taken and untaken setups. Sizing repeats the one-contract shadow at actual size. Entry execution replaces its entry with the recorded cost basis. Management is the remaining exit difference including fee and rounding differences. Only fully priced and closed, non-ambiguous pairs without flagged deviations enter the bridge. This is a descriptive decomposition, not causal proof or a tradable portfolio.</p>
  </details>
}

function loadChoices() {
  try { return { list: definitions(readPauseRule()), error: '' } }
  catch { return { list: definitions(), error: 'Cannot read saved pause rules.' } }
}

export function OpportunitiesLab({ batches, pins, phase, plans, all, catalog, inspect }: LabProps) {
  const blind = useUiStore(s => s.blindReplay)
  const [index, choose] = useState(0)
  const [request, setRequest] = useState<CensusInput>()
  const [choices, refresh] = useState(loadChoices)
  const definition = choices.list[index] ?? choices.list[0]
  const scope = useMemo(() => ({ batches, pins, phase, plans, definition }), [batches, pins, phase, plans, definition])
  if (blind || batches.some(b => b.session.sealed) || pins.some(a => a.phase === 'Holdout' &&
    !catalog.records.some(r => r.type === 'reveal' && r.experimentId === a.experimentId))) return <p>Research sample locked.</p>
  if (all.some(r => r.rewoundAt)) return <p>Switch to the active ledger to scan opportunities.</p>
  if (!batches.length) return <p>Choose a replay session first.</p>
  return <>
    <div className="lab-row lab-run"><label>Setup detector<select value={choices.list.indexOf(definition)} onChange={e => { choose(Number(e.target.value)); setRequest(undefined) }}>
      {choices.list.map((d,i) => <option key={d.name} value={i}>{uiText(d.name)}</option>)}
    </select></label><button className="primary-button" onClick={() => setRequest(request === scope ? undefined : scope)}>{request === scope ? 'Clear scan' : 'Run census'}</button>
    <button onClick={() => { setRequest(undefined); refresh(loadChoices()) }}>Reload rules</button></div>
    {choices.error && <p role="alert">{choices.error}</p>}
    <p>{definition.rule.timeframe === '1m' ? 'Complete minutes' : 'Native bars'} · {uiText(definition.description)}</p>
    <p>{phase} · Full replay sessions through their saved cursors, independent of trade filters. Exploratory only. Configure custom detectors in Replay tools → Pause rules.</p>
    {batches.some(b => b.session.rewound || b.rewound.length) && <p className="lab-flag">Rewound history: active trades only. Decision logs may include earlier attempts.</p>}
    <Method />
    {request === scope && <Census run={scope} inspect={inspect} />}
  </>
}
