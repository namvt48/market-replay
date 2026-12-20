import { useMemo, useState } from 'react'
import { uiText } from '../locale/text'
import { cash, keyOf } from './ResearchTables'
import { TradeLinks } from './Similar'
import { stamp } from './journal-data'
import { qualityMatrix, type RuleSource } from './quality-data'
import { usePositionReview } from './review-scope'
import type { Entry } from './process-data'
import type { LabProps } from './workbench'

export function QualityScore(lab: LabProps) {
  const report = usePositionReview(lab)
  if (!('entries' in report)) return <p>{uiText(report.error)}</p>
  return <>
    <p>{report.entries.length} complete positions · {report.omitted} exits omitted. Scale-outs count once. Net includes recorded costs.</p>
    <Matrix entries={report.entries} lab={lab} />
  </>
}

function Matrix({ entries, lab }: { entries: Entry[]; lab: LabProps }) {
  const [book, choose] = useState('')
  const [source, setSource] = useState<RuleSource>('Full process')
  const [focus, setFocus] = useState('Bad win')
  const ids = useMemo(() => new Set(entries.map(e => e.row.plan?.playbookId)), [entries])
  const filter = ids.has(book) ? book : ''
  const report = useMemo(() => qualityMatrix(filter ? entries.filter(e => e.row.plan?.playbookId === filter) : entries, source), [entries, filter, source])
  const { matrix, score, wins, good, bad } = report
  const mistakes = matrix.get('Bad win')?.length ?? 0
  const selected = matrix.get(focus) ? focus : matrix.has('Bad win') ? 'Bad win' : matrix.keys().next().value!
  return <>
    <div className="lab-row"><label>Playbook version<select value={filter} onChange={e => choose(e.target.value)}>
      <option value="">All positions</option>
      {lab.catalog.playbooks.filter(b => ids.has(b.id)).map(b => <option key={b.id} value={b.id}>{b.strategy} / {b.setup} · {b.version}</option>)}
    </select></label><label>Process evidence<select value={source} onChange={e => setSource(e.target.value as RuleSource)}>
      <option value="Full process">Full process</option><option value="Playbook checks">Playbook checks</option>
    </select></label></div>
    <h3>Quality score · {score == null ? '—' : (100*score).toFixed(1)+'%'}</h3>
    <p>{good} good / {good+bad} classified positions. The score ignores P&amp;L. Unknowns stay outside the denominator.</p>
    <p>{source === 'Full process' ? 'Good requires every playbook and execution check to pass, including risk, size, expiry and bracket management. One failure is bad. Missing evidence without a failure is unknown.'
      : 'Only the pre-entry checklist counts. All checks must pass. Missing or mismatched checklists are unknown.'}</p>
    {mistakes > 0 && <p className="lab-flag"><button onClick={() => setFocus('Bad win')}>Review bad wins</button> {mistakes} of {wins} profitable positions broke rules. Profit does not validate the process.</p>}
    <div className="lab-table"><table aria-label="Process by net outcome"><thead><tr><th>Process</th><th>Win</th><th>Loss</th><th>Flat</th></tr></thead><tbody>
      {['Good','Bad','Unknown'].map(process => <tr key={process}><th scope="row">{uiText(process)}</th>
        {['win','loss','flat'].map(outcome => {
          const key = process + ' ' + outcome, n = matrix.get(key)?.length ?? 0
          return <td key={key}><button disabled={!n} aria-pressed={selected === key} onClick={() => setFocus(key)}>{uiText(key)} · {n}</button></td>
        })}</tr>)}
    </tbody></table></div>
    <Audit key={selected} label={selected} entries={matrix.get(selected)!} inspect={lab.inspect} source={source} />
  </>
}

interface AuditProps { label: string; entries: Entry[]; inspect: LabProps['inspect']; source: RuleSource }
function Audit({ label, entries, inspect, source }: AuditProps) {
  const [limit, more] = useState(25)
  return <>
    <h3>{uiText(label)} · {entries.length}</h3>
    <p>Links to earlier plans are inferred, not proof of intent. Log a playbook and a fixed policy before entry to fill gaps.</p>
    <div className="lab-table"><table aria-label="Process evidence"><thead><tr>
      <th>Entry · UTC</th><th>Setup</th><th>Recorded checks</th><th>Net</th><th>Inspect fills</th>
    </tr></thead><tbody>{entries.slice(-limit).reverse().map(e => <tr key={keyOf(e.row)}>
      <td>{stamp(e.row.entryTs)}</td><td className="lab-wrap">{e.row.plan?.setup ?? '—'}</td>
      <td className="lab-wrap"><details><summary>{source === 'Playbook checks' ? e.checklist == null ? 'Unknown' : (e.checklist*100).toFixed(0)+'%' : e.process}</summary>
        {[...e.rules].filter(([k]) => source === 'Full process' || k === 'Checklist' || k.includes(' · ')).map(([k,pass]) =>
          <p key={k}>{uiText(k)} · {pass == null ? 'Unknown' : pass ? 'Pass' : 'Fail'}</p>)}
      </details>{e.failed.filter(k => source === 'Full process' || k.includes(' · ')).map(rule => <p key={rule}>{uiText(rule)}</p>)}</td>
      <td>{cash(e.row.realizedCents)}</td><td><TradeLinks rows={e.fills} inspect={inspect} /></td>
    </tr>)}</tbody></table></div>
    {entries.length > limit && <button onClick={() => more(limit+25)}>More positions</button>}
  </>
}
