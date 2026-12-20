import { useState } from 'react'
import { keyOf } from './ResearchTables'
import { featureLabel } from './research-format'
import type { LabProps, MarketContext } from './workbench'

const stamp = (at: number) => new Date(at * 1000).toISOString().slice(0, 19).replace('T',' ')
export function ContextView({ point }: { point: MarketContext }) {
  const data = { ...point.labels, ...point.values }
  return <>
    <p className="lab-flag">{point.symbol} · strictly before {stamp(point.at)} UTC · {point.feed} · {point.path.length} closes · {point.gaps} gaps</p>
    <div className="lab-grid lab-metrics">{Object.entries(data).map(([k,v]) => <div key={k}><small>{featureLabel(k)}</small><div>{typeof v === 'number' ? +v.toFixed(4) : v}</div></div>)}</div>
    <p>Missing coverage is unavailable, never zero. OHLCV cannot identify true CVD, aggressive delta or volume at price.</p>
    <small>Source digest · {point.digest || 'Unavailable'}</small>
  </>
}
export function ContextPanel({rows, plans, contexts, inspect}:LabProps) {
  const [selected, setSelected] = useState('')
  const trade = rows.find(r => keyOf(r) === selected) ?? rows.at(-1)
  const plan = plans.find(p => p.id === selected) ?? (!trade ? plans.at(-1) : undefined)
  const point = plan ? plan.context : trade && contexts.get(keyOf(trade))
  if (!trade && !plan) return <p>Save a decision or close a trade on the chart.</p>
  return <>
    <div className="lab-row"><label>Observation<select value={plan?.id ?? (trade && keyOf(trade))} onChange={e=>setSelected(e.target.value)}>
      <optgroup label="Decisions">{plans.map(p=><option key={p.id} value={p.id}>{stamp(p.cursorTs)} · {p.setup} · {p.disposition}</option>)}</optgroup>
      <optgroup label="Executions">{rows.map(r=><option key={keyOf(r)} value={keyOf(r)}>{stamp(r.entryTs)} · {r.symbol} {r.side} · {r.id.slice(-6)}</option>)}</optgroup>
    </select></label>
    {!plan && trade && <button onClick={()=>inspect(trade)}>Open trade</button>}</div>
    <p>{plan || trade?.plan?.context ? 'Decision snapshot' : trade?.context ? 'Entry snapshot' : 'Reconstructed from the current feed · not a frozen observation'}</p>
    {point ? <ContextView point={point} /> : <p>Snapshot unavailable for this decision.</p>}
  </>
}
