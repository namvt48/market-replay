import { useMemo, useState, type FormEvent } from 'react'
import { useSealedSessions } from '../components/sessions/session-library'
import { cash } from './ResearchTables'
import { stamp } from './journal-data'
import { tone } from './research-format'
import { useReviewLock } from './review-scope'
import { useReviewWorker } from './review-worker'
import { options, type readPortfolio, type Option, type Run, type PortfolioJob } from './portfolio-source'
import type { PortfolioReport } from './portfolio-core'
import type { LabProps } from './workbench'

const worker = () => new Worker(new URL('./portfolio-worker.ts',import.meta.url),{ type:'module' })
const n = (x: number | null) => x === null ? '—' : x.toFixed(2)
function pct(x: number | null) {
  if (x === null) return '—'
  if (x && Math.abs(x) < 0.0001) return x < 0 ? '>−0.01%' : '<0.01%'
  return (100*x).toFixed(2)+'%'
}
const day = (d: number) => stamp(d*86400).slice(0,10)
type Data = Awaited<ReturnType<typeof readPortfolio>>
interface ReportProps { data: Data; report: PortfolioReport; inspect: LabProps['inspect'] }
interface RunProps { run: Run; catalog: LabProps['catalog']; inspect: LabProps['inspect'] }

function Pager({ start, size, set }: { start: number; size: number; set: (start: number) => void }) {
  if (size <= 30) return null
  return <div className="lab-row"><button disabled={!start} onClick={() => set(start-30)}>Previous</button>
    <span>{start+1}–{Math.min(start+30,size)} / {size}</span><button disabled={start+30 >= size} onClick={() => set(start+30)}>Next</button></div>
}

// Horizontal distance is elapsed wall time. Compress vertical runs at the
// same pixel to their extreme values, keeping the exact ledger below.
function Chart({ report:{ points,capital } }: { report: PortfolioReport }) {
  const first = points[0].ts, last = points.at(-1)!.ts
  const drawing = useMemo(() => {
    let high = capital, low = capital
    for (const p of points) { high = Math.max(high,p.equity); low = Math.min(low,p.equity) }
    const y = (v: number) => high === low ? 81 : 6 + Math.round((high-v)*150/(high-low))
    let line = 'M0 '+y(capital), previous = -1, min = capital, max = capital, end = capital
    function emit() {
      if (previous >= 0) line += ' H'+previous+' V'+y(min)+' V'+y(max)+' V'+y(end)
    }
    for (const p of points) {
      if (!p.closes.length) continue
      const x = Math.round(998*(p.ts-first)/(last-first || 1))+1
      if (x !== previous) { emit(); min = max = p.equity; previous = x }
      min = Math.min(min,p.equity); max = Math.max(max,p.equity); end = p.equity
    }
    emit()
    return { line:line+' H1000', zero:y(capital), low, high }
  },[points,capital,first,last])
  return <>
    <h2>Realized equity · UTC</h2>
    <small>{cash(drawing.low)} – {cash(drawing.high)} · starting equity {cash(capital)}</small>
    <svg width="100%" height="166" preserveAspectRatio="none" viewBox="0 0 1000 166" role="img" aria-label="Realized equity by exit time">
      <path d={'M0 '+drawing.zero+' H1000'} stroke="var(--color-muted)" strokeDasharray="4 3" />
      <path d={drawing.line} fill="none" stroke="var(--color-active-bright)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="lab-row" style={{justifyContent:'space-between'}}><small>{stamp(first)}</small><small>{stamp(last)}</small></div>
  </>
}

function Timeline({ report:r, data, inspect }: ReportProps) {
  const [start,set] = useState(0)
  return <>
    <Chart report={r} />
    <p>Peak concurrent sleeves: {r.maxActive} · peak allocated capital in use {cash(r.maxCapital)} · {r.concurrent.toLocaleString('en-US')} seconds with overlap.</p>
    <details><summary>Equity and exposure ledger</summary>
      <p>After each timestamp, a sleeve is active from entry up to but not including exit. One active sleeve counts once, including scale-outs. This measures deployed allocations, not margin or notional. {r.instantaneous} same-bar exits have no measurable exposure duration.</p>
      <div className="lab-table lab-numeric"><table aria-label="Portfolio events"><thead>
        <tr><th>Time · UTC</th><th>Equity</th><th>Drawdown</th><th>Active sleeves</th><th>Capital in use</th><th>Review closes</th></tr>
      </thead><tbody>{r.points.slice(start,start+30).map(p => <tr key={p.ts}>
        <td>{stamp(p.ts)}</td><td>{cash(p.equity)}</td><td>{cash(p.dd)}</td><td>{p.active}</td><td>{cash(p.atRisk)}</td>
        <td>{p.closes.map(({ source,index }) => <button key={source+':'+index} onClick={() => inspect(data.ledger[source][index])}>
          #{source+1} · {data.ledger[source][index].symbol}</button>)}</td></tr>)}</tbody></table></div>
      <Pager {...{start,set,size:r.points.length}} />
    </details>
  </>
}

function Dependence({ report:r, data:{ input } }: ReportProps) {
  const [selected,choose] = useState(0), [start,set] = useState(0)
  const pair = r.pairs[selected], names = input.sleeves.map((s,i) => '#'+(i+1)+' · '+s.name)
  const rolling = pair.rolling
  return <>
    <h2>Correlation and drawdown overlap</h2>
    <p>Pearson correlation of daily net changes on shared UTC exit dates. Select a pair for its rolling series. Fewer than three dates or zero variance gives no estimate.</p>
    <div className="lab-table lab-numeric"><table aria-label="Correlation matrix"><thead><tr><th>Pair · r / days</th>
      {names.map((_,i) => <th key={i}>#{i+1}</th>)}</tr></thead>
      <tbody>{names.map((name,i) => <tr key={i}><td>{name}</td>{names.map((_,j) => {
        if (i === j) return <td key={j}>—</td>
        const index = r.pairs.findIndex(p => p.a === Math.min(i,j) && p.b === Math.max(i,j)), p = r.pairs[index]
        return <td key={j}><button aria-pressed={index === selected} onClick={() => { choose(index); set(0) }}>{n(p.r)} / {p.n}</button></td>
      })}</tr>)}</tbody></table></div>
    <div className="lab-brief"><strong>#{pair.a+1} × #{pair.b+1} · r {n(pair.r)}</strong>
      <span>{pair.losses} joint loss days · {pair.both}/{pair.either} underwater overlap · {pct(pair.either ? pair.both/pair.either : null)}</span></div>
    <p>Overlap counts shared dates when both finish below their own prior daily peaks, divided by dates when either does. Missing dates are never filled with zeros.</p>
    <h2>Rolling correlation · {input.window} shared days</h2>
    {rolling.length ? <><div className="lab-table lab-numeric"><table aria-label="Rolling correlation"><thead>
      <tr><th>Through · UTC</th><th>From · UTC</th><th>r</th><th>−1 to +1</th></tr></thead>
      <tbody>{Array.from({length:Math.min(30,rolling.length-start)},(_,i) => {
        const v = rolling[rolling.length-1-start-i]
        return <tr key={v.day}><td>{day(v.day)}</td><td>{day(v.start)}</td><td>{n(v.r)}</td>
          <td>{v.r !== null && <svg width="154" height="16" aria-hidden="true"><path d="M77 0V16" stroke="var(--color-muted)" />
            <path d={'M77 8h'+75*v.r} stroke="var(--color-active-bright)" strokeWidth="7" /></svg>}</td></tr>
      })}</tbody></table></div><Pager {...{start,set,size:rolling.length}} /></> : <p>Not enough shared exit dates for this window.</p>}
  </>
}

function Risk({ report:r, data:{ input } }: ReportProps) {
  const [start,set] = useState(0)
  return <>
    <h2>Capital and risk contribution</h2>
    <div className="lab-table lab-numeric"><table aria-label="Capital allocations"><thead><tr>
      <th>Sleeve</th><th>Matched / all</th><th>Allocation</th><th>Weight</th><th>Net</th><th>Fees + stress</th><th>Max DD</th><th>Worst day</th><th>Risk share</th>
    </tr></thead><tbody>{input.sleeves.map((s,i) => {
      const v = r.series[i]
      return <tr key={i}><td>#{i+1} · {s.name}</td><td>{s.trades.length} / {s.total}</td><td>{cash(s.allocation)}</td><td>{pct(s.allocation/r.capital)}</td>
        <td className={tone(v.net)}>{cash(v.net)}</td><td>{cash(v.fees)}</td><td>{cash(v.dd)}</td><td>{v.worst < 0 ? cash(v.worst) : '—'}</td><td>{pct(r.contribution[i])}</td></tr>
    })}</tbody></table></div>
    <p>{r.days} exit days shared by all sleeves. Risk share is each allocated sleeve’s covariance with total net divided by portfolio variance on those days. A hedge can be negative. Needs at least three dates and positive variance.</p>
    <dl className="lab-kpis"><div><dt>Daily Sharpe</dt><dd>{n(r.risk.sharpe)}</dd></div><div><dt>Daily Sortino</dt><dd>{n(r.risk.sortino)}</dd></div>
      <div><dt>VaR 95</dt><dd>{cash(r.risk.var95)}</dd></div><div><dt>CVaR 95</dt><dd>{cash(r.risk.cvar95)}</dd></div></dl>
    <p>Unannualized, zero target, shared dates only. Tail risk needs 20 shared days. Sparse or correlated dates can distort estimates.</p>
    <h2>Joint losses</h2>
    <p>Observed: {r.stressDays.length} shared dates with two or more losing sleeves. Worst portfolio net on those dates: {cash(r.stressDays[0]?.net ?? null)}.</p>
    <p className="lab-flag">Hypothetical simultaneous shock: {cash(r.stress)} · {pct(r.stress === null ? null : r.stress/r.capital)}. Each sleeve repeats {input.shock}% of its own worst loss day. Requires a loss in every sleeve. Not a forecast.</p>
    {!!r.stressDays.length && <details><summary>Observed joint loss dates</summary><div className="lab-table lab-numeric"><table aria-label="Joint losses">
      <thead><tr><th>UTC date</th><th>Losing sleeves</th><th>Net across all sleeves</th></tr></thead>
      <tbody>{r.stressDays.slice(start,start+30).map(d => <tr key={d.day}><td>{day(d.day)}</td><td>{d.losses}</td><td>{cash(d.net)}</td></tr>)}</tbody>
    </table></div><Pager {...{start,set,size:r.stressDays.length}} /></details>}
  </>
}

function Results(props: ReportProps) {
  const { report:r } = props
  return <>
    <dl className="lab-kpis"><div><dt>Ending equity</dt><dd>{cash(r.equity)}</dd></div><div><dt>Net P&amp;L</dt><dd className={tone(r.equity-r.capital)}>{cash(r.equity-r.capital)}</dd></div>
      <div><dt>Return</dt><dd>{pct((r.equity-r.capital)/r.capital)}</dd></div><div><dt>Max drawdown</dt><dd>{cash(r.drawdown)}</dd></div></dl>
    <p>Recorded costs included once. Added {props.data.input.extra}¢ per contract per side before scaling. {r.ambiguous} ambiguous closes. Realized only, no intratrade marks or margin calls.</p>
    <Timeline {...props} /><Risk {...props} /><Dependence {...props} />
  </>
}

function Calculation({ run,catalog,inspect }: RunProps) {
  const job = useMemo(() => {
    const cursors = new Map(run.selected.flatMap(s => s.option.source.sessions.map(w => [w.id,w.cursorTs] as const)))
    return { run, plans:catalog.plans.filter(p => p.cursorTs <= (cursors.get(p.sessionId) ?? -1)) }
  },[run,catalog])
  const result = useReviewWorker<PortfolioJob,Omit<ReportProps,'inspect'>>(worker,job)
  if (result?.error) return <p role="alert">{result.error}</p>
  if (!result?.value) return <p role="status">Aligning strategy journals…</p>
  return <Results {...result.value} inspect={inspect} />
}

interface Settings { list: Option[]; catalog: LabProps['catalog']; inspect: LabProps['inspect']; preferred?: string }
function SettingsForm({ list,catalog,inspect,preferred }: Settings) {
  const initial = list.find(o => o.source.id === preferred) ?? list[0]
  const [keys,choose] = useState([initial.key,list.find(o => o !== initial)!.key])
  const [run,setRun] = useState<Run>(), [error,setError] = useState('')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const selected = list.flatMap((option,i) => {
      if (!keys.includes(option.key)) return []
      const value = String(form.get('capital'+i))
      const [whole,fraction = ''] = value.split('.')
      const cents = /^[0-9]+(?:[.][0-9]{1,2})?$/.test(value) ? Number(whole)*100+Number(fraction.padEnd(2,'0')) : 0
      return [{ option, allocation:cents }]
    })
    if (selected.some(s => !s.allocation)) { setError('Enter positive USD allocations with up to two decimal places.'); return }
    setRun({ selected, window:Number(form.get('window')), extra:Number(form.get('extra')), shock:Number(form.get('shock')) })
  }
  return <>
    <form onSubmit={submit} onChange={() => { setRun(undefined); setError('') }}>
      <div className="lab-table"><table aria-label="Strategy selection"><thead><tr><th>Strategy or replay</th><th>Symbols</th><th>Reference capital</th><th>Allocation · USD</th></tr></thead>
        <tbody>{list.map(({source,key,name,capital},i) => {
          const active = keys.includes(key)
          return <tr key={key} data-active={active}><td><label style={{display:'flex',alignItems:'center'}}>
            <input type="checkbox" checked={active} disabled={!active && keys.length >= 12} onChange={() => choose(active ? keys.filter(k => k !== key) : keys.concat(key))} />
            {name}</label></td><td>{[...new Set(source.sessions.map(s => s.symbol))].join(', ')} · {source.sessions.length}</td><td>{cash(capital)}</td>
            <td><input aria-label={name + ' · USD'} name={'capital'+i} required disabled={!active} type="number" min="0.01" max="1000000000" step="0.01" defaultValue={(capital/100).toFixed(2)} /></td></tr>
        })}</tbody></table></div>
      <div className="lab-grid">
        <label>Rolling window · shared days<input type="number" required name="window" min={3} max={252} defaultValue={20} /></label>
        <label>Extra ¢ / side / contract<input type="number" required name="extra" min={0} max={1000000} defaultValue={0} /></label>
        <label>Joint shock · % of worst loss<input type="number" required name="shock" min={100} max={1000} defaultValue={100} /></label>
        <button className="primary-button" disabled={keys.length < 2}>Run portfolio</button>
        {run && <button type="button" onClick={() => setRun(undefined)}>Clear run</button>}
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {run && run.selected.every(s => list.includes(s.option)) && <Calculation {...{ run,catalog,inspect }} />}
  </>
}

export function Portfolio(lab: LabProps) {
  const lock = useReviewLock(lab), sealed = useSealedSessions()
  const { catalog,phase,batches,study,inspect } = lab
  const list = useMemo(() => lock ? [] : options(catalog,phase,sealed),[catalog,phase,sealed,lock])
  if (lock) return <p>{lock}</p>
  if (phase === 'Holdout' || batches.some(b => b.session.studyPhase === 'Holdout')) return <p>Portfolio selection is disabled on holdouts.</p>
  if (lab.all.some(r => r.rewoundAt)) return <p>Switch to the active ledger to combine strategies.</p>
  return <>
    <p>{phase} · Choose 2–12 strategy versions. Unassigned replays are separate sleeves in Discovery only. Locked rules apply; journal filters do not.</p>
    <p>Each allocation scales the recorded net ledger by allocation / reference capital, rounded to cents at each timestamp. Fixed weights at inception, no rebalancing or contract rounding. This is a capital model, not an executable order book.</p>
    <details><summary>Source and alignment rules</summary>
      <p>Use flat, non-rewound replays with recorded starting capital, stable costs and disjoint session ownership. Stop validation and forward sessions first. Active, missing, conflicting and protected sources are unavailable. Paused Discovery journals can still change.</p>
      <p>Simultaneous closes settle together. Equity carries the last realized balance between observations. Statistics pair observed exit dates only. Different histories, timeframes or repeated market moves can bias results. Do not combine copies of a strategy. Retest fixed allocations on independent data.</p>
    </details>
    {list.length >= 2 ? <SettingsForm key={JSON.stringify([phase,list.map(o => o.key)])} {...{ list,catalog,inspect }} preferred={study?.id ?? batches[0]?.session.id} /> :
      <p>Need at least two eligible strategies or Discovery replay journals in this phase.</p>}
  </>
}
