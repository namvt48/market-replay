import { useMemo, useState } from 'react'
import { uiText } from '../locale/text'
import { useReviewStore } from '../store/review-store'
import { stamp, signedR } from './journal-data'
import { usePositionReview } from './review-scope'
import { useReviewWorker } from './review-worker'
import { library, type Category, type Pair } from './quality-data'
import { TradeLinks } from './Similar'
import { cash, keyOf } from './ResearchTables'
import type { Entry } from './process-data'
import type { PairRequest } from './mistake-worker'
import type { LabProps } from './workbench'

const worker = () => new Worker(new URL('./mistake-worker.ts', import.meta.url), { type: 'module', name: 'mistake-pairs' })
const lossRate = (n: number, total: number) => total ? (n*100/total).toFixed(1)+'%' : '—'

export function Mistakes(lab: LabProps) {
  const report = usePositionReview(lab)
  if (!('entries' in report)) return <p>{uiText(report.error)}</p>
  return <>
    <p>{report.entries.length} complete positions · {report.omitted} exits omitted. Each position counts once per failed rule or journal tag, including winners. Categories overlap. Do not add them.</p>
    <Library entries={report.entries} lab={lab} />
  </>
}

function Library({ entries, lab }: { entries: Entry[]; lab: LabProps }) {
  const docs = useReviewStore(s => s.documents)
  const tags = useReviewStore(s => s.tagGroups)
  const [selected, select] = useState('')
  const [version, retry] = useState(0)
  const { batches, pins, inspect } = lab
  const base = useMemo(() => library(entries, docs, tags), [entries, docs, tags])
  const request = useMemo(() => {
    if (!base.length || !entries.some(e => e.row.plan?.policy)) return
    return { entries, batches: batches.map(b => ({ ...b, trades: [] })), pins }
  }, [entries, batches, pins, version, base])
  const result = useReviewWorker<PairRequest, Pair[]>(worker, request)
  const pairs = result?.value
  const categories = useMemo(() => pairs ? library(entries,docs,tags,pairs) : base, [entries,docs,tags,pairs,base])
  const active = categories.find(c => c.id === selected) ?? categories[0]
  if (!active) return <p>No failed checks or journal tags. Log a pre-entry playbook or tag a reviewed trade.</p>
  return <>
    <h3>Loss association</h3>
    <p>Compare the loss rate on failures with passes on the same check. Unknowns are omitted. Tags compare tagged versus untagged positions. Tags describe observations, not necessarily mistakes.</p>
    <div className="lab-table"><table aria-label="Loss association"><thead><tr>
      <th>Rule or tag</th><th>Positions</th><th>Loss rate</th><th>Comparison</th><th>Comparison loss rate</th><th>Observed net</th>
    </tr></thead><tbody>{categories.map(c => <tr key={c.id} data-active={active===c}>
      <td><button className="lab-cell" aria-pressed={active===c} onClick={() => select(c.id)}>{c.tag ? 'Tag' : 'Rule'} · {uiText(c.name)}</button></td>
      <td>{c.indices.length}</td><td>{lossRate(c.losses,c.indices.length)}</td><td>{c.controls}</td><td>{lossRate(c.controlLosses,c.controls)}</td><td>{cash(c.net)}</td>
    </tr>)}</tbody></table></div>
    <h3>Counterfactual cost</h3>
    <p>Cost = pre-entry policy net minus actual net. Positive means the plan did better. The replay uses the original entry, size, stop, target, expiry, commissions and slippage. Only settled, comparable pairs through the cursor count. R uses actual initial risk.</p>
    <p>Links are inferred. This compares the whole policy, not the isolated effect of one mistake. A dash means no estimate.</p>
    {!request ? <p>No fixed policy. Log a shadow trade before entry for a comparison.</p>
      : !result ? <p role="status">Replaying fixed policies…</p> : <>
        {result.error && <p role="alert">{result.error}</p>}
        {pairs && <Costs categories={categories} active={active} select={select} />}
        <button onClick={() => retry(n => n+1)}>Reload policy history</button>
      </>}
    <Details key={active.id} active={active} entries={entries} pairs={pairs} inspect={inspect} />
  </>
}

interface CostsProps { categories: Category[]; active: Category; select: (id: string) => void }
function Costs({ categories, active, select }: CostsProps) {
  return <div className="lab-table"><table aria-label="Counterfactual cost"><thead><tr>
    <th>Rule or tag</th><th>Paired / observed</th><th>Cost</th><th>R eligible</th><th>Cost in R</th>
  </tr></thead><tbody>{categories.map(c => <tr key={c.id} data-active={c===active}>
    <td><button className="lab-cell" aria-pressed={c===active} onClick={() => select(c.id)}>{uiText(c.name)}</button></td>
    <td>{c.paired} / {c.indices.length}</td><td>{cash(c.paired ? c.difference : null)}</td>
    <td>{c.eligible}</td><td>{signedR(c.eligible ? c.riskUnits : null)}</td>
  </tr>)}</tbody></table></div>
}

interface DetailsProps { entries: Entry[]; active: Category; pairs?: Pair[]; inspect: LabProps['inspect'] }
function Details({ entries, active, pairs, inspect }: DetailsProps) {
  const [limit,more] = useState(25)
  return <><h3>{uiText(active.name)}</h3>
    <div className="lab-table"><table aria-label="Paired position evidence"><thead><tr>
      <th>Entry · UTC</th><th>Setup</th><th>Recorded net</th><th>Shadow status</th><th>Policy net</th><th>Cost</th><th>Inspect fills</th>
    </tr></thead><tbody>{active.indices.slice(-limit).reverse().map(i => {
      const {row, fills} = entries[i], pair = pairs?.[i]
      return <tr key={keyOf(row)}><td>{stamp(row.entryTs)}</td><td className="lab-wrap">{row.plan?.setup ?? '—'}</td>
        <td>{cash(row.realizedCents)}</td><td className="lab-wrap">{uiText(pair?.status ?? '—')}</td>
        <td>{cash(pair?.planned ?? null)}</td><td>{cash(pair?.cost ?? null)}</td><td><TradeLinks rows={fills} inspect={inspect} /></td></tr>
    })}</tbody></table></div>
    {active.indices.length > limit && <button onClick={() => more(limit+25)}>More comparisons</button>}
  </>
}
