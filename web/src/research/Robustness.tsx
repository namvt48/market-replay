import { useState, type FormEvent } from 'react'
import { cash, EvidenceTable } from './ResearchTables'
import { signedR, stamp } from './journal-data'
import { useReviewLock } from './review-scope'
import { useReviewWorker } from './review-worker'
import { levels, type Grid, type GridInput, type GridResult } from './robustness-core'
import type { LabProps } from './workbench'

const worker = () => new Worker(new URL('./robustness-worker.ts',import.meta.url),{ type:'module' })
const fields: [keyof Grid,string,number,number,number,number][] = [
  ['stop','First stop · ticks',10,1,100000,1], ['stride','Stop step · ticks',5,1,100000,1],
  ['target','First target · R',1,0.25,100,0.25], ['increment','Target step · R',0.5,0.25,100,0.25],
  ['size','Levels per axis',5,3,11,1], ['minutes','Time exit · minutes',30,1,1440,1],
  ['extra','Extra ¢ / side / contract',0,0,1000000,1], ['minDays','Minimum exit days',10,2,10000,1],
]
interface ReportProps { result: GridResult; input: GridInput; inspect: LabProps['inspect'] }

function Paths({ result, input, inspect, selected }: ReportProps & { selected: number }) {
  const [offset,page] = useState(0)
  return <details><summary>Inspect paired entries</summary>
    <div className="lab-table lab-ledger"><table aria-label="Bracket fills"><thead>
      <tr><th>Next open · UTC</th><th>Signal</th><th>Open · ticks</th><th>Exit · UTC</th><th>Fill · ticks</th><th>Reason</th><th>Costs</th><th>Net</th><th>R</th><th>Original</th></tr>
    </thead><tbody>{result.paths.slice(offset,offset+40).map(path => {
      const row = input.rows[path.index], o = path.outcomes[selected], net = o.cents-input.grid.extra*2
      return <tr key={path.index}><td>{stamp(path.at)}</td><td>{row.symbol} · {row.side}</td><td>{path.entry}</td>
        <td>{stamp(o.ts)}</td><td>{o.exit}</td><td>{o.reason === 'manual' ? 'Time exit' : o.reason === 'stopLoss' ? 'Stop loss' : 'Take profit'}{o.ambiguous && ' · ambiguous'}</td>
        <td>{cash(o.fees+o.slip+input.grid.extra*2)}</td><td>{cash(net)}</td><td>{signedR(net/o.risk)}</td>
        <td><button onClick={() => inspect(row)}>Inspect</button></td></tr>
    })}</tbody></table></div>
    {result.paths.length > 40 && <div className="lab-row"><button disabled={!offset} onClick={() => page(offset-40)}>Previous</button>
      <span>{offset+1}–{Math.min(offset+40,result.paths.length)} / {result.paths.length}</span>
      <button disabled={offset+40 >= result.paths.length} onClick={() => page(offset+40)}>Next</button></div>}
  </details>
}

function Matrix(props: ReportProps) {
  const { result:{ cells,paths }, input:{ grid:g } } = props
  const [selected,select] = useState(Math.floor(g.size/2)*(g.size+1))
  const cell = cells[selected], { stats:s } = cell
  const scale = Math.max(0.01,...cells.map(c => Math.abs(c.stats.mean!)))
  return <>
    <div className="lab-brief"><strong>{cells.filter(c => c.stable).length} stable centers</strong>
      <span>{paths.length} paired entries · {cells.length} trials · net mean R</span></div>
    <p>A stable center needs a full 3 × 3 neighborhood. All nine lower 90% bounds must be positive, each with at least {g.minDays} exit days and no ambiguous fills. Select a cell to inspect it.</p>
    <div className="lab-table"><table aria-label="Net expectancy by stop and target"><thead><tr><th>SL / TP</th>
      {cells.slice(0,g.size).map(c => <th key={c.rr}>{c.rr}R</th>)}</tr></thead>
      <tbody>{cells.slice(0,g.size).map((_,y) => <tr key={y}><th scope="row">{cells[y*g.size].sl} ticks</th>
        {cells.slice(y*g.size,(y+1)*g.size).map((c,x) => {
          const i = y*g.size+x, mean = c.stats.mean!, color = mean < 0 ? 'var(--color-loss-bright)' : 'var(--color-profit-bright)'
          return <td key={x} style={{padding:3}}><button aria-pressed={i === selected} onClick={() => select(i)}
            aria-label={c.sl + 't / ' + c.rr + 'R · ' + signedR(mean)} style={{width:'100%',minWidth:'10ch',whiteSpace:'nowrap',fontFamily:'var(--font-mono)',
              color:mean ? color : 'var(--color-ink)',backgroundColor:'color-mix(in srgb, ' + color + ' ' + (Math.abs(mean)/scale*21) + '%, transparent)',
              boxShadow:c.stable ? 'inset 0 -3px var(--color-profit-bright)' : undefined}}>
            {signedR(mean)}{c.stable && ' · stable'}</button></td>
        })}</tr>)}</tbody></table></div>
    <h2>{cell.sl} ticks / {cell.rr}R · {cell.tp} target ticks</h2>
    <p>Neighborhood including center: {cell.positive}/{cell.neighbors} positive · floor {signedR(cell.floor)} · span {cell.range.toFixed(2)}R.</p>
    <dl className="lab-kpis">
      <div><dt>Paired entries</dt><dd>{s.count}</dd></div><div><dt>90% interval</dt><dd>{s.interval?.map(signedR).join(' … ') ?? '—'}</dd></div>
      <div><dt>Max drawdown</dt><dd>{cash(s.drawdown)}</dd></div><div><dt>Total costs</dt><dd>{cash(s.fees+cell.slip)}</dd></div>
    </dl>
    <p>Commission {cash(s.fees-g.extra*2*s.count)} · slippage {cash(cell.slip)} · added stress {cash(g.extra*2*s.count)}. Before stress: {signedR(cell.recordedCostMean)}. {s.ambiguous} ambiguous fills.</p>
    <EvidenceTable samples={[[cell.sl+'t / '+cell.rr+'R',s]]} />
    <Paths {...props} selected={selected} />
  </>
}

function Scan({ input, inspect, clear }: Omit<ReportProps,'result'> & { clear: () => void }) {
  const output = useReviewWorker<GridInput,GridResult>(worker,input), result = output?.value
  if (!output) return <div className="lab-row"><span role="status">Replaying native bars…</span><button onClick={clear}>Cancel</button></div>
  if (!result) return <p role="alert">{output.error}</p>
  return <>
    <p>{input.rows.length} closes · {result.omitted} combined or excluded.</p>
    {!!result.issues.length && <p className="lab-flag">{result.issues.join(' · ')}</p>}
    <details><summary>Feeds and execution costs</summary>{result.feeds.map((s,i) => <p key={i}>{s}</p>)}</details>
    {result.cells.length ? <Matrix {...{ input,result,inspect }} /> : <p>No complete paired paths. Check saved costs, the cursor and native feed coverage.</p>}
  </>
}

export function Robustness(lab: LabProps) {
  const lock = useReviewLock(lab)
  const [run,setRun] = useState<GridInput>(), [error,setError] = useState('')
  const { all:rows, batches, pins, phase, inspect } = lab
  if (lock) return <p>{lock}</p>
  if (phase === 'Holdout' || batches.some(b => b.session.studyPhase === 'Holdout')) return <p>Parameter search is disabled on holdouts.</p>
  if (rows.some(r => r.rewoundAt)) return <p>Switch to the active ledger to explore parameters.</p>
  if (!rows.length) return <p>Record closed replay trades to explore stop and target levels.</p>
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const get = (key: keyof Grid) => Number(data.get(key))
    const grid: Grid = { stop:get('stop'), stride:get('stride'), target:get('target'), increment:get('increment'),
      size:get('size'), minutes:get('minutes'), extra:get('extra'), minDays:get('minDays') }
    try { levels(grid); setRun({ rows,batches,pins,phase,grid }); setError('') }
    catch (err) { setRun(undefined); setError(String(err)) }
  }
  return <>
    <p>{phase} · Full eligible ledger, without journal filters. Each position gives one direction signal. Enter one contract at the next native open and test every bracket on the same signals.</p>
    {batches.some(b => b.session.rewound || b.rewound.length) && <p className="lab-flag">Rewinds recorded. Only active trades count.</p>}
    <details><summary>Execution and uncertainty</summary>
      <p>Distances use the slipped entry rounded to ticks. Target ticks round to nearest; R uses actual entry cost to stop before exit friction. The opening quote takes priority, then stops win ambiguous touches. Market and stop fills pay saved slippage, limits do not. Time exits use the first due open.</p>
      <p>Only entries settled under every setting before a gap or the cursor count. Missing paths can bias estimates. Signals may overlap. This tests exit rules, not a funded account. Replaying a date can duplicate a move.</p>
      <p>Pointwise 90% intervals resample UTC exit days 2,000 times, seed 20250816. Small or correlated samples can mislead. The grid is exploratory, not corrected for multiple searches. Retest fixed settings on independent data.</p>
    </details>
    <form className="lab-grid" onSubmit={submit} onChange={() => { setRun(undefined); setError('') }}>
      {fields.map(([key,label,value,min,max,step]) => <label key={key}>{label}<input name={key} type="number" required defaultValue={value} min={min} max={max} step={step} /></label>)}
      <button className="primary-button">Run grid</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {run && run.rows === rows && run.batches === batches && run.pins === pins && run.phase === phase &&
      <Scan input={run} inspect={inspect} clear={() => setRun(undefined)} />}
  </>
}
