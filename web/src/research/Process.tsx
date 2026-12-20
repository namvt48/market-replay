import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import type { LabProps } from './workbench'
import { measure } from './metrics'
import { cash, Decisions, EvidenceTable, keyOf } from './ResearchTables'
import { TradeLinks } from './Similar'
import { loadSources, type Sources } from './policy-data'
import { defaults } from './policy-simulator'
import { execution, groupBy, hour, outcome, periodStart, periods, reviewData, setup, streak, volume,
  type Entry, type Group, type Interval, type Split } from './process-data'

const date = (ts:number):string => new Date(ts*1000).toISOString().slice(0,10)
const percent = (value?:number):string => value == null ? 'Unknown' : (100*value).toFixed(1) + '%'
const classification: Split = e => e.process + ' ' + outcome(e)
const checklist: Split = e => e.checklist == null ? 'Unknown checklist' : e.checklist === 1 ? 'All checked' : 'Unchecked rules'
const mood: Split = e => e.row.plan?.mood ?? 'Not recorded'
const confidence: Split = e => e.row.plan ? e.row.plan.confidence + ' / 5' : 'Not recorded'
const priorNet: Split = e => {
  const plan = e.row.plan
  if (!plan) return 'Not recorded'
  if (!plan.priorTrades) return 'No prior exits'
  return plan.priorNetCents < 0 ? 'Behind' : plan.priorNetCents > 0 ? 'Ahead' : 'Flat'
}
interface Sample { entries:Entry[]; inspect:LabProps['inspect'] }
interface BreakdownProps extends Sample { name:string; split:Split; groups?:Group[] }
interface Report { data:ReturnType<typeof reviewData>; lab:LabProps }
interface ReviewProps { lab:LabProps; children:(report:Report) => ReactNode }

function Review({ lab, children }:ReviewProps):ReactElement {
  const { rows, all, plans, catalog, batches, phase } = lab
  const data = useMemo(() => reviewData({ rows, all, plans, catalog, batches, phase }), [rows,all,plans,catalog,batches,phase])
  if (data.rewound) return <p>Switch to the active ledger. Rewound exits cannot establish a trading sequence.</p>
  return <><p>{data.entries.length} complete positions. Scale-outs share one outcome at final exit. {data.omitted} exits excluded by partial selection, open exposure or session bounds. Recorded net only, without extra stress.</p>
    {children({data,lab})}</>
}

function Links({ entries, inspect }:Sample):ReactElement {
  return <TradeLinks rows={entries.flatMap(e => e.fills)} inspect={inspect} />
}

function Breakdown({ entries, inspect, name, split, groups:precomputed }:BreakdownProps):ReactElement {
  const [focus,setFocus] = useState('')
  const groups = useMemo(() => precomputed ?? groupBy(entries,split),[precomputed,entries,split])
  const chosen = groups.find(g => g.label === focus) ?? groups[0]
  if (!chosen) return <p>No complete positions for {name}.</p>
  return <section><h2>{name}</h2>
    <EvidenceTable samples={groups.map(g => [g.label,g.stats])} active={chosen.label} onSelect={setFocus} />
    <div className="lab-row"><label>{name} evidence<select value={chosen.label} onChange={e => setFocus(e.target.value)}>
      {groups.map(g => <option key={g.label}>{g.label}</option>)}</select></label>
      <small>{chosen.entries.length} positions · {chosen.entries.filter(e => e.process === 'Bad').length} with rule failures</small></div>
    <Links entries={chosen.entries} inspect={inspect} />
  </section>
}

function RuleSummary({ entries, inspect }:Sample):ReactElement {
  const groups = useMemo(() => {
    const totals = new Map<string,{ pass:number; unknown:number; failed:Entry[] }>()
    for (const entry of entries) for (const [name,check] of entry.rules) {
      const rule = totals.get(name) ?? { pass:0, unknown:0, failed:[] as Entry[] }
      if (check == null) rule.unknown++
      else if (check) rule.pass++
      else rule.failed.push(entry)
      totals.set(name,rule)
    }
    return [...totals].sort(([,a],[,b]) => b.failed.length-a.failed.length)
  },[entries])
  const [focus,setFocus] = useState('')
  const issue = groups.find(([name]) => name === focus) ?? groups[0]
  const recurring = groups.filter(([,g]) => g.failed.length >= 2)
  return <section><h2>Rule adherence</h2>
    <p>Each playbook check and each execution check has equal weight. Missing inputs leave the score unknown. A recorded failure still counts as bad process. Links to earlier plans are inferred, not proof of intent.</p>
    <details><summary>Scoring methodology</summary><p>Risk compares recorded initial stop risk before fees to the decision budget. Entry must precede expiry. A fixed bracket must keep its size and levels, with no early manual exit. Late closes inside the next minute need feed evidence.</p></details>
    <div className="lab-table"><table aria-label="Rule adherence"><thead><tr><th>Check</th><th>Pass</th><th>Fail</th><th>Unknown</th><th>Pass / known</th><th>Failed positions</th></tr></thead>
      <tbody>{groups.map(([name,g]) => <tr key={name}><td>{name}</td><td>{g.pass}</td><td>{g.failed.length}</td><td>{g.unknown}</td>
        <td>{percent(g.pass + g.failed.length ? g.pass / (g.pass + g.failed.length) : undefined)}</td><td>{!!g.failed.length &&
          <button aria-pressed={name===issue[0]} onClick={() => setFocus(name)}>Review {g.failed.length}</button>}</td></tr>)}</tbody>
    </table></div>
    {issue && !!issue[1].failed.length && <><p>{issue[0]} · failed</p><Links entries={issue[1].failed} inspect={inspect} /></>}
    <p>Recurring issues (2+ positions): {recurring.map(([name,g]) => name + ' × ' + g.failed.length).join('; ') || 'None detected'}.</p>
    {recurring.length > 0 && <p>Hypothesis: does requiring “{recurring[0][0]}” improve net R and drawdown on new sessions? Freeze the rule before comparison.</p>}
  </section>
}

function Audit({ entries, inspect }:Sample):ReactElement {
  const [limit,setLimit] = useState(40)
  return <><div className="lab-table"><table aria-label="Position audit"><thead><tr>
    {['Entry · UTC','Setup','Checklist','Process score','Outcome','Risk / budget','Entry #','Prior losses','Failed or missing','Review'].map(k => <th key={k}>{k}</th>)}
  </tr></thead><tbody>{entries.slice(-limit).reverse().map(e => <tr key={keyOf(e.row)}>
    <td>{new Date(e.row.entryTs*1000).toISOString().slice(0,19).replace('T',' ')}</td><td>{setup(e)}</td>
    <td>{percent(e.checklist)}</td><td>{e.process} · {percent(e.score)}</td><td>{outcome(e)} · {cash(e.row.realizedCents)}</td>
    <td>{cash(e.row.initialRiskCents ?? null)} / {cash(e.row.plan?.riskCents ?? null)}</td>
    <td>{e.priorEntries+1}{e.simultaneous > 1 && '–' + (e.priorEntries+e.simultaneous)}</td><td>{e.priorLosses}</td>
    <td>{[...e.rules].filter(([,pass]) => !pass).map(([name,pass]) => name + (pass == null ? ' (unknown)' : '')).join('; ') || 'All passed'}</td>
    <td><TradeLinks rows={e.fills} inspect={inspect} /></td></tr>)}</tbody></table></div>
    {limit < entries.length && <button onClick={() => setLimit(n => n+40)}>More positions</button>}</>
}

function Standards({ entries, inspect }:Sample):ReactElement {
  const ranked = entries.filter(e => e.score != null).sort((a,b) => b.score! - a.score!)
  const passed = entries.filter(e => e.process === 'Good').length
  const failed = entries.filter(e => e.process === 'Bad').length
  return <><p className="lab-flag">Rule adherence: {percent(passed+failed ? passed/(passed+failed) : undefined)} · {passed} good / {failed} bad / {entries.length-passed-failed} unknown. Outcome is net of recorded costs.</p>
    {ranked.length ? <div className="lab-row">{[ranked[0], ranked.at(-1)!].map((e,i) => <div key={i}>
      <strong>{i ? 'Worst' : 'Best'} process · {percent(e.score)} · {setup(e)}</strong><TradeLinks rows={e.fills} inspect={inspect} /></div>)}</div>
      : <p>No complete process scores. Log a playbook checklist and fixed policy before entry, including risk and expiry.</p>}
    <Breakdown entries={entries} inspect={inspect} name="Process × outcome" split={classification} />
  </>
}

export function Compliance(lab:LabProps):ReactElement {
  return <Review lab={lab}>{({ data:{entries} }) => entries.length ? <>
    <Standards entries={entries} inspect={lab.inspect} />
    <Breakdown entries={entries} inspect={lab.inspect} name="Checklist completion" split={checklist} />
    <RuleSummary entries={entries} inspect={lab.inspect} />
    <h2>Position audit</h2><Audit entries={entries} inspect={lab.inspect} />
  </> : <p>Choose closed positions to score their rules.</p>}</Review>
}

function Behaviour({ entries, inspect }:Sample):ReactElement {
  const [cap,setCap] = useState(defaults.daily)
  const byVolume = useMemo<Split>(() => e => volume(e,cap),[cap])
  const after = entries.filter(e => e.priorLosses >= 2).length
  const over = entries.filter(e => byVolume(e) === 'Over limit').length
  return <><h2>Trading sequence</h2><div className="lab-row"><label>Daily entry limit<input type="number" min={1} max={1000} step={1} required defaultValue={cap}
    onChange={e => { if (e.target.validity.valid) setCap(e.target.valueAsNumber) }}
    onBlur={e => { if (!e.target.validity.valid) e.target.value = String(cap) }} /></label>
    <small>{after} after 2+ losses · {over} over limit</small></div>
    <p>Counts reset per session at UTC midnight. Prior losses use only final exits strictly before entry. Volume counts distinct entries with journal exits, before trade filters. Same-time entries crossing the cap are tied, not ordered.</p>
    <Breakdown entries={entries} inspect={inspect} name="Prior losses" split={streak} />
    <Breakdown entries={entries} inspect={inspect} name="Overtrading" split={byVolume} />
    {after+over > 0 && <p>Hypothesis: on fresh days, does pausing {after ? 'after two consecutive losses' : 'after ' + cap + ' entries'} reduce drawdown without lowering net R? Compare with the unrestricted ledger in Exit simulator.</p>}
  </>
}

export function Psychology(lab:LabProps):ReactElement {
  return <Review lab={lab}>{({ data:{entries} }) => entries.length ? <>
    <p>Mindset and confidence come from pre-entry decisions, not later grades. Differences are descriptive, not causal. Compare on independent sessions before changing a rule.</p>
    <Breakdown entries={entries} inspect={lab.inspect} name="Mood" split={mood} />
    <Breakdown entries={entries} inspect={lab.inspect} name="Confidence" split={confidence} />
    <Breakdown entries={entries} inspect={lab.inspect} name="P/L at decision" split={priorNet} />
    <Behaviour entries={entries} inspect={lab.inspect} />
    <details><summary>Inspect sequence by position</summary><Audit entries={entries} inspect={lab.inspect} /></details>
  </> : <p>Select complete positions. Log mindset and confidence before entry for a breakdown.</p>}</Review>
}

type Span = ReturnType<typeof periods>[number]
interface PeriodProps { span: Span; lab: LabProps }

function Costs({ span, lab }:PeriodProps):ReactElement {
  const { entries, end } = span
  const { batches,pins,phase } = lab
  const [retry,setRetry] = useState(0)
  const request = useMemo(() => {
    const plans = entries.flatMap(e => e.row.plan?.policy ? [e.row.plan] : [])
    const ids = new Set(plans.map(p => p.sessionId))
    return { plans, phase, pins, retry, batches:batches.filter(b => ids.has(b.session.id) && !b.session.rewound && !b.rewound.length) }
  },[batches,entries,pins,phase,retry])
  const [result,setResult] = useState<{ request:typeof request; sources?:Sources; error?:string }>()
  useEffect(() => {
    if (!request.batches.length) return
    const controller = new AbortController()
    const { signal } = controller
    void loadSources(request,false,signal).then(sources => {
      if (!signal.aborted) setResult({ request,sources })
    }, error => { if (!signal.aborted) setResult({ request,error:String(error) }) })
    return () => controller.abort()
  },[request])
  const sources = result?.request === request ? result.sources : undefined
  const gaps = useMemo(() => sources && execution(entries,sources,end),[sources,entries,end])
  return <section><h2>Execution mistakes and cost</h2>
    <p>Cost = shadow net minus actual net, once per position. Positive means the plan did better. Only settled, unambiguous pairs through the earlier of period end and session cursor count. A difference is not proof of causation.</p>
    {!request.batches.length ? <p>No comparable policy. Log a shadow trade before entry in a session without rewinds.</p> : <>
      {result?.request !== request ? <p role="status">Reading confirmed bars…</p> : <>
        {result.error && <p role="alert">{result.error}</p>}
        {sources?.errors.map((error,i) => <p key={i} role="alert">{error}</p>)}
        <button onClick={() => setRetry(n => n+1)}>Reload execution history</button>
        {gaps && <Paired gaps={gaps} inspect={lab.inspect} />}
      </>}
    </>}
  </section>
}

interface PairedProps { gaps:ReturnType<typeof execution>; inspect:LabProps['inspect'] }
function Paired({ gaps,inspect }:PairedProps):ReactElement {
  const [limit,setLimit] = useState(30)
  let count = 0, total = 0, deviations = 0, cost = 0
  for (const [entry,pair] of gaps) {
    if (pair.cost == null) continue
    count++
    total += pair.cost
    if (entry.failed.length) { deviations++; cost += pair.cost }
  }
  return <><p className="lab-flag">{count} / {gaps.size} policies paired · total difference {cash(count ? total : null)} · {deviations} with rule failures · cost on failures {cash(deviations ? cost : null)}</p>
    <div className="lab-table"><table aria-label="Planned versus actual"><thead><tr><th>Setup</th><th>Failed checks</th><th>Shadow path</th><th>Plan net</th><th>Actual net</th><th>Cost</th><th>Fills</th></tr></thead>
      <tbody>{[...gaps].slice(-limit).reverse().map(([e,pair]) => <tr key={keyOf(e.row)}><td>{setup(e)}</td><td>{e.failed.join('; ') || e.process}</td>
        <td>{pair.status}</td><td>{cash(pair.planned ?? null)}</td><td>{cash(e.row.realizedCents)}</td><td>{cash(pair.cost ?? null)}</td>
        <td><TradeLinks rows={e.fills} inspect={inspect} /></td></tr>)}</tbody></table></div>
    {gaps.size > limit && <button onClick={() => setLimit(n => n+30)}>More comparisons</button>}</>
}

function Contributions({ entries, inspect }:Sample):ReactElement {
  const setups = useMemo(() => groupBy(entries,setup),[entries])
  const hours = useMemo(() => groupBy(entries,hour),[entries])
  const known = setups.filter(g => g.entries[0].row.plan)
  const worst = known.reduce<Group | undefined>((a,b) => !a || b.stats.drawdown > a.stats.drawdown ? b : a,undefined)
  return <><h2>Contribution by setup and entry hour</h2>
    <p>{known.length ? <>Highest setup net: {known[0].label} · {cash(known[0].stats.net)}. Largest standalone setup drawdown: {worst?.label} · {cash(worst?.stats.drawdown ?? null)}.</> : 'No linked setups.'}
      {' '}Highest net hour: {hours[0].label} · {cash(hours[0].stats.net)}. Drawdowns are not additive.</p>
    <Breakdown entries={entries} inspect={inspect} name="Setup contribution" split={setup} groups={setups} />
    <Breakdown entries={entries} inspect={inspect} name="Hour contribution" split={hour} groups={hours} />
    <p>Hypothesis: does {known[0]?.label ?? 'the strategy'} at {hours[0].label} beat its other hours after fees on untouched days? Compare mean R and drawdown against the full sample.</p>
  </>
}

function Summary({ span,lab }:PeriodProps):ReactElement {
  const { entries,plans } = span
  const stats = useMemo(() => measure(entries.map(e => e.row)),[entries])
  const counts = new Map<string,number>()
  for (const p of plans) counts.set(p.disposition,(counts.get(p.disposition) ?? 0)+1)
  const invalid = counts.get('Invalidated') ?? 0, violations = counts.get('Rule violation') ?? 0
  const taken = entries.filter(e => e.row.plan).length
  return <><p className="lab-flag">{plans.length-invalid-violations} logged opportunities · {counts.get('Planned') ?? 0} planned · {counts.get('Missed') ?? 0} missed · {counts.get('Skipped') ?? 0} skipped · {invalid} invalidated · {violations} logged rule violations</p>
    <p>{entries.length} positions taken and closed · {taken} linked to earlier plans · {entries.length-taken} without a link. Decisions use the log date across these sessions. Trade filters apply to positions, grouped by final close, not to the decision log.</p>
    {!!plans.length && <Decisions plans={plans} />}
    {entries.length ? <>
      <h2>Realized performance</h2><p>{cash(stats.net)} net · {stats.mean == null ? 'R unavailable' : (stats.mean * stats.eligible).toFixed(2) + 'R total across ' + stats.eligible + ' eligible positions'} · {cash(stats.drawdown)} max drawdown</p>
      <EvidenceTable samples={[[date(span.start),stats]]} />
      <Standards entries={entries} inspect={lab.inspect} />
      <Costs span={span} lab={lab} />
      <RuleSummary entries={entries} inspect={lab.inspect} />
      <Contributions entries={entries} inspect={lab.inspect} />
      <Behaviour entries={entries} inspect={lab.inspect} />
      <details><summary>Position audit</summary><Audit entries={entries} inspect={lab.inspect} /></details>
    </> : <p>No selected positions closed in this period. Open or unmatched plans are not counted as missed.</p>}
  </>
}

function Calendar({ data,lab }:Report):ReactElement {
  const [interval,setInterval] = useState<Interval>('Daily')
  const [selected,setSelected] = useState<number>()
  const spans = useMemo(() => periods(data.entries,data.plans,interval),[data,interval])
  const current = spans.find(s => s.start === selected) ?? spans[0]
  if (!current) return <p>Choose a session with decisions or closed positions to review.</p>
  return <><div className="lab-row"><label>Review period<select value={interval} onChange={e => {
    const next = e.target.value === 'Daily' ? 'Daily' : 'Weekly'
    const at = Math.max(current.entries.at(-1)?.row.exitTs ?? 0,current.plans.reduce((last,p) => Math.max(last,p.cursorTs),0))
    setSelected(periodStart(at,next))
    setInterval(next)
  }}><option>Daily</option><option>Weekly</option></select></label>
    <label>{interval === 'Daily' ? 'Date' : 'Week starting Monday'} · UTC<select value={current.start} onChange={e => setSelected(Number(e.target.value))}>
      {spans.map(s => <option key={s.start} value={s.start}>{date(s.start)}{interval === 'Weekly' ? ' to ' + date(s.end-1) : ''} · {s.entries.length} closed</option>)}</select></label>
    <small>{spans.length} active periods · {lab.phase}</small></div>
    <Summary span={current} lab={lab} />
  </>
}

export function PeriodReview(lab:LabProps):ReactElement {
  return <Review lab={lab}>{report => <Calendar {...report} />}</Review>
}
