import type { TestingReport } from './testing-worker'

const decimal = (v: number | null) => v == null ? '—' : Number(v.toPrecision(5)).toString()
const pct = (v: number | null) => v == null ? '—' : decimal(100 * v) + '%'
interface Props { report: TestingReport }

function download(report: TestingReport) {
  const link = document.createElement('a')
  link.download = 'market-replay-multiple-testing.json'
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

function Family({ report: { matrix, family, stats, settings } }: Props) {
  const hits = family.tests.filter(t => t.reject).length
  const globalTests: [string, number, number][] = [['White Reality Check', family.white, family.rcP], ['Hansen SPA', family.spa, family.spaP]]
  return <>
    <h3>Benchmark tests</h3>
    <p>Null: no configuration has positive mean excess return. White’s Reality Check uses the largest √N × mean;
      Hansen SPA uses the largest studentized value, floored at zero. Neither global test identifies the winner.</p>
    <div className="lab-table"><table aria-label="Global performance tests">
      <thead><tr><th>Family test</th><th>Statistic</th><th>One-sided p</th><th>At α = {pct(settings.alpha)}</th></tr></thead>
      <tbody>{globalTests.map(([label, value, p]) =>
        <tr key={label}><td>{label}</td><td>{decimal(value)}</td><td>{decimal(p)}</td><td>{p <= settings.alpha ? 'Reject' : 'Do not reject'}</td></tr>)}</tbody>
    </table></div>
    <p>Stationary bootstrap: shared circular date blocks with geometrically distributed lengths averaging {settings.block} observations.
      White centers every column. SPA retains the negative drift where t &lt; {decimal(family.cutoff)}; σ is the conditional long-run SD.</p>
    <h3>False discovery rate</h3>
    <p>{hits} of {stats.length} reject after Benjamini–Yekutieli correction at {pct(settings.alpha)}. BY allows arbitrary dependence;
      use Benjamini–Hochberg only under independence or positive regression dependence. Both adjust the same one-sided centered bootstrap p-values.</p>
    <div className="lab-table"><table aria-label="False discovery rate by configuration">
      <thead><tr><th>Configuration</th><th>Mean excess</th><th>σ</th><th>t</th><th>Raw p</th><th>BH adj.</th><th>BY adj.</th><th>BY decision</th></tr></thead>
      <tbody>{family.tests.map((t, i) => <tr key={i}><td>{i + 1}. {matrix.names[i]}</td><td>{pct(stats[i].mean)}</td>
        <td>{pct(t.sd)}</td><td>{decimal(t.statistic)}</td><td>{decimal(t.p)}</td><td>{decimal(t.bh)}</td><td>{decimal(t.by)}</td>
        <td>{t.reject ? 'Reject' : 'Do not reject'}</td></tr>)}</tbody></table></div>
    <details><summary>Risk and return moments</summary>
      <p>Daily excess, not annualized. Drawdown is the largest drop in additive excess. Historical loss VaR and expected shortfall use the worst 5% of observations. Undefined ratios show a dash.</p>
      <div className="lab-table"><table aria-label="Excess return risk">
        <thead><tr><th>Config</th><th>Sharpe</th><th>Sortino</th><th>Max DD</th><th>VaR 95</th><th>CVaR 95</th><th>Skew</th><th>Kurtosis</th><th>Lag 1</th></tr></thead>
        <tbody>{stats.map((s, i) => <tr key={i}><td>#{i + 1}</td><td>{decimal(s.sharpe)}</td><td>{decimal(s.sortino)}</td><td>{pct(s.drawdown)}</td>
          <td>{pct(s.var95)}</td><td>{pct(s.cvar95)}</td><td>{decimal(s.skew)}</td><td>{decimal(s.kurtosis)}</td><td>{decimal(s.serial)}</td></tr>)}</tbody>
      </table></div>
    </details>
  </>
}

function Selection({ report: { dsr, pbo, matrix, stats, settings } }: Props) {
  return <>
    <h3>Selection bias</h3>
    {dsr ? <p>Deflated Sharpe Ratio: {pct(dsr.probability)} for #{dsr.winner + 1} {matrix.names[dsr.winner]}. Observed Sharpe {decimal(stats[dsr.winner].sharpe)} vs
      expected maximum {decimal(dsr.hurdle)} under zero true Sharpe. Across-trial SD {decimal(dsr.spread)}; {dsr.trials} independent trials assumed.</p>
      : <p>Deflated Sharpe unavailable: degenerate trial dispersion or moment variance.</p>}
    <p>DSR uses the Bailey–López de Prado expected-maximum approximation and a skew / non-excess kurtosis correction.
      It assumes independent observations and an independent trial count, not just different labels. Correlation, few trials or serial dependence can distort it.</p>
    <p>Probability of backtest overfitting: {pct(pbo.probability)}. CSCV uses all {pbo.splits} half-splits of {settings.folds} contiguous blocks
      (sizes differ by at most one). It counts in-sample Sharpe winners at or below the out-of-sample median rank, using midranks and equal weight for ties.</p>
    {pbo.invalid ? <p role="alert">PBO withheld: {pbo.invalid} splits have undefined Sharpe. Add observations or change the block count.</p> :
      <details><summary>Out-of-sample rank distribution · {pbo.ties} tied training splits</summary>
        <p>Percentile = ascending rank / (configurations + 1). Bins include their lower edge. Small families have coarse ranks.</p>
        <div className="lab-table"><table aria-label="Out-of-sample winner ranks"><thead><tr><th>Percentile</th><th>Split weight</th><th>Share</th></tr></thead>
          <tbody>{pbo.histogram.map((weight, i) => <tr key={i}><td>{i * 10}–{(i + 1) * 10}%</td><td>{decimal(weight)}</td><td>{pct(weight / pbo.splits)}</td></tr>)}</tbody>
        </table></div>
      </details>}
  </>
}

type Fold = TestingReport['cv'][number]
function Pick({ pick }: { pick: Fold['forward'] }) {
  return <><td>{pick?.selected.map(i => '#' + (i + 1)).join(' + ') ?? '—'}</td><td>{decimal(pick?.trainSR ?? null)}</td>
    <td>{decimal(pick?.testSR ?? null)}</td><td>{pct(pick?.mean ?? null)}</td></>
}

function Validation({ report: { cv, settings } }: Props) {
  return <>
    <h3>Purged cross-validation</h3>
    <p>Each contiguous test fold selects the highest training Sharpe, equally weighting ties. Purge every training interval touching the test information span.
      Embargo the next {settings.embargo} observations after test end, counting overlap only once. Lookback: {settings.lookback} observations before each interval start.</p>
    <p>CSCV and two-sided purged CV can train on later dates. Only the expanding window uses strictly earlier, non-overlapping data.
      This validates selection among fixed return paths, not model fitting. A missing pick means fewer than ten training observations or undefined training Sharpe.</p>
    {(['forward', 'purgedCV'] as const).map(method => <div key={method}>
      <h4>{method === 'forward' ? 'Expanding window · past only' : 'Purged folds · two-sided'}</h4>
      <div className="lab-table"><table><thead><tr><th>Test dates · UTC</th><th>Span start</th><th>Test N</th><th>Train N</th>
        {method === 'purgedCV' && <><th>Purged</th><th>Embargoed</th></>}<th>Pick</th><th>Train SR</th><th>Test SR</th><th>Test mean</th></tr></thead>
        <tbody>{cv.map(f => <tr key={f.first}><td>{f.first} → {f.through}</td><td>{f.from}</td><td>{f.n}</td><td>{method === 'forward' ? f.past : f.train}</td>
          {method === 'purgedCV' && <><td>{f.purged}</td><td>{f.held}</td></>}<Pick pick={f[method]} /></tr>)}</tbody></table></div>
    </div>)}
  </>
}

export function TestingResults({ report }: Props) {
  const { matrix: { dates, names }, audit, settings, family, pbo, dsr } = report
  return <>
    <div className="lab-row"><h3>{names.length} configurations · {dates.length} observations</h3>
      <button type="button" onClick={() => download(report)}>Export matrix and results · JSON</button></div>
    <p>{dates[0]} → {dates.at(-1)} UTC · {report.gaps} calendar gaps (largest: {report.maxGap} missing days).
      {audit ? ' Excluded non-shared dates: ' + report.excluded : ' External matrix; provenance unverified.'}</p>
    <p className="lab-flag">Exploratory only. Repeated searches, skipped dates, overlapping labels and changing regimes can invalidate these tests.
      Bootstrap requires weakly dependent, stationary excess returns. Confirm on untouched future data.</p>
    <dl className="lab-kpis"><div><dt>Deflated Sharpe</dt><dd>{pct(dsr?.probability ?? null)}</dd></div>
      <div><dt>PBO</dt><dd>{pct(pbo.probability)}</dd></div><div><dt>Reality Check p</dt><dd>{decimal(family.rcP)}</dd></div>
      <div><dt>SPA p</dt><dd>{decimal(family.spaP)}</dd></div></dl>
    <p>{settings.draws} draws · seed {settings.seed} · minimum p = {decimal(1 / (settings.draws + 1))} with add-one correction.
      Monte Carlo SE near α ≈ {decimal(Math.sqrt(settings.alpha * (1 - settings.alpha) / settings.draws))}. Check sensitivity to block length and seed.</p>
    {audit && <details><summary>Journal coverage and ambiguous fills</summary>
      {audit.map((a, i) => <p key={a.id}>#{i + 1} {a.name} · {a.eligible} of {a.total} closes after locked conditions · {a.ambiguous} ambiguous before alignment · {a.excludedDays} unmatched dates.</p>)}
    </details>}
    <Family report={report} /><Selection report={report} /><Validation report={report} />
  </>
}
