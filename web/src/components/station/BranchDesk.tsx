import { useEffect, useState } from 'react'
import { fetchSessions, fetchTrades } from '../../api/client'
import type { ClosedTrade, ReplaySession } from '../../api/types'
import { fetchBranches, fork, type Branch } from '../../replay/branches'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { signedMoney } from '../sessions/session-library'
import { replaySessionDisplayName } from '../../sources/source-name'

function stats(tape: readonly Pick<ClosedTrade, 'exitTs' | 'realizedCents'>[], point: Branch, original: boolean) {
  const count = tape.length - point.baselineCount
  if (count < 0 || (original && point.baselineCount && tape[point.baselineCount-1].exitTs > point.forkTs)) return null
  let peak = 0, net = 0, drawdown = 0
  for (let i = point.baselineCount; i < tape.length; i++) {
    const t = tape[i]
    if (t.exitTs < point.forkTs) return null
    net += t.realizedCents
    peak = Math.max(peak, net)
    drawdown = Math.max(drawdown, peak - net)
  }
  return { count, net, mean: count ? Math.round(net / count) : null, drawdown }
}

type Choice = { session: ReplaySession; original: boolean; summary: ReturnType<typeof stats> }
const group = (b: Branch) => b.parentId + ':' + b.forkTs + ':' + b.baselineCount
const clock = (ts:number) => new Date(ts * 1000).toISOString().slice(0,19).replace('T',' ')

function Comparison({ point, branches, owner, open }: {point: Branch; branches: Branch[]; owner: string | null; open: (s:ReplaySession,branch:boolean)=>void}) {
  const [choices,setChoices] = useState<Choice[]>()
  const current = useReplaySelector(s => ({ cursorTs: s.cursorTs, journal: s.journal }))
  const [error,setError] = useState('')
  useEffect(()=>{
    let valid = true
    async function load() {
      const parent = (await fetchSessions({summary:true})).find(s=>s.id===point.parentId)
      if (!parent || parent.sealed) throw Error('Original replay unavailable.')
      const sessions = [parent,...branches.filter(b=>group(b)===group(point))]
      const result:Choice[] = []
      for (const s of sessions) {
        if (!valid) return
        const original = s.id===parent.id
        // The current path may be ahead of the debounced SQLite write.
        const summary = s.id === owner || (original && (s.cursorTs < point.forkTs || s.rewound))
          ? null : stats(await fetchTrades(s.id), point, original)
        result.push({session:s,original,summary})
      }
      if (valid) setChoices(result)
    }
    void load().catch(e=>{if(valid)setError(String(e))})
    return ()=>{valid=false}
  },[point,branches,owner])
  if (error) return <span role="alert">{error}</span>
  if (!choices) return <p role="status">Reading paths…</p>
  return <><div className="overflow-auto"><table aria-label="Paired replay paths">
    <thead><tr><th>Path</th><th>Cursor UTC</th><th>Exits</th><th>Net</th><th>Mean / exit</th><th>Max DD</th><th>Action</th></tr></thead>
    <tbody>{choices.map(({session:s,original,summary:saved})=>{
      const active = owner === s.id
      const cursor = active ? current.cursorTs : s.cursorTs
      const summary = active && current.journal && cursor >= point.forkTs && !(original && s.rewound)
        ? stats(current.journal, point, original) : saved
      return <tr key={s.id} aria-current={active}>
      <td>{original && <strong>Original · </strong>}{replaySessionDisplayName(s)}</td><td>{clock(cursor)}</td>
      {summary ? <><td>{summary.count}</td><td>{signedMoney(summary.net)}</td><td>{summary.mean !== null ? signedMoney(summary.mean) : '—'}</td><td>{signedMoney(0-summary.drawdown)}</td></> : <td colSpan={4}>Prefix changed or rewound</td>}
      <td>{owner===s.id ? 'Current' : <button type="button" className="secondary-button" onClick={()=>open(s,!original)}>Resume</button>}</td>
    </tr>})}</tbody></table></div>
    <p>Closed P&amp;L after the fork, including costs. Drawdown is measured on closed exits, not open equity. Compare at the same cursor. Paths share history and are never independent samples.</p></>
}

export default function BranchDesk() {
  const owner=useReplaySelector(s=>s.sessionId)
  const [branches,setBranches]=useState<Branch[]>()
  const [selection,setSelection]=useState('')
  const [name,setName]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    if (replayEngine.getSnapshot().playing) replayEngine.pause()
    const controller=new AbortController()
    void fetchBranches(controller.signal).then(setBranches,e=>{if(!controller.signal.aborted)setError(String(e))})
    return ()=>controller.abort()
  },[])
  const active=branches?.find(b=>b.id===owner)
  const keys = [...new Map(branches?.map(b=>[group(b),b])).values()]
  const point = keys.find(b=>group(b)===selection) ?? active ?? keys.find(b=>b.parentId===owner) ?? keys[0]
  async function action(run:()=>Promise<void>) {
    if (busy) return
    setBusy(true);setError('')
    try { await run() } catch(e){setError(String(e))} finally{setBusy(false)}
  }
  async function switchPath(target:ReplaySession,branch:boolean) {
    const state=replayEngine.getSnapshot()
    if (replayEngine.getOrderDraft()) throw Error('Confirm or discard the ticket first.')
    if (!state.sessionId && state.replayMode==='active') throw Error('Save or exit the temporary replay before changing paths.')
    if (state.sessionId && !await replayEngine.flushReplayCheckpoint()) throw Error('Cannot save the current path.')
    await replayEngine.resumeSession(target,branch)
    const next=replayEngine.getSnapshot()
    if (next.sessionId!==target.id) throw Error(next.error??'Could not open this path.')
    window.dispatchEvent(new Event('mr:close-tools'))
  }
  async function create() {
    const snapshot=await replayEngine.branchPoint()
    const id=await fork(name.trim(),snapshot)
    const list=await fetchBranches()
    setBranches(list)
    const target=list.find(b=>b.id===id)
    if(!target)throw Error('Branch created but not found. Reopen the list.')
    await switchPath(target,true)
  }
  return <fieldset className="branch-desk" disabled={busy}>
    <h3 className="font-semibold">Try another decision</h3>
    <p>Fork a named replay at the current bar. Positions, orders, drawings and studies carry over. The original stays saved. Locked samples and nested branches cannot be forked.</p>
    {owner && branches && !active && <form onSubmit={e=>{e.preventDefault();void action(create)}}>
      <input required maxLength={64} className="field-input" aria-label="Branch name" placeholder="Branch name" value={name} onChange={e=>setName(e.target.value)}/>
      <button type="submit" className="primary-button" disabled={!name.trim()}>Fork and resume</button>
    </form>}
    {error && <span role="alert" className="text-loss-bright">{error}</span>}
    {!owner && <p>Start or resume a named replay to create a branch.</p>}
    {point && branches && <><label>Fork point <select className="field-input" value={group(point)} onChange={e=>setSelection(e.target.value)}>
      {keys.map(b=><option key={group(b)} value={group(b)}>{b.symbol} · {clock(b.forkTs)} UTC · {b.name}</option>)}
    </select></label>
      <Comparison key={group(point)} point={point} branches={branches} owner={owner} open={(s,b)=>void action(()=>switchPath(s,b))}/></>}
    {branches?.length===0 && <p>No saved paths yet.</p>}
  </fieldset>
}
