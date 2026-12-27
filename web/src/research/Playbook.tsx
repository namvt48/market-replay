import { BookOpen, ListChecks, LockKeyhole, Pencil, Plus } from 'lucide-react'
import { navigate } from '../workspace-route'
import { useState, type FormEvent } from 'react'
import { saveRecord, type Catalog, type Playbook } from './records'
import { measure } from './metrics'
import { EvidenceTable, cash } from './ResearchTables'
import type { LabProps } from './workbench'
import './practice.css'

const fields = { hypothesis:'Setup logic', entry:'Entry model', invalidation:'Invalidation', exit:'Exit model', exclusions:'Exclude when', pitfalls:'Common mistakes' } as const
const keys = Object.keys(fields) as (keyof typeof fields)[]

function Editor({ previous, catalog, saved }: {previous?: Playbook; catalog:Catalog; saved:(id:string)=>void}) {
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const eligible=new Map(catalog.sessions.filter(s=>!s.sealed && s.status!=='active').map(s=>[s.id,s.cursorTs]))
  const examples=catalog.plans.filter(p=>p.captured && p.cursorTs<=(eligible.get(p.sessionId)??0))
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const data=new FormData(event.currentTarget)
    const field=(key:string)=>String(data.get(key)??'').trim()
    const rules=field('rules').split(/\r?\n/).map(v=>v.trim()).filter(Boolean)
    if (!rules.length || rules.length>30 || new Set(rules).size!==rules.length){setMessage('Use 1–30 distinct checks.');return}
    const id=crypto.randomUUID()
    setBusy(true)
    try {
      await saveRecord({id,type:'playbook',updatedAt:Date.now(),strategy:field('strategy'),setup:field('setup'),version:field('version'),
        hypothesis:field('hypothesis'),entry:field('entry'),invalidation:field('invalidation'),exit:field('exit'),exclusions:field('exclusions'),
        pitfalls:field('pitfalls'),rules,status:field('status') as Playbook['status'],example:field('example')||undefined})
      saved(id)
    }catch(e){setMessage(String(e));setBusy(false)}
  }
  return <form className="practice-layout" onSubmit={submit}>
    <div className="practice-sheet">
      <div className="lab-grid setup-fields">
        <label>Strategy<input name="strategy" required maxLength={100} defaultValue={previous?.strategy} list="strategies" /></label>
        <datalist id="strategies">{[...new Set(catalog.studies.map(s => s.strategy))].map(v => <option key={v} value={v} />)}</datalist>
        <label>Setup name<input name="setup" required maxLength={100} defaultValue={previous?.setup} /></label>
        <label>Version<input name="version" required maxLength={100} defaultValue={previous ? '' : '1.0'} /></label>
        <label>Research status
          <select name="status">{['Draft', 'Testing', 'Approved', 'Retired'].map(status =>
            <option key={status} value={status}>{status}</option>)}</select>
        </label>
      </div>
      <div className="lab-grid setup-rules">
        {keys.map(k => <label key={k}>{fields[k]}
          <textarea name={k} rows={3} maxLength={4000} required defaultValue={previous?.[k]} />
        </label>)}
      </div>
    </div>
    <aside className="practice-sheet practice-notes">
      <h3><ListChecks size={18} aria-hidden />Entry checklist</h3>
      <label>Mandatory checks · one per line
        <textarea name="rules" rows={6} maxLength={4000} required defaultValue={previous?.rules.join('\n')} />
      </label>
      <label>Reference chart
        <select name="example" defaultValue={previous?.example} disabled={!examples.length}>
          <option value="">{examples.length ? 'None' : 'No eligible charts'}</option>
          {examples.map(p => <option key={p.id} value={p.captured}>{p.symbol} · {p.setup} · {new Date(p.cursorTs*1000).toISOString()}</option>)}
        </select>
      </label>
      <p>Versions are immutable. Select one in Log decision before entry. Review examples and results in Research tools → Playbook performance.</p>
      {message && <p role="alert">{message}</p>}
      <button className="primary-button" disabled={busy}><LockKeyhole size={15} aria-hidden />Lock setup version</button>
    </aside>
  </form>
}

export function Playbooks({ catalog }: { catalog: Catalog }) {
  const [selected, setSelected] = useState(new URLSearchParams(location.search).get('setup') ?? catalog.playbooks.at(-1)?.id)
  const book = catalog.playbooks.find(b => b.id === selected)
  const [editing, setEditing] = useState(!book)
  return <section className="practice-page">
    <div className="lab-row lab-heading">
      <h2><BookOpen size={21} aria-hidden />Setup library</h2>
      {catalog.playbooks.length > 0 && <label className="setup-picker">
        <span className="sr-only">Setup version</span>
        <select value={book?.id ?? ''} onChange={e => { setEditing(false); setSelected(e.target.value) }}>
          <option value="">New setup</option>
          {catalog.playbooks.map(b => <option key={b.id} value={b.id}>{b.strategy} / {b.setup} · {b.version} · {b.status}</option>)}
        </select>
      </label>}
      {book && <>
        <button onClick={() => setEditing(!editing)}>{!editing && <Pencil size={15} aria-hidden />}{editing ? 'Cancel' : 'Revise setup'}</button>
        <button className="primary-button" onClick={() => { setSelected(''); setEditing(true) }}><Plus size={16} aria-hidden />New setup</button>
      </>}
    </div>
    {editing || !book
      ? <Editor key={selected} previous={book} catalog={catalog} saved={id => navigate('/research?playbooks=1&setup=' + id)} />
      : <div className="practice-layout">
        <div className="practice-sheet">
          <h3>{book.strategy} / {book.setup} · {book.version}</h3>
          <div className="lab-grid setup-rules">
            {keys.map(k => <div key={k}><strong>{fields[k]}</strong><p>{book[k]}</p></div>)}
          </div>
        </div>
        <aside className="practice-sheet practice-notes">
          <h3><ListChecks size={18} aria-hidden />Entry checklist</h3>
          <ol>{book.rules.map(rule => <li key={rule}>{rule}</li>)}</ol>
          {book.example && <img alt="Reference setup" src={book.example} />}
        </aside>
      </div>}
  </section>
}

export function Examples({rows,catalog,inspect}:LabProps){
  const groups=catalog.playbooks.map(b=>({b,sample:rows.filter(r=>r.plan?.playbookId===b.id)})).filter(g=>g.sample.length)
  return <><a href="/research?playbooks=1">Manage playbooks</a>{groups.length?<EvidenceTable samples={groups.map(({b,sample})=>[b.strategy+' / '+b.setup+' · '+b.version,measure(sample)])}/>:<p>No linked setups in this cohort. Choose one when logging your next plan.</p>}
    {groups.map(({b,sample})=>{const ranked=sample.slice().sort((a,c)=>c.realizedCents-a.realizedCents)
      return <div className="lab-row" key={b.id}><strong>{b.setup} · {b.version}</strong>{[ranked[0],ranked.at(-1)!].map((r,i)=><button key={i} disabled={!!r.rewoundAt} onClick={()=>inspect(r)}>{i?'Worst':'Best'} net · {cash(r.realizedCents)}</button>)}</div>})}</>
}
