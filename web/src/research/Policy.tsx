import { useEffect, useMemo, useState, type FormEvent, type ReactElement, type ReactNode } from 'react'
import type { LabProps } from './workbench'
import { measure, type Row, type WindowStats } from './metrics'
import { cash, EvidenceTable, keyOf } from './ResearchTables'
import { loadSources, type Sources } from './policy-data'
import { decisions, rules, type Decision, type Rule } from './policy-shadow'
import { components, net, reconcile } from './policy-bridge'
import { defaults, policies, positions, simulate, type Policy, type Result, type Settings } from './policy-simulator'

const date = (ts: number): string => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ')
const byExit = (a: Row, b: Row): number => a.exitTs - b.exitTs
const risk = (rows: Row[]): WindowStats => measure(rows.toSorted(byExit))
type Inspect = LabProps['inspect']
interface LoadProps { lab: LabProps; news?: boolean; children: (data: Sources) => ReactNode }

function Coverage({ tapes, errors }: Sources): ReactElement {
  const list = [...tapes.values()]
  const gaps = list.reduce((n, t) => n + t.gaps, 0)
  return <>{errors.map((error, i) => <p key={i} role="alert">{error}</p>)}
    <details><summary>Coverage · {list.length} feeds · {gaps.toLocaleString('en-US')} missing intervals · {list.filter(t => t.newsError).length} calendar errors</summary>
      <p>Local ETH bars from session start through the last processed cursor. Prefer confirmed 5s history, otherwise 1m without borrowing a forming minute. Closures also count as gaps. Paths stop at their first missing interval. Times are UTC.</p>
      <div className="lab-table"><table aria-label="Policy data coverage"><thead><tr>{['Session','Symbol','Feed','Read / expected','Missing','Through cursor','Costs · tick / fee per side / slip','News'].map(k => <th key={k}>{k}</th>)}</tr></thead>
        <tbody>{list.map(t => <tr key={t.batch.session.id + ':' + t.symbol}><td>{t.batch.session.name || t.batch.session.id}</td><td>{t.symbol}</td>
          <td>{t.step === 5 ? '5s' : '1m'}</td><td>{t.bars.length} / {t.expected}</td><td>{t.gaps}</td><td>{date(t.batch.session.cursorTs)}</td>
          <td>{t.provenance} · {cash(t.cost.tickValueCents)} / {cash(t.cost.commissionPerSideCents)} / {t.cost.slippageTicks}t</td><td>{t.newsError ?? (t.news.length || '—')}</td></tr>)}</tbody>
      </table></div></details></>
}

function LocalHistory({ lab, news = false, children }: LoadProps): ReactElement {
  const { batches, pins, phase, plans } = lab
  const [retry, setRetry] = useState(0)
  const request = useMemo(() => ({ batches, pins, phase, plans, retry }), [batches, pins, phase, plans, retry])
  const [state, setState] = useState<{ request: typeof request; data?: Sources; error?: string }>()
  const rewound = lab.all.some(r => r.rewoundAt)
  useEffect(() => {
    if (rewound || !batches.length) return
    const controller = new AbortController()
    const { signal } = controller
    void loadSources(request, news, signal).then(data => {
      if (!signal.aborted) setState({ request, data })
    }, error => { if (!signal.aborted) setState({ request, error: String(error) }) })
    return () => controller.abort()
  }, [batches, request, news, rewound])
  if (rewound) return <p>Switch to the active ledger to simulate policies. Rewound trades are not a tradable path.</p>
  if (!batches.length) return <p>Choose a replay session first.</p>
  if (state?.request !== request) return <p role="status">Reading confirmed bars{news ? ' and event schedules' : ''}…</p>
  return <><div className="lab-row"><small>{phase} only · exploratory, not independent validation</small>
    <button onClick={() => setRetry(n => n + 1)}>Reload history</button></div>
    {state.error && <p role="alert">{state.error}</p>}
    {state.data && <><Coverage {...state.data} />{children(state.data)}</>}
  </>
}

function InspectFills({ rows, inspect }: { rows: Row[]; inspect: Inspect }): ReactElement {
  return <>{rows.map((row, i) => <button key={keyOf(row)} onClick={() => inspect(row)}>Inspect{rows.length > 1 ? ' ' + (i + 1) : ''}</button>)}</>
}

interface SheetProps<T> { title: string; columns: readonly string[]; items: T[]; render: (item: T) => ReactNode }
function Sheet<T>({ title, columns, items, render }: SheetProps<T>): ReactElement {
  const [limit, setLimit] = useState(50)
  return <><div className="lab-table"><table aria-label={title}><thead><tr>{columns.map(k => <th key={k}>{k}</th>)}</tr></thead>
    <tbody>{items.slice(0, limit).map(render)}</tbody></table></div>
    {limit < items.length && <button onClick={() => setLimit(n => n + 50)}>Show more · {items.length - limit} remaining</button>}</>
}

interface PanelProps { lab: LabProps; sources: Sources; attribution?: boolean }
function DecisionPanel({ lab, sources, attribution }: PanelProps): ReactElement {
  const [rule, setRule] = useState<Rule>('Decision log')
  const { plans, all, phase, inspect } = lab
  const data = useMemo(() => decisions(sources, plans, all, rule, phase).sort((a, b) => b.signal.cursorTs - a.signal.cursorTs),
    [sources, plans, all, phase, rule])
  return <><div className="lab-row"><label>Opportunity source<select value={rule} onChange={e => setRule(e.target.value as Rule)}>
    {rules.map(r => <option key={r}>{r}</option>)}</select></label><small>Full phase · trade filters do not remove untaken opportunities.</small></div>
    <details><summary>Signal and fill methodology</summary>{rule === 'Decision log' ? <p>Planned means Take. Links use the latest unused plan before a same-session, same-symbol, same-side entry. Skipped and missed are explicit. Invalidated setups and rule violations are excluded.</p>
      : <p>Scan every complete minute after 20 contiguous minutes. {rule === '20m breakout' ? 'Close beyond the previous range; follow the break.' : 'Pierce exactly one prior extreme and close strictly inside; fade the break.'} Enter one contract at next open, stop one tick beyond the signal bar, target twice the distance from signal close to stop, expire after 30 minutes. First same-direction entry in the next minute counts as executed. Unlogged signals are not assumed to be deliberate skips.</p>}
    <p>Entry at the decision close means next-open market. A better price is a limit; a worse one is a stop. Cancel unfilled orders or flatten at the first open at or after expiry. Stops win intrabar ties. Market and stop fills include slippage, limits do not. Fees apply on both sides.</p></details>
    {!data.length && <p className="lab-flag">{rule === 'Decision log' ? 'No decisions logged. Log a policy before trading or choose a coded scan.' : 'No setups detected. Check contiguous minute coverage.'}</p>}
    {lab.study?.condition && <p className="lab-flag">Execution links and the ledger use the locked cohort. The opportunity universe scans all signals in those sessions; untaken setups are not filtered by trade outcomes or inferred entry context.</p>}
    {attribution ? <BridgePanel data={data} rows={all} inspect={inspect} /> : data.length > 0 && <Selection key={rule} data={data} inspect={inspect} />}
  </>
}

function compare(data: Decision[]) {
  const eligible = data.filter(d => d.status !== 'Excluded')
  const settled = eligible.filter(d => d.trade)
  const groups = ['Executed', 'Skipped', 'Missed', 'Not taken', 'Unmatched take']
  const samples: [string, WindowStats][] = [['All eligible · shadow', risk(settled.map(d => d.trade!))]]
  const executed = settled.filter(d => d.group === 'Executed')
  const skipped = settled.filter(d => ['Skipped', 'Missed', 'Not taken'].includes(d.group))
  for (const name of groups) {
    const subset = eligible.filter(d => d.group === name)
    if (subset.length) samples.push([name + ' · shadow / ' + subset.length, risk(subset.flatMap(d => d.trade ?? []))])
  }
  const actualSources = eligible.filter(d => d.group === 'Executed' && d.status !== 'Inconsistent link' && d.status !== 'Partial · still open')
  const actual = actualSources.map(d => {
    const last = d.actual.at(-1)!
    const pnl = net(d.actual)
    const initial = d.actual.reduce((n, t) => n + (t.initialRiskCents ?? 0), 0)
    return { ...last, realizedCents: pnl, feesCents: d.actual.reduce((n, t) => n + t.feesCents, 0),
      ambiguous: d.actual.some(t => t.ambiguous), initialRiskCents: initial,
      rMultiple: d.actual.every(t => (t.initialRiskCents ?? 0) > 0) ? pnl / initial : d.actual.length === 1 ? last.rMultiple : null }
  })
  if (actual.length) samples.push(['Executed · all actual', risk(actual)])
  if (executed.length && actual.length !== executed.length) {
    samples.push(['Executed · paired actual', risk(actual.filter((_, i) => actualSources[i].trade))])
  }
  const take = samples.find(([label]) => label.startsWith('Executed · shadow'))?.[1].mean
  const pass = risk(skipped.map(d => d.trade!)).mean
  return { eligible: eligible.length, settled: settled.length, samples, delta: take == null || pass == null ? null : take - pass }
}

function Selection({ data, inspect }: { data: Decision[]; inspect: Inspect }): ReactElement {
  const report = useMemo(() => compare(data), [data])
  const [filter, setFilter] = useState('All')
  const visible = filter === 'All' ? data : data.filter(d => d.group === filter || d.status === filter)
  return <><p className="lab-flag">{report.eligible} eligible · {data.length - report.eligible} excluded · {report.settled} settled shadows · {data.filter(d => d.status === 'Unfilled').length} expired unfilled.
    {' '}Selection spread: {report.delta === null ? 'needs executed and untaken outcomes' : report.delta.toFixed(2) + 'R per trade, executed minus untaken under the same rules'}.</p>
    {report.samples.some(([, sample]) => sample.count) && <EvidenceTable samples={report.samples} />}
    <p>Only settled paths enter shadow samples. Actuals combine linked exits, including legacy plans without a shadow policy. Missing policies, gaps, pending orders and open paths are not zero returns.</p>
    <div className="lab-row"><label>Decisions<select value={filter} onChange={e => setFilter(e.target.value)}><option>All</option>
      {[...new Set(data.flatMap(d => [d.group, d.status]))].map(x => <option key={x}>{x}</option>)}</select></label><small>{visible.length} observations</small></div>
    <Sheet title="Opportunity outcomes" columns={['Decision · UTC','Setup','Choice','Entry / stop / target · ticks','Expiry · UTC','Path','Shadow fills · UTC','Shadow net','Actual net','Review']}
      items={visible} render={({ signal: s, group, status, type, trade, actual }) => <tr key={s.id}><td>{date(s.cursorTs)}</td><td>{s.symbol} · {s.side} · {s.setup}</td><td>{group}</td>
        <td>{s.policy ? [s.policy.entryTicks, s.policy.stopTicks, s.policy.targetTicks].join(' / ') + ' × ' + s.policy.qty : '—'} {type}</td>
        <td>{s.policy && date(s.policy.expiresTs)}</td><td>{status}{trade?.ambiguous && ' · ambiguous'}</td>
        <td>{trade && <>{date(trade.entryTs)} @ {trade.entryPriceTicks} → {date(trade.exitTs)} @ {trade.exitPriceTicks}</>}</td>
        <td>{cash(trade?.realizedCents ?? null)}</td><td>{cash(actual.length ? net(actual) : null)}</td>
        <td><InspectFills rows={actual} inspect={inspect} />{s.captured && <details><summary>Capture</summary><img src={s.captured} alt="Decision chart" loading="lazy" /></details>}</td></tr>} />
  </>
}

function BridgePanel({ data, rows, inspect }: { data: Decision[]; rows: Row[]; inspect: Inspect }): ReactElement {
  const b = useMemo(() => reconcile(data, rows), [data, rows])
  const samples = useMemo<[string, WindowStats][]>(() => [['Baseline · net', risk(b.parts.map(p => p.decision.trade!))],
    ['Matched ledger', risk(b.matched)], ['Unmatched ledger', risk(b.unmatched)]], [b])
  let running = 0
  return <><p>Use settled shadows only. Selection removes skipped, missed and untaken signals. Unmatched takes, unresolved paths and unrelated fills stay outside the bridge. Scale-outs share one baseline.</p>
    {b.parts.length > 0 ? <><p className="lab-flag" role={b.valid ? 'status' : 'alert'}>{b.valid ? 'Reconciled' : 'Check failed'} · {b.parts.length} of {data.length} signals · residual {cash(b.residual)} · {cash(b.actual)} matched + {cash(net(b.unmatched))} outside = {cash(net(rows))} phase net</p>
      <div className="lab-table"><table aria-label="Net attribution"><thead><tr><th>Fixed order</th><th>Effect</th><th>Running total</th></tr></thead>
        <tbody>{components.map((label, i) => { running += b.totals[i]; return <tr key={label}><td>{label}</td><td>{cash(b.totals[i])}</td><td>{cash(running)}</td></tr> })}
          <tr><th>Matched actual</th><td></td><td>{cash(b.actual)}</td></tr></tbody></table></div>
      <details><summary>Attribution methodology</summary><p>Entry replaces the modeled quote at planned size; exit replaces the exit quote at that size; sizing restores actual quantity. Commission is recorded. Slippage is estimated from the policy entry type and recorded exit reason (manual treated as market). It is added back before comparing quotes and deducted once. Fees and net remain exact ledger cents.</p></details>
      <EvidenceTable samples={samples} />
      <details><summary>Inspect contributions</summary><Sheet title="Per-opportunity attribution" columns={['Signal', ...components, 'Actual', 'Residual', 'Review']}
        items={b.parts} render={p => <tr key={p.decision.signal.id}><td>{date(p.decision.signal.cursorTs)} · {p.decision.signal.setup}</td>
          {p.effects.map((v, i) => <td key={components[i]}>{cash(v)}</td>)}<td>{cash(p.actual)}</td><td>{cash(p.residual)}</td>
          <td><InspectFills rows={p.decision.actual} inspect={inspect} /></td></tr>} /></details></> : <p>No settled, attributable opportunities.</p>}
    {!!b.unmatched.length && <details><summary>Outside the bridge · {b.unmatched.length} exits · {cash(net(b.unmatched))}</summary>
      <Sheet title="Unmatched ledger" columns={['Entry · UTC','Symbol','Plan','Net','Review']} items={b.unmatched} render={r => <tr key={keyOf(r)}><td>{date(r.entryTs)}</td>
        <td>{r.symbol} · {r.side}</td><td>{r.plan?.setup ?? 'No link'}</td><td>{cash(r.realizedCents)}</td><td><button onClick={() => inspect(r)}>Inspect</button></td></tr>} /></details>}
  </>
}

export function Opportunities(lab: LabProps): ReactElement {
  return <LocalHistory lab={lab}>{sources => <DecisionPanel lab={lab} sources={sources} />}</LocalHistory>
}
export function Attribution(lab: LabProps): ReactElement {
  return <LocalHistory lab={lab}>{sources => <DecisionPanel lab={lab} sources={sources} attribution />}</LocalHistory>
}

const inputs: [keyof Settings, string, number, number, number][] = [
  ['rr','Fixed target · R',0.25,100,0.25], ['be','Move stop at · R',0.25,100,0.25], ['minutes','Hold · minutes',1,1440,1],
  ['atr','ATR multiple',0.25,50,0.25], ['swing','Swing · bars',2,500,1], ['losses','Consecutive losses',1,100,1], ['daily','Entries per day',1,1000,1],
]
function Configure({ apply }: { apply: (settings: Settings) => void }): ReactElement {
  const [error, setError] = useState('')
  function submit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const next = { ...defaults }
    for (const [key, name, min, max, step] of inputs) {
      const n = Number(data.get(key))
      if (!Number.isFinite(n) || n < min || n > max || n % step) { setError('Invalid ' + name); return }
      next[key] = n
    }
    setError(''); apply(next)
  }
  return <details><summary>Configure exit and risk rules</summary><form onSubmit={submit}><div className="lab-grid">
    {inputs.map(([key, name, min, max, step]) => <label key={key}>{name}<input required name={key} defaultValue={defaults[key]} type="number" min={min} max={max} step={step} /></label>)}
    <button className="primary-button">Apply policies</button></div>{error && <p role="alert">{error}</p>}</form></details>
}

function comparisons(sources: Sources, lab: LabProps, cfg: Settings) {
  const cases = positions(lab.all, sources, lab.phase)
  const selected = new Set(lab.rows)
  const entries = cases.filter(p => p.fills.every(r => selected.has(r)))
  const visible = new Set(entries)
  const samples: [string, WindowStats][] = []
  const paths = new Map<Policy, Result[]>()
  for (const policy of policies) {
    const gated = policy === 'Loss streak' || policy === 'Daily limit'
    const results = gated ? simulate(cases, policy, cfg).filter(r => visible.has(r.position)) : simulate(entries, policy, cfg)
    paths.set(policy, results)
    const paired = results.filter(r => r.trade || r.blocked)
    if (!paired.length) continue
    samples.push([policy + ' · actual ' + paired.length + '/' + visible.size, risk(paired.map(r => r.position.actual))],
      [policy + (gated ? ' · admitted' : ' · simulated'), risk(paired.flatMap(r => r.trade ?? []))])
  }
  return { paths, samples, count: visible.size, omitted: lab.rows.length - entries.reduce((n, p) => n + p.fills.length, 0) }
}

function SimulationPanel({ lab, sources }: PanelProps): ReactElement {
  const [settings, apply] = useState(defaults)
  const [policy, setPolicy] = useState<Policy>('Fixed RR')
  const report = useMemo(() => comparisons(sources, lab, settings), [sources, lab, settings])
  const results = report.paths.get(policy)!
  const blocked = results.filter(r => r.blocked).length
  return <><Configure apply={apply} />
    <p className="lab-flag">{report.count} complete entries · {report.omitted} excluded exits. Fixed {settings.rr}R vs 3R · BE at {settings.be}R · {settings.atr} × ATR(14) · swing {settings.swing} bars · {settings.minutes} min · pause after {settings.losses} losses or cap at {settings.daily} entries.</p>
    <details><summary>Simulation rules and limits</summary>
      <p>Combine scale-outs. Each exit rule starts from the recorded entry basis including entry slippage. Treat the first recorded adverse stop as the initial risk. New exits start on the next bar, never the entry bar. Stop first on ambiguous touches. Stops and market exits pay saved slippage; target limits do not. No final excursion data is used.</p>
      <p>Partial exits split whole contracts across 1, 2 and 3R, extras first (two contracts: 1 and 3R). BE moves the stop to the entry grid price before costs and retains the fixed target. Trails ratchet after each close using trailing mean true range or one tick beyond the trailing extreme. All other timed and trailing policies retain a stop without a target.</p>
      <p>Time exits use the first due open. Session close uses the final bar open before 16:00 on a weekday in the symbol zone, not a holiday calendar. News uses the first scheduled high-impact event across countries, five minutes early or next open if closer. Calendar coverage is required. Missing paths and open positions are not treated as losses or zero returns.</p>
      <p>Gates keep actual exits. They use all prior admitted positions per replay session, reset at UTC midnight, and count losses only after final exit. Blocked entries do not pay costs. Filters select complete positions after gating. Simulated positions may overlap. Compare each policy with its own paired actual row; coverage may differ. Repeat unchanged on independent phases.</p>
    </details>
    {report.samples.length ? <EvidenceTable samples={report.samples} /> : <p>No paired outcomes. Check coverage, initial stops and complete position selection.</p>}
    <div className="lab-row"><label>Inspect policy<select value={policy} onChange={e => setPolicy(e.target.value as Policy)}>{policies.map(p => <option key={p}>{p}</option>)}</select></label>
      <small>{results.filter(r => r.trade).length} settled · {blocked} blocked · {results.filter(r => !r.trade && !r.blocked).length} unresolved</small></div>
    <Sheet title="Simulated position paths" columns={['Entry · UTC','Position','Initial stop','Outcome','Exit · UTC / fills','Actual net','Policy net','Δ net','Review']}
      items={results} render={({ position: { actual: r, fills }, status, trade, blocked, legs }) => <tr key={keyOf(r)}><td>{date(r.entryTs)}</td><td>{r.symbol} · {r.side} × {r.qty} @ {r.entryPriceTicks}</td>
        <td>{r.initialStopTicks ?? '—'}</td><td>{status}{trade?.ambiguous && ' · ambiguous'}</td><td>{trade && date(trade.exitTs)} {legs}</td><td>{cash(r.realizedCents)}</td>
        <td>{cash(blocked ? 0 : trade?.realizedCents ?? null)}</td><td>{cash(blocked ? -r.realizedCents : trade ? trade.realizedCents - r.realizedCents : null)}</td>
        <td><InspectFills rows={fills} inspect={lab.inspect} /></td></tr>} />
  </>
}

export function Simulator(lab: LabProps): ReactElement {
  return <LocalHistory lab={lab} news>{sources => <SimulationPanel lab={lab} sources={sources} />}</LocalHistory>
}
