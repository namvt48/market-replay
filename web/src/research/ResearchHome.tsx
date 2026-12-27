import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpenCheck, BookOpenText, ChartCandlestick, ChevronRight, Clock3, Database,
  FlaskConical, FolderClock, History, ListChecks, ListTodo, Play, Plus, RefreshCw, Target, type LucideIcon,
} from 'lucide-react'
import { useAppearance } from '../store/appearance'
import { intervalLabel } from '../replay/timeframe-preferences'
import { replaySessionDisplayName } from '../sources/source-name'
import { loadCatalog, type Catalog } from './records'
import { practiceDue } from './practice-schedule'
import { registryStatus } from './registry-history'
import './research.css'
import './research-home.css'

const DataCenter = lazy(() => import('./DataCenter').then(m => ({ default: m.DataCenter })))
const stamp = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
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
  const recent = sessions.filter(s => (s.tradeCount ?? 0) > 0).slice(0, 4)
  return {sessions, recent, current, pending, total:remaining.reduce((n,r)=>n+r.count,0),
    versions:[...versions.values()].sort((a,b)=>b.at-a.at), activity:activity.sort((a,b)=>b.at-a.at).slice(0,6),
    validation:sessions.filter(s=>s.studyPhase==='Validation' && s.status!=='stopped')}
}

interface QueueItemProps {
  icon: LucideIcon
  href: string
  label: string
  count?: number
}

function QueueItem({ icon: Icon, href, label, count }: QueueItemProps) {
  return <a className="home-task" href={href}>
    <Icon size={17} aria-hidden />
    <span>{label}</span>
    {count !== undefined && <strong data-pending={count > 0}>{count}</strong>}
    <ChevronRight size={16} aria-hidden />
  </a>
}

function Dashboard({ catalog, data }: { catalog: Catalog; data: ReturnType<typeof workspaceData> }) {
  const minimal = useAppearance().interfaceMode === 'minimal'
  const { current, versions, activity, validation, total, pending } = data
  const recent = minimal ? data.sessions.slice(0, 8) : data.recent
  const due = useMemo(() => practiceDue(catalog), [catalog])
  return <div className="home-grid">
    <section className="home-continue">
      <h2><ChartCandlestick size={18} aria-hidden />Continue backtesting</h2>
      <div className="home-session">
        {current ? <>
          <h3>{replaySessionDisplayName(current)}</h3>
          <div className="home-session-info">
            <strong>{current.symbol} · {intervalLabel(current.tf)}</strong>
            <span>{current.studyPhase ?? 'Replay'}</span>
            <span>{current.tradeCount ?? 0} {current.tradeCount === 1 ? 'closed trade' : 'closed trades'}</span>
          </div>
          <p className="home-saved"><Clock3 size={14} aria-hidden />Last saved · {stamp(current.updatedAt * 1000)}</p>
        </> : <>
          <h3>No unfinished replay</h3>
          <p>Start a session or revisit your previous work.</p>
        </>}
      </div>
      <div className="home-actions">
        {current
          ? <a className="primary-button" href={'/?resume=' + encodeURIComponent(current.id)}><Play size={15} aria-hidden />Resume session</a>
          : <a className="primary-button" href="/?newReplay=1"><Plus size={16} aria-hidden />New replay session</a>}
        <a className="secondary-button" href="/?sessions=1"><FolderClock size={16} aria-hidden />Session manager</a>
      </div>
    </section>
    <section>
      <h2><ListTodo size={18} aria-hidden />Today's queue</h2>
      <QueueItem icon={BookOpenCheck} label="Review ungraded trades" count={total}
        href={pending ? journal(pending.s.id) + '&ungraded=1' : '/research?journal=1'} />
      <QueueItem icon={Target} label="Practice setup recognition" count={due.error ? undefined : due.count}
        href={due.sessionId ? '/research?tool=Spaced+practice&session=' + encodeURIComponent(due.sessionId) : '/research?challenge=1'} />
      {due.error && <p role="alert">{due.error}</p>}
      <QueueItem icon={ListChecks} label="Complete validation" count={validation.length}
        href={validation.length ? '/?resume=' + encodeURIComponent(validation[0].id) : '/research'} />
      <QueueItem icon={Database} label="Inspect data quality & backups" href="/home?data=1" />
    </section>
    {recent.length > 0 && <section className="home-journals">
      <h2><BookOpenText size={18} aria-hidden />{minimal ? 'Recent sessions' : 'Recent journals'}</h2>
      {recent.map(session => <a className="home-journal" key={session.id} href={minimal && session.status !== 'stopped' ? '/?resume=' + encodeURIComponent(session.id) : journal(session.id)}>
        <strong>{replaySessionDisplayName(session)}</strong>
        <span className="home-instrument">{session.symbol} · {intervalLabel(session.tf)}</span>
        <span>{session.tradeCount ?? 0} {session.tradeCount === 1 ? 'closed trade' : 'closed trades'}</span>
        <time dateTime={new Date(session.updatedAt * 1000).toISOString()}>{stamp(session.updatedAt * 1000)}</time>
        <span className="home-open">{minimal && session.status !== 'stopped' ? 'Resume session' : 'Open journal'}<ChevronRight size={15} aria-hidden /></span>
      </a>)}
    </section>}
    {!minimal && <>
    <section>
      <h2><FlaskConical size={18} aria-hidden />Experiments</h2>
      {!versions.length && <div className="home-empty">
        <p>No locked versions yet.</p>
        <a href="/research">Define a strategy<ArrowRight size={15} aria-hidden /></a>
      </div>}
      {versions.map(({ study, phase, count, locked }) => <div className="home-study" key={study.id}>
        <a href={studyLink(study.id, phase)}>
          <strong>{study.strategy} / {study.version}</strong>
          <span>{phase} · {count} {count === 1 ? 'trade' : 'trades'} · {locked} completed</span>
        </a>
        <a href={studyLink(study.id, 'Discovery') + '&tool=Experiment+registry'}>Registry</a>
        <a href={studyLink(study.id, 'Discovery') + '&tool=Edge+decay'}>{registryStatus(catalog, study.id)}</a>
      </div>)}
    </section>
    <section>
      <h2><History size={18} aria-hidden />Research activity</h2>
      {!activity.length && <p>Version locks and enrollments will appear here.</p>}
      {activity.map((event, index) => <a className="home-event" key={index} href={event.href}>
        <strong>{event.title}</strong>
        <span>{event.kind} · {stamp(event.at)}</span>
      </a>)}
    </section>
    </>}
  </div>
}

export default function ResearchHome() {
  const [dataPage] = useState(() => new URLSearchParams(location.search).has('data'))
  const [catalog,setCatalog] = useState<Catalog>()
  const [error,setError] = useState('')
  const [generation,reload] = useState(0)
  const data = useMemo(() => catalog && workspaceData(catalog), [catalog])
  useEffect(()=>{
    if (dataPage) return
    let valid=true
    void loadCatalog().then(value=>{if(valid)setCatalog(value)},e=>{if(valid)setError(String(e))})
    return ()=>{valid=false}
  },[generation, dataPage])
  return <main className="lab research-home"><div className="lab-scroll"><div className={dataPage ? "lab-content home-data" : "lab-content"}>
    <header>
      {dataPage && <a href="/home" aria-label="Research home" title="Research home"><ArrowLeft size={18} aria-hidden /></a>}
      <h1>{dataPage ? 'Data quality & backups' : 'Research home'}</h1>
      {!dataPage && <>
        <button className="secondary-button home-refresh" aria-label="Refresh" title="Refresh"
          onClick={() => { setError(''); setCatalog(undefined); reload(n => n + 1) }}>
          <RefreshCw size={15} aria-hidden /><span>Refresh</span>
        </button>
        {data?.current &&
          <a className="secondary-button" href="/?newReplay=1"><Plus size={16} aria-hidden />New replay session</a>}
      </>}
    </header>
    {dataPage ? <Suspense fallback={<p role="status">Loading data tools…</p>}><DataCenter /></Suspense> :
      error ? <p role="alert">{error}</p> : catalog && data ? <Dashboard catalog={catalog} data={data} /> : <p role="status">Reading research history…</p>}
  </div></div></main>
}
