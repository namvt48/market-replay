import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Play, Plus, RefreshCw } from 'lucide-react'
import { replaySessionDisplayName } from '../sources/source-name'
import { loadCatalog, type Catalog } from './records'
import { practiceDue } from './practice-schedule'
import { registryStatus } from './registry-history'
import './research.css'
import './research-home.css'

const DataCenter = lazy(() => import('./DataCenter').then(m => ({ default: m.DataCenter })))
const stamp = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year:'numeric' })
const journal = (id: string) => '/research?journal=1&session=' + encodeURIComponent(id)
const studyLink = (id:string, phase:string) => '/research?' + new URLSearchParams({study:id,phase})

function workspaceData(catalog: Catalog) {
  const sessions = catalog.sessions.filter(s => s.kind === 'replay' && !s.sealed).sort((a,b)=>b.updatedAt-a.updatedAt)
  const current = sessions.find(s => s.status !== 'stopped')
  const activity = catalog.studies.map(s => ({at:s.updatedAt, title:s.strategy+' / '+s.version, kind:'Version locked', href:studyLink(s.id,'Discovery')}))
  const remaining = sessions.map(s=>({s,count:Math.max(0,(s.tradeCount??0)-(s.gradedCount??0))}))
  const pending = remaining.find(r=>r.count>0)
  const pins = new Map(catalog.assignments.map(a=>[a.sessionId,a]))
  const versions = new Map(catalog.studies.map(s=>[s.id,{ study:s, phase:'Discovery', count:0, locked:0, at:s.updatedAt, latest:0 }]))
  for (const s of sessions) {
    const pin = pins.get(s.id)
    const v = pin && versions.get(pin.experimentId)
    if (!v || !pin) continue
    v.count += s.tradeCount??0
    v.locked += Number(s.status==='stopped')
    if (pin.updatedAt>v.latest) {v.latest=pin.updatedAt; v.phase=pin.phase}
    v.at=Math.max(v.at,s.updatedAt*1000,pin.updatedAt)
    activity.push({at:pin.updatedAt,kind:pin.phase,title:replaySessionDisplayName(s),href:studyLink(v.study.id,pin.phase)})
  }
  return {sessions,current, pending, total:remaining.reduce((n,r)=>n+r.count,0),
    versions:[...versions.values()].sort((a,b)=>b.at-a.at), activity:activity.sort((a,b)=>b.at-a.at).slice(0,6),
    validation:sessions.filter(s=>s.studyPhase==='Validation' && s.status!=='stopped')}
}

function QueueItem({href,label,count}:{href:string;label:string;count?:number}) {
  return <a className="home-task" href={href}><span>{label}</span><strong>{count}</strong><ArrowUpRight size={15}/></a>
}

function Dashboard({catalog}:{catalog:Catalog}) {
  const {current,versions,activity,validation,total,pending} = useMemo(()=>workspaceData(catalog),[catalog])
  const due = useMemo(() => practiceDue(catalog), [catalog])
  return <div className="home-grid">
    <section className="home-continue"><h2>Continue backtesting</h2>
      {current ? <><h3>{replaySessionDisplayName(current)}</h3>
      <p>{current.symbol} · {current.tf} · {current.studyPhase ?? 'Replay'} · {current.tradeCount??0} closed trades</p>
      <p>Last saved · {stamp(current.updatedAt*1000)}</p>
      <a href={'/?resume='+encodeURIComponent(current.id)} className="primary-button"><Play size={15}/> Resume session</a></>
      : <><h3>No unfinished replay</h3><p>Start a session or revisit your previous work.</p></>}
      <a href="/?sessions=1">Session manager</a>
    </section>
    <section><h2>Today's queue</h2>
      <QueueItem label="Review ungraded trades" count={total} href={pending ? journal(pending.s.id)+'&ungraded=1' : '/research?journal=1'} />
      <QueueItem label="Practice setup recognition" count={due.error ? undefined : due.count} href={due.sessionId ? '/research?tool=Spaced+practice&session='+encodeURIComponent(due.sessionId) : '/research?challenge=1'} />
      {due.error && <p role="alert">{due.error}</p>}
      <QueueItem label="Complete validation" count={validation.length} href={validation.length ? '/?resume='+encodeURIComponent(validation[0].id) : '/research'} />
      <QueueItem label="Inspect data quality & backups" href="/home?data=1" />
    </section>
    <section><h2>Experiments</h2>
      {!versions.length && <p>No locked versions yet. <a href="/research">Define a strategy</a></p>}
      {versions.map(({study, phase, count, locked})=><div className="home-study" key={study.id}>
        <a href={studyLink(study.id,phase)}><strong>{study.strategy} / {study.version}</strong><br/>{phase} · {count} trades · {locked} completed</a>
        <a href={studyLink(study.id,'Discovery')+'&tool=Experiment+registry'}>Registry</a>
        <a href={studyLink(study.id,'Discovery')+'&tool=Edge+decay'}>{registryStatus(catalog, study.id)}</a>
      </div>)}
    </section>
    <section><h2>Research activity</h2>
      {!activity.length && <p>Version locks and enrollments will appear here.</p>}
      {activity.map((a,i)=><a className="home-event" key={i} href={a.href}><strong>{a.title}</strong><span>{a.kind} · {stamp(a.at)}</span></a>)}
    </section>
  </div>
}

export default function ResearchHome() {
  const [dataPage] = useState(() => new URLSearchParams(location.search).has('data'))
  const [catalog,setCatalog] = useState<Catalog>()
  const [error,setError] = useState('')
  const [generation,reload] = useState(0)
  useEffect(()=>{
    if (dataPage) return
    let valid=true
    void loadCatalog().then(value=>{if(valid)setCatalog(value)},e=>{if(valid)setError(String(e))})
    return ()=>{valid=false}
  },[generation, dataPage])
  return <main className="lab research-home"><div className="lab-scroll"><div className="lab-content">
    <header><h1>{dataPage?'Data quality & backups':'Research home'}</h1>
      {dataPage ? <a href="/home">Research home</a> : <><button className="secondary-button" onClick={()=>{setError('');setCatalog(undefined);reload(n=>n+1)}}><RefreshCw size={15}/> Refresh</button>
      <a className="primary-button" href="/?newReplay=1"><Plus size={16}/> New replay session</a></>}
    </header>
    {dataPage ? <Suspense fallback={<p role="status">Loading data tools…</p>}><DataCenter /></Suspense> :
      error ? <p role="alert">{error}</p> : catalog ? <Dashboard catalog={catalog}/> : <p role="status">Reading research history…</p>}
  </div></div></main>
}
