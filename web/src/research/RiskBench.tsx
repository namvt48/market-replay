import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react'
import { useResearchDefaults } from '../store/research-defaults'
import { EvidenceTable, cash } from './ResearchTables'
import { dateOf, pct, riskR, TradeList, type Journal } from './risk-evidence'
import { defaultSeed, tracePath, type Scenario, type Simulation } from './risk-paths'
import type { RiskInput, RiskOutput } from './risk-worker'
import type { LabProps } from './workbench'

export { Stability } from './risk-stability'

function useCalculation(rows: LabProps['rows']) {
  const [request, setRequest] = useState<RiskInput>()
  const [response, setResponse] = useState<{ request: RiskInput; value: RiskOutput }>()
  const active = request?.rows === rows ? request : undefined
  const value = active && response?.request === active ? response.value : undefined
  useEffect(() => {
    if (!active) return
    let worker: Worker | undefined
    function finish(result: RiskOutput) {
      if (!active) return
      worker?.terminate()
      setResponse({ request: active, value: result })
    }
    try {
      worker = new Worker(new URL('./risk-worker.ts', import.meta.url), { type: 'module', name: 'risk-analysis' })
      worker.onmessage = ({ data }: MessageEvent<RiskOutput>) => finish(data)
      worker.onerror = event => finish({ kind: 'error', message: event.message || 'Risk calculation failed.' })
      worker.postMessage(active)
    } catch (error) { finish({ kind: 'error', message: String(error) }) }
    return () => worker?.terminate()
  }, [active])
  return { run: setRequest, value, pending: !!active && !value }
}

interface RunProps { pending: boolean; label: string; cancel: () => void; result?: RiskOutput }
function Run({ pending, label, cancel, result }: RunProps): ReactElement {
  return <div className="lab-row"><button className="primary-button" disabled={pending}>{label}</button>
    {pending && <><span role="status">Calculating…</span><button type="button" onClick={cancel}>Cancel</button></>}
    {result?.kind === 'error' && <p role="alert">{result.message}</p>}</div>
}

function Seed(): ReactElement {
  return <label>Seed<input required type="number" name="seed" min="0" max="4294967295" defaultValue={defaultSeed} /></label>
}

interface AuditProps extends Journal { simulation: Simulation; settings: Scenario }
function PathAudit({ simulation, settings, rows, inspect }: AuditProps): ReactElement {
  const [expanded, setExpanded] = useState(false), [limit, setLimit] = useState(50)
  const trace = useMemo(() => expanded ? tracePath(rows, settings, simulation) : [], [expanded, rows, settings, simulation])
  const worst = simulation.stress ?? simulation.base
  return <details onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>{simulation.method} · largest {simulation.stress ? 'stressed' : ''} DD {cash(worst.worst)} · path #{worst.worstIndex + 1}</summary>
    <div className="lab-table"><table aria-label="Worst drawdown path"><thead><tr><th>Step</th><th>Original exit · UTC</th>
      <th>Source</th><th>Simulated net</th><th>Equity</th><th>DD</th></tr></thead>
      <tbody>{trace.slice(0, limit).map(({ row, pnl, equity, dd }, i) => <tr key={i}><td>{i + 1}</td><td>{dateOf(row)}</td>
        <td><button onClick={() => inspect(row)}>{row.symbol} · {row.id}</button></td>
        <td>{cash(pnl)}</td><td>{cash(equity)}</td><td>{cash(dd)}</td></tr>)}</tbody></table></div>
    {trace.length > limit && <button onClick={() => setLimit(limit + 50)}>Show next 50 steps</button>}
  </details>
}

interface SummaryProps { name: string; stats: Simulation['base'] }
function Outcome({ name, stats: s }: SummaryProps): ReactElement {
  return <tr><td>{name}</td><td>{cash(s.low)}</td><td>{cash(s.median)}</td><td>{cash(s.high)}</td>
    <td>{cash(s.tail)}</td><td>{pct(s.loss)}</td><td>{pct(s.ruin)}</td><td>{cash(s.dd50)}</td>
    <td>{cash(s.dd95)}</td><td>{cash(s.dd99)}</td><td>{s.streak95}</td><td>{s.duration95}</td></tr>
}

interface PathReportProps extends Journal { report: Extract<RiskOutput, { kind: 'paths' }> }
function PathReport({ report, rows, inspect }: PathReportProps): ReactElement {
  const { simulations, days, settings: cfg, observed, stressed } = report
  const results = simulations.flatMap(s => [<Outcome key={s.method} name={s.method} stats={s.base} />,
    s.stress && <Outcome key={s.method + '-stress'} name={s.method + ' · stress'} stats={s.stress} />])
  return <section><h2>Simulated outcomes</h2>
    <p className="lab-flag">{cfg.paths.toLocaleString('en-US')} paths per method · {rows.length} exits / {days} dates · seed {cfg.seed} ·
      starting equity {cash(cfg.capital)} · ruin at or below {cash(Math.floor(cfg.capital * cfg.floorPct / 100))} ·
      {cfg.sizePct}% exposure · {cfg.extra}¢ extra per side per contract · {cfg.block}-day blocks.</p>
    {days < 20 && <p>Fewer than 20 active days. Tail estimates may be particularly unreliable.</p>}
    {days < 2 && <p>Day resampling requires at least two UTC exit dates. Only order risk is shown.</p>}
    {cfg.block >= days && <p>Block bootstrap omitted: choose a block shorter than the observed day count.</p>}
    <div className="lab-table"><table aria-label="Monte Carlo risk"><thead><tr>
      {['Method', 'Net p05', 'Net p50', 'Net p95', 'Worst 5% mean', 'P(loss)', 'P(ruin)', 'DD p50', 'DD p95',
        'DD p99', 'Loss streak p95', 'Underwater p95'].map(label => <th key={label}>{label}</th>)}
    </tr></thead><tbody>{results}</tbody></table></div>
    <p>Nearest-rank quantiles. Loss means negative terminal net. Ruin counts any close touching the fixed floor;
      paths continue for comparable tails. Streaks count consecutive losses and consecutive closes below peak, respectively.
      No intratrade margin calls, compounding or market impact. Zero simulated events do not rule out risk.</p>
    <h2>Audit the worst drawdown</h2>
    <p>Mulberry32 restarts at the displayed seed per method. Paired stress uses the same paths. Sizing scales net
      after costs to the nearest cent; it does not round positions to contracts. Each step links to its original trade.</p>
    {simulations.map(simulation => <PathAudit key={simulation.method} simulation={simulation} settings={cfg} rows={rows} inspect={inspect} />)}
    <h2>Observed risk at recorded size</h2>
    <EvidenceTable samples={stressed ? [['Recorded', observed], ['Additional costs', stressed]] : [['Recorded', observed]]} />
    <details><summary>Inspect all inputs</summary><TradeList rows={rows} inspect={inspect} /></details>
  </section>
}

export function MonteCarlo({ rows, inspect }: LabProps): ReactElement {
  const { paths, stressCents } = useResearchDefaults()
  const { run, value, pending } = useCalculation(rows)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    run({ rows, kind: 'paths', settings: { paths: Number(data.get('paths')), seed: Number(data.get('seed')),
      capital: Number(data.get('capital')) * 100, floorPct: Number(data.get('floor')), sizePct: Number(data.get('size')),
      extra: Number(data.get('extra')), block: Number(data.get('block')) } })
  }
  if (rows.some(r => r.rewoundAt)) return <p>Switch to active trades to simulate account paths.</p>
  if (rows.length < 2) return <p>Select at least two closed trades. Multiple exit dates enable day and block resampling.</p>
  return <><p>Simulate path risk using recorded net, not filter stress.</p><details><summary>Methodology</summary><p>Shuffle trades without replacement to isolate order risk. Bootstrap entire UTC exit days with replacement,
    individually or in circular blocks of consecutive active days. Both bootstraps preserve within-day order and use
    the observed day count, so trade counts can vary.</p></details>
    <form onSubmit={submit} onChange={() => run(undefined)}>
      <div className="lab-grid">
        <label>Paths per method<input required type="number" name="paths" min="100" max="10000" defaultValue={paths} /></label>
        <Seed />
        <label>Start equity · USD<input required type="number" name="capital" min="1" max="1000000000" defaultValue="50000" /></label>
        <label>Ruin floor · % of start<input required type="number" name="floor" min="0" max="99" defaultValue="80" /></label>
        <label>Exposure · % of original<input required type="number" name="size" min="1" max="500" defaultValue="100" /></label>
        <label>Extra ¢ / side / contract<input required type="number" name="extra" min="0" max="1000000" defaultValue={stressCents} /></label>
        <label>Block · active days<input required type="number" name="block" min="2" max="100" defaultValue="3" /></label>
      </div><Run pending={pending} label="Simulate paths" cancel={() => run(undefined)} result={value} />
    </form>
    {value?.kind === 'paths' && <PathReport rows={rows} inspect={inspect} report={value} />}</>
}

interface PosteriorProps extends Journal { report: Extract<RiskOutput, { kind: 'posterior' }> }
function PosteriorReport({ rows, inspect, report }: PosteriorProps): ReactElement {
  const { settings: cfg, result: { eligible, days, empirical, adjusted }, observed } = report
  const inputs = useMemo(() => rows.filter(r => r.rMultiple !== null), [rows])
  function result(name: string, s: typeof empirical) {
    return <tr><td>{name}</td><td>{riskR(s.mean)}</td><td>{riskR(s.median)}</td><td>{riskR(s.low)} … {riskR(s.high)}</td>
      <td>{pct(s.positive)}</td><td>{pct(s.p)}</td><td>{s.p === 0 || s.p === 1 ? 'Boundary' : pct(s.se)}</td></tr>
  }
  return <section><h2>Posterior for mean R per trade</h2>
    <p className="lab-flag">{eligible} eligible trades across {days} dates · {rows.length - eligible} missing R excluded ·
      {cfg.draws} draws · seed {cfg.seed} · {2 * cfg.pairs} prior days at {riskR(cfg.center)} ± {riskR(cfg.spread)}.</p>
    <div className="lab-table"><table aria-label="Bayesian edge estimates"><thead><tr>
      <th>Model</th><th>Mean</th><th>Median</th><th>95% credible interval</th><th>P(mean &gt; 0)</th>
      <th>P(mean &gt; {riskR(cfg.threshold)})</th><th>MC SE · threshold</th></tr></thead>
      <tbody>{result('Observed support only', empirical)}{adjusted && result('With prior', adjusted)}</tbody></table></div>
    <p>{days < 20 && 'Sparse sample. '}{empirical.low === empirical.high && 'Little observed variation. '}
      Probabilities condition on the model and sample, not future profitability. At 0% or 100%, finite draws cannot resolve
      the tail. Monte Carlo standard error measures sampling noise in the estimate, not uncertainty in the edge.
      Compare the prior sensitivity and check an independent phase.</p>
    <h2>Observed risk · eligible trades</h2><EvidenceTable samples={[["Known R", observed]]} />
    <details><summary>Inspect posterior inputs</summary><TradeList rows={inputs} inspect={inspect} /></details>
    {eligible < rows.length && <details><summary>Inspect excluded trades</summary>
      <TradeList rows={rows.filter(r => r.rMultiple === null)} inspect={inspect} /></details>}
  </section>
}

export function Bayesian({ rows, inspect, study }: LabProps): ReactElement {
  const { minR } = useResearchDefaults()
  const { run, value, pending } = useCalculation(rows)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    run({ kind: 'posterior', rows, settings: { draws: Number(data.get('draws')), seed: Number(data.get('seed')),
      threshold: Number(data.get('threshold')), center: Number(data.get('center')),
      spread: Number(data.get('spread')), pairs: Number(data.get('pairs')) } })
  }
  if (rows.some(r => r.rewoundAt)) return <p>Switch to the active ledger to estimate edge.</p>
  if (!rows.length) return <p>Select closed trades with recorded risk on at least two exit dates.</p>
  return <><p>Estimate mean R from recorded trades, not filter stress. Results assume exchangeable days.</p><details><summary>Methodology</summary><p>Bayesian bootstrap with one Dirichlet(1,…,1) weight vector over UTC exit days per draw.
    Divide weighted total R by weighted eligible trade count. This retains actual wins, losses and partial outcomes,
    assumes exchangeable days, and does not extrapolate beyond the supplied support. Uses recorded R, not filter stress.</p>
    <p>Each prior pair adds two equally weighted-in-expectation pseudo-days at center ± spread, each with the sample’s
      average eligible trade count. Set pairs to zero for the empirical model alone.</p></details>
    <form onSubmit={submit} onChange={() => run(undefined)}><div className="lab-grid">
      <label>Threshold · R<input required type="number" step="any" min="-10000" max="10000" name="threshold" defaultValue={study?.minR ?? minR} /></label>
      <label>Prior center · R<input required type="number" step="any" min="-10000" max="10000" name="center" defaultValue="0" /></label>
      <label>Prior spread · R<input required type="number" step="any" min="0" max="10000" name="spread" defaultValue="1" /></label>
      <label>Prior pairs<input required type="number" min="0" max="50" name="pairs" defaultValue="1" /></label>
      <label>Draws<input required type="number" min="100" max="10000" name="draws" defaultValue="5000" /></label>
      <Seed /></div><Run pending={pending} label="Estimate posterior" cancel={() => run(undefined)} result={value} />
    </form>
    {value?.kind === 'posterior' && <PosteriorReport report={value} rows={rows} inspect={inspect} />}</>
}
