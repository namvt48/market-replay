import { useMemo, useState, type ReactElement } from 'react'
import { EvidenceTable, cash } from './ResearchTables'
import { measure, type Row, type WindowStats } from './metrics'
import type { LabProps } from './workbench'

export const dateOf = (row: Row): string => new Date(row.exitTs * 1000).toISOString().slice(0, 10)
export const pct = (p: number): string => (p * 100).toFixed(2) + '%'
export const riskR = (v: number | null): string => v === null ? '—' : v.toFixed(3) + 'R'
export type Journal = Pick<LabProps, 'rows' | 'inspect'>

export function TradeList({ rows, inspect }: Journal): ReactElement {
  const [page, setPage] = useState(0)
  const last = Math.max(0, Math.ceil(rows.length / 40) - 1), current = Math.min(page, last), start = current * 40
  return <><div className="lab-table"><table aria-label="Trade evidence">
    <thead><tr><th>Exit · UTC</th><th>Source</th><th>Side</th><th>Net</th><th>R</th><th>Review</th></tr></thead>
    <tbody>{rows.slice(start, start + 40).map((r, i) => <tr key={start + i}>
      <td>{dateOf(r)}</td><td>{r.title} · {r.symbol}</td><td>{r.side} × {r.qty}</td><td>{cash(r.realizedCents)}</td>
      <td>{riskR(r.rMultiple)}</td><td><button onClick={() => inspect(r)}>Inspect #{start + i + 1}</button></td></tr>)}</tbody>
  </table></div>{last > 0 && <div className="lab-row"><button disabled={!current} onClick={() => setPage(current - 1)}>Earlier</button>
    {current + 1} / {last + 1}<button disabled={current === last} onClick={() => setPage(current + 1)}>Later</button></div>}</>
}

export type Group = [string, Row[]]
interface EvidenceProps extends Pick<Journal, 'inspect'> { groups: Group[]; stats?: [string, WindowStats][] }
export function Evidence({ groups, stats, inspect }: EvidenceProps): ReactElement {
  const [choice, setChoice] = useState('')
  const samples = useMemo(() => stats ?? groups.map(([name, rows]): [string, WindowStats] => [name, measure(rows)]), [stats, groups])
  const [expanded, setExpanded] = useState(false)
  const selected = groups.find(([name]) => name === choice) ?? groups[0]
  if (!selected) return <p>No matching trades.</p>
  return <><EvidenceTable samples={samples} active={expanded ? selected[0] : undefined} onSelect={label => { setChoice(label); setExpanded(true) }} />
    <details open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}><summary>Inspect source trades</summary>
    <div className="lab-row"><label>Sample<select value={selected[0]} onChange={e => setChoice(e.target.value)}>
      {groups.map(([name]) => <option key={name}>{name}</option>)}</select></label></div>
    {selected[1].length ? <TradeList key={selected[0]} rows={selected[1]} inspect={inspect} /> : <p>No matching trades.</p>}
  </details></>
}
