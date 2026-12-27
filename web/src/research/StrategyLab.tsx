import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useAppearance } from '../store/appearance'
import { ResearchHistory } from './ResearchHistory'
import { loadCatalog, saveRecord, phases, type Assignment, type Batch, type Catalog, type Experiment, type Phase } from './records'
import { loadJournalBatches as loadBatches } from './journal-load'
import { screen, type Row, type WindowStats } from './metrics'
import { contextsFor, type MarketContext } from './workbench'
import { useJournalRows, useJournalAnalysis } from './journal-hooks'
import { WorkspaceEmpty } from '../components/ui/WorkspaceEmpty'
import { BookOpen, ChartCandlestick, ChartNoAxesCombined, Download, ListFilter, RefreshCw, Plus, PanelLeftClose, PanelLeftOpen, Search, ListChecks } from 'lucide-react'
import { initialTool, ToolNavigation, Workbench, type Analysis } from './WorkbenchPanel'
import { conditionLabel, filterDescription } from './research-format'
import { NewStudy, RuleSheet } from './StudyRules'
import { Decisions, EvidenceTable, Filters, Journal, Summary, keyOf, type Criteria } from './ResearchTables'
import { patchSession } from '../api/client'
import { useReviewStore } from '../store/review-store'
import { replaySessionDisplayName } from '../sources/source-name'
import './research.css'
import { useUiStore } from '../store/ui-store'

const DataCenter = lazy(()=>import('./DataCenter').then(m=>({default:m.DataCenter})))
const Playbooks = lazy(()=>import('./Playbook').then(m=>({default:m.Playbooks})))
const Challenge = lazy(()=>import('./Challenge').then(m=>({default:m.Challenge})))
const ReviewPanel = lazy(() => import('../components/review/ReviewPanel').then(module => ({ default: module.ReviewPanel })))
// Start the initial catalog alongside preference hydration. The chart workspace
// and its drawing tools are not needed to filter a journal.
function useLabRoute() {
  const [query] = useState(() => new URLSearchParams(location.search))
  return { query, requested: query.get('session'), targetTrade: query.get('trade'), journal: query.has('journal') }
}
const requestCatalog = () => loadCatalog().then(data => ({ data }), (error: unknown) => ({ error }))
let initialCatalog: Promise<{ data: Catalog } | { error: unknown }> | undefined = requestCatalog()
type Refresh = (id: string, phase?: Phase) => void
interface PracticeScope { hideOutcomes: boolean; setHideOutcomes: (hidden: boolean) => void }
interface Scope extends PracticeScope { journalBar: HTMLDivElement | null; tool: Analysis; catalog: Catalog; study?: Experiment; phase: Phase; selected: string; refresh: Refresh }

function inspect(row: Row) {
  if (!row.rewoundAt) useUiStore.getState().openReview({id:row.sessionId,title:row.title,type:row.kind==='eval'?'evaluation':row.kind==='live'?'live':'session'},row.id)
}

function download(payload: unknown): void {
  const link = document.createElement('a')
  link.download = 'market-replay-research.json'
  link.href = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

function Explorer({ journalBar, hideOutcomes, setHideOutcomes, tool, batches, catalog, study, phase, overlap, pins, refresh }: Scope & { batches: Batch[]; pins: Assignment[]; overlap: boolean }): ReactElement {
  const { query, journal, requested, targetTrade } = useLabRoute()
  const [criteria, setCriteria] = useState<Criteria>(() => {
    if (journal && requested === batches[0]?.session.id && query.has('ungraded')) return { grade: 'Ungraded' }
    const day = query.get('day')
    if (journal && requested === batches[0]?.session.id && day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))) return { from: day, through: day }
    return {} as Criteria
  })
  const [panel, setPanel] = useState<'filters' | 'stats' | 'decisions' | null>(null)
  const [prior, setPrior] = useState(false)
  const [saved, setSaved] = useState<Catalog['records']>([])
  const runs = useMemo(() => {
    const stored = catalog.records.filter(r => r.type === 'filter' && r.experimentId === study?.id)
    if (!saved.length) return stored
    const keys = new Set(stored.map(r => r.id))
    return stored.concat(saved.filter(r => !keys.has(r.id)))
  }, [catalog.records, saved, study?.id])
  const docs = useReviewStore(s => s.documents)
  const groups = useReviewStore(s => s.tagGroups)
  const plans = useMemo(() => {
    const cursors = new Map(batches.map(b => [b.session.id, b.session.cursorTs]))
    return catalog.plans.filter(p => p.cursorTs <= (cursors.get(p.sessionId) ?? -1))
  }, [catalog, batches])
  const source = useJournalRows(batches, plans, pins[0]?.phase ?? phase, prior)
  const {rows, symbols} = source
  const tools = tool !== 'Overview'
  const needsContext = !!study?.condition || ['Edge discovery','Confluence','Similar setups','Regime matrix','Market context','Strategy comparison','Edge stability','AI research assistant','Research notebook'].includes(tool)
  const emptyPoints = useMemo(()=>new Map<string,MarketContext>(),[])
  const [market,setMarket] = useState<{source: Row[]; points?: Map<string,MarketContext>; error?: string}>()
  const [retry,setRetry] = useState(0)
  const points = !needsContext ? emptyPoints : market?.source === rows ? market.points : undefined
  useEffect(() => {
    if (!source.ready || (!tools && !study?.condition) || points) return
    const controller = new AbortController()
    void contextsFor(rows,controller.signal).then(value=>{
      if (!controller.signal.aborted) setMarket({source:rows,points:value})
    },err=>{if (!controller.signal.aborted) setMarket({source:rows,error:String(err)})})
    return ()=>controller.abort()
  },[source.ready,tools,rows,points,retry,study])
  const opened = useRef(false)
  useEffect(() => {
    if (hideOutcomes || opened.current || !targetTrade) return
    const trade = rows.find(t => t.id === targetTrade && t.sessionId === requested && !t.rewoundAt)
    if (trade) {
      opened.current = true
      inspect(trade)
    }
  }, [rows, hideOutcomes, requested, targetTrade])
  const filtered = Object.keys(criteria).length > 0
  const {cohort, selected, baseline, result, pending:computing, error:analysisError} =
    useJournalAnalysis(source, criteria, docs, groups, study?.condition, points)
  async function apply(fields: Criteria): Promise<void> {
    if (study && Object.keys(fields).length) {
      const attempt = { type: 'filter' as const, id: crypto.randomUUID(), updatedAt: Date.now(), experimentId: study.id,
        criteria: JSON.stringify({ phase, prior, fields }) }
      await saveRecord(attempt)
      setSaved(previous => [...previous, attempt])
    }
    setCriteria(fields)
  }
  function exportData(): void {
    const reviews = Object.fromEntries(rows.map(keyOf).filter(key => docs[key]).map(key => [key, docs[key]]))
    download({ format: 'market-replay/2', seed: 20250816, unit: 'ticks, USD cents, epoch seconds (live trade times normalized)',
      study, phase: study ? phase : null, pins, contexts: points?.size ? Object.fromEntries(points) : undefined, batches, plans, reviews, groups, runs, criteria, prior, baseline, result,
      matching: selected.map(t => ({ id: t.id, session: t.sessionId, decision: t.plan?.id })) })
  }
  const pending = market?.source === rows && market.error ? <p role="alert">{market.error} <button onClick={()=>{setMarket(undefined);setRetry(r=>r+1)}}>Retry context</button></p> : <p role="status">Reading completed bars…</p>
  if (source.error || analysisError) return <p role="alert">{source.error || analysisError}</p>
  if (!source.ready) return <p role="status">Preparing journal…</p>
  if (study?.condition && !points) return pending
  const samples: [string, WindowStats][] = [[prior ? 'Rewound only' : 'Baseline', baseline]]
  if (filtered) samples.push(['Selection', result])
  const ignored = ['Edge discovery', 'Strategy comparison', 'Opportunity analysis', 'Strategy attribution',
    'Similar setups', 'Screenshot timeline', 'Opportunity census', 'Parameter robustness', 'Portfolio backtest',
    'Edge decay', 'Experiment registry', 'Multiple testing'].includes(tool)
  const rewind = batches.some(b => b.rewound.length) && <button aria-pressed={prior} onClick={() => setPrior(!prior)}>{prior ? 'Show active ledger' : 'Inspect rewound trades'}</button>
  const filters = <Filters symbols={symbols} apply={apply} live={!study} criteria={criteria} />
  return <>
    {!hideOutcomes && journalBar && <>
      {createPortal(<>
        <button type="button" aria-pressed={panel === 'filters'} aria-expanded={panel === 'filters'} aria-controls="journal-filters"
          data-filtered={filtered} onClick={() => setPanel(panel === 'filters' ? null : 'filters')}>
          <ListFilter size={16} aria-hidden />Filters{filtered && <b>{Object.keys(criteria).length}</b>}
        </button>
        <button type="button" aria-pressed={panel === 'stats'} aria-expanded={panel === 'stats'} aria-controls="journal-stats"
          onClick={() => setPanel(panel === 'stats' ? null : 'stats')}>
          <ChartNoAxesCombined size={16} aria-hidden />Statistics
        </button>
        <button type="button" aria-pressed={panel === 'decisions'} aria-expanded={panel === 'decisions'} aria-controls="journal-decisions"
          title="Decisions" aria-label="Decisions" onClick={() => setPanel(panel === 'decisions' ? null : 'decisions')}>
          <ListChecks size={16} aria-hidden />
        </button>
        <button type="button" disabled={computing} title="Export dataset" onClick={exportData}><Download size={16} aria-hidden />Export</button>
        {rewind}
      </>, journalBar)}
      {prior && <p className="lab-flag">Rewound trades only. These exits are not part of the active ledger.</p>}
      <div id="journal-filters" hidden={panel !== 'filters'}>{filters}</div>
      <div id="journal-stats" hidden={panel !== 'stats'}>
        {!computing && <><Summary stats={result} stressed={!!criteria.stress} /><EvidenceTable samples={samples} /></>}
      </div>
      <div id="journal-decisions" hidden={panel !== 'decisions'}><Decisions plans={plans} expanded /></div>
    </>}
    {!hideOutcomes && !journalBar && <>
    <div className="lab-row lab-heading">
      {!journal && <h2>{tool}</h2>}
      <small>{study ? phase : batches[0].session.kind === 'live' ? 'Live account' : batches[0].session.symbol} · {batches.length} {batches.length === 1 ? 'session' : 'sessions'} · {selected.length} / {cohort.length} selected</small>
      <div className="lab-row lab-actions">
        {rewind}
        <button disabled={computing} onClick={exportData}><Download size={16} aria-hidden="true" />Export dataset</button>
      </div>
    </div>
    {study?.condition && <p>Locked filter · {conditionLabel(study.condition)} · {cohort.length} / {rows.length} matches</p>}
    {prior && <p className="lab-flag">Rewound trades only. These exits are not part of the active ledger.</p>}
    {!computing && !tools && <Summary stats={result} stressed={!!criteria.stress} show={journal ? 'primary' : 'all'} />}
    <div className={journal ? 'journal-controls' : 'lab-sample'}>
      {!computing && study && <p className="lab-flag">{screen(study, phase, batches, result, filtered || prior, overlap)}</p>}
      <details className="lab-filters" data-filtered={filtered}>
        <summary>{journal && <ListFilter size={16} aria-hidden />}{journal ? 'Filters' : 'Filters and cost stress'}{study && ' · ' + runs.length + ' recorded searches'}</summary>
        {filters}
        {study && <p>Searches are recorded across this version. Filtered intervals are exploratory, not adjusted for multiple testing.</p>}
      </details>
      {journal && !computing && <>
        <details>
          <summary><ChartNoAxesCombined size={16} aria-hidden />Performance statistics</summary>
          <Summary stats={result} show="secondary" />
          <EvidenceTable samples={samples} />
        </details>
        <Decisions plans={plans} />
      </>}
    </div>
    </>}
    {!hideOutcomes && filtered && <p role="status" className="active-filters">{Object.entries(criteria).map(([key, value]) => filterDescription(key, value)).join(' · ')}
      {ignored ? ' · This tool uses the full source, not the journal filters.' : criteria.stress && ' · Stress adjusts selection statistics, not recorded trades.'}</p>}
    {!hideOutcomes && !journal && study && <ResearchHistory study={study} records={catalog.records} runs={runs} phase={phase} />}
    {computing ? <p role="status">Calculating journal statistics…</p> : tool === 'Overview' ? <>
      {!hideOutcomes && !journal && <>
        <EvidenceTable samples={samples} />
        <Decisions plans={plans} />
      </>}
      <Journal batches={batches} rows={hideOutcomes ? cohort : selected} hideOutcomes={hideOutcomes} onHideOutcomesChange={setHideOutcomes} docs={docs} />
    </> : points ? <section aria-label={tool} className="lab-analysis">
      <Workbench name={tool} onFilterSaved={record => setSaved(previous => [...previous,record])} rows={selected} all={cohort} contexts={points}
        batches={batches} plans={plans} study={study} phase={pins[0]?.phase ?? phase} pins={pins} catalog={catalog} refresh={refresh} inspect={inspect} />
    </section> : pending}
  </>
}

function FinishSample({ sessions, study, refresh }: { sessions: Catalog['sessions']; study: Experiment; refresh: Refresh }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const open = sessions.filter(s => s.status !== 'stopped')
  if (!open.length) return null
  async function finish(id: string): Promise<void> {
    if (!window.confirm('Lock this sample permanently? The journal and execution settings cannot change afterwards.')) return
    setBusy(true)
    try {
      await patchSession(id, { status: 'stopped' })
      refresh(study.id)
    } catch (err) { setBusy(false); setMessage(String(err)) }
  }
  return <section><h2>Finish a sample</h2>
    <p>Close open risk, then Exit session on the chart. Lock each paused sample here before scoring. Locked samples are read-only.</p>
    {open.map(s => <div key={s.id} className="lab-row"><span>{replaySessionDisplayName(s)} · {s.status} · {s.tradeCount ?? 0} closed</span>
      <button disabled={busy || s.status !== 'paused' || !s.tradeCount} onClick={() => void finish(s.id)}>Lock sample</button></div>)}
    {message && <p role="alert">{message}</p>}</section>
}

// Keep the scoring and deep-link review path unmounted until a practice decision is recorded.
function SessionPractice({ batches, pins, catalog, phase, study, refresh }: Scope & { batches: Batch[]; pins: Assignment[] }) {
  const plans = useMemo(() => {
    const cursors = new Map(batches.map(b => [b.session.id, b.session.cursorTs]))
    return catalog.plans.filter(p => p.cursorTs <= (cursors.get(p.sessionId) ?? -1))
  }, [catalog, batches])
  const {rows,error,ready} = useJournalRows(batches, plans, pins[0]?.phase ?? phase, false)
  const contexts = useMemo(() => new Map<string,MarketContext>(), [])
  if (error) return <p role="alert">{error}</p>
  if (!ready) return <p role="status">Preparing practice…</p>
  return <section aria-label="Spaced practice" className="lab-analysis">
    <Workbench name="Spaced practice" rows={rows} all={rows} contexts={contexts} batches={batches} plans={plans}
      study={study} phase={pins[0]?.phase ?? phase} pins={pins} catalog={catalog} refresh={refresh}
      inspect={inspect} />
  </section>
}

function ScopeData(props: Scope): ReactElement {
  const { journal } = useLabRoute()
  const { catalog, phase, study, selected, refresh } = props
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState<Batch[] | null>(null)
  const { sessions, pins, hidden, overlap, missing } = useMemo(() => {
    const links = new Map(catalog.assignments.map(a => [a.sessionId, a]))
    const pins = catalog.assignments.filter(a => study ? a.experimentId === study.id && a.phase === phase : a.sessionId === selected)
    const sessions = catalog.sessions.filter(s => study ? links.get(s.id)?.experimentId === study.id && links.get(s.id)?.phase === phase : s.id === selected)
    const hidden = sessions.some(s => s.sealed) || pins.some(a => a.phase === 'Holdout' && !catalog.records.some(r => r.type === 'reveal' && r.experimentId === a.experimentId))
    const intervals = catalog.sessions.filter(s => study && links.get(s.id)?.experimentId === study.id).sort((a,b) => a.startTs - b.startTs)
    const overlap = intervals.some((s,i) => i > 0 && (Math.floor(intervals[i-1].cursorTs / 86400) >= Math.floor(s.startTs / 86400) ||
      phases.indexOf(links.get(intervals[i-1].id)!.phase) > phases.indexOf(links.get(s.id)!.phase)))
    const missing = study && catalog.assignments.filter(a => a.experimentId === study.id).length !== intervals.length
    return { sessions, pins, hidden, overlap, missing }
  }, [catalog, phase, study, selected])
  useEffect(() => {
    if (!sessions.length || hidden || missing) return
    const controller = new AbortController()
    setError('')
    const pending = loadBatches(sessions, pins, controller.signal)
    void pending.then(b => {
      if (!controller.signal.aborted) {
        setLoaded(b)
      }
    }, err => {
      if (!controller.signal.aborted) setError(String(err))
    })
    return () => controller.abort()
  }, [sessions, pins, hidden, missing])
  async function reveal(): Promise<void> {
    if (!study || !window.confirm('Open final holdout? This is irreversible. Only Forward sessions can be added afterwards.')) return
    try {
      await saveRecord({ type: 'reveal', id: 'reveal-' + study.id, experimentId: study.id, updatedAt: Date.now() })
      refresh(study.id, phase)
    } catch (err) { setError(String(err)) }
  }
  if (missing) return <p role="alert">A pinned session is missing. Restore it from trash to evaluate this version.</p>
  if (error) return <p role="alert">{error}</p>
  if (!sessions.length && !hidden && (props.tool === 'Experiment registry' || props.tool === 'Edge decay' || props.tool === 'Multiple testing')) {
    return <section aria-label={props.tool} className="lab-analysis">
      <Workbench name={props.tool} rows={[]} all={[]} contexts={new Map()} batches={[]} plans={[]}
        study={study} phase={phase} pins={pins} catalog={catalog} refresh={refresh} inspect={inspect} />
    </section>
  }
  if (!sessions.length) return <div className="lab-no-source">
    <h2>{journal ? 'Trade journal' : props.tool}</h2>
    {study || catalog.sessions.length
      ? <p className="lab-empty">{study ? 'No sessions in this phase. Use Rules and enrollment to pin one.' : 'Choose a saved session to inspect its decisions and trades.'}</p>
      : <WorkspaceEmpty icon={journal ? BookOpen : ChartCandlestick} title="No saved sessions yet."
          detail="Save a replay to review your trades and decisions here.">
          <a className="primary-button" href="/?newReplay=1"><Plus size={16} aria-hidden />New replay session</a>
          <a className="secondary-button" href="/">Open the chart</a>
        </WorkspaceEmpty>}
  </div>
  const finish = props.tool !== 'Spaced practice' && study && phase !== 'Discovery' ? <FinishSample sessions={sessions} study={study} refresh={id => refresh(id, phase)} /> : null
  if (hidden) return <>{finish}<section><h2>Holdout sealed</h2><p>Lock all holdout sessions above, then reveal once in Strategy Lab. Only the aggregate report is sealed; manual replay still shows individual fills.</p>
    {study && <button onClick={reveal} disabled={sessions.some(s => s.status !== 'stopped')}>Reveal holdout</button>}</section></>
  if (loaded && props.tool === 'Spaced practice') return <SessionPractice {...props} batches={loaded} pins={pins} />
  return <>{finish}{loaded ? <Explorer {...props} batches={loaded} pins={pins} overlap={overlap} /> : <p role="status">Reading journal and checking source data…</p>}</>
}

interface WorkspaceProps extends PracticeScope { catalog: Catalog; preferred: string; heldPhase: Phase; refresh: Refresh }

function Workspace({ hideOutcomes, setHideOutcomes, catalog, preferred, heldPhase, refresh }: WorkspaceProps): ReactElement {
  const { query, journal, requested } = useLabRoute()
  const compact = useAppearance().interfaceMode === 'minimal'
  const [journalBar, setJournalBar] = useState<HTMLDivElement | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [active, setActive] = useState(journal ? '' : preferred || (requested ? '' : catalog.studies.find(s=>s.id===query.get('study'))?.id ?? catalog.studies.at(-1)?.id ?? ''))
  const [selected, setSelected] = useState(requested ?? catalog.sessions[0]?.id ?? '')
  const [phase, setPhase] = useState<Phase>(preferred ? heldPhase : phases.find(p=>p===query.get('phase')) ?? 'Discovery')
  const [creating, setCreating] = useState<'strategy' | 'version'>()
  const [tool, setTool] = useState<Analysis>(()=>journal ? 'Overview' : initialTool(query.get('tool')))
  const page = useRef<HTMLDivElement>(null)
  const study = catalog.studies.find(s => s.id === active)
  function choose(name: Analysis) {
    setCreating(undefined)
    if (name === 'Spaced practice') useUiStore.getState().closeReview()
    setTool(name)
    page.current?.scrollTo(0, 0)
  }
  function searchTools() {
    setCollapsed(false)
    requestAnimationFrame(() => {
      const search = page.current?.parentElement?.querySelector<HTMLInputElement>('.lab-tool-controls input')
      search?.focus()
      search?.select()
    })
  }
  useEffect(() => {
    if (journal || hideOutcomes) return
    const key = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented ||
        event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]') ||
        document.querySelector('[aria-modal=true],dialog[open]') || window.innerWidth <= 760) return
      event.preventDefault()
      searchTools()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [journal, hideOutcomes])
  return <div data-collapsed={collapsed} className={journal || hideOutcomes ? 'lab-workspace lab-journal' : 'lab-workspace'}>
    {!journal && !hideOutcomes && <ToolNavigation active={tool} choose={choose} />}
    <div ref={page} className="lab-scroll">
      {(!journal || catalog.sessions.length > 0) && <div className="lab-row lab-scope">
        {!journal && !hideOutcomes && <div className="lab-tools-toggle">
          <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}
            title={collapsed ? 'Show research tools' : 'Collapse research tools'}
            aria-label={collapsed ? 'Show research tools' : 'Collapse research tools'}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          {collapsed && <button type="button" aria-label="Search research tools" aria-keyshortcuts="/" title="Search tools · /" onClick={searchTools}><Search size={16} /><kbd>/</kbd></button>}
        </div>}
        {!journal && !hideOutcomes && <div className="lab-row lab-modes" role="group" aria-label="Research views">
          <button aria-pressed={!study && !creating} onClick={() => { setActive(''); choose('Overview') }}>Journal</button>
          <button aria-pressed={!!study && !creating} disabled={!catalog.studies.length} onClick={() => { setActive(active || catalog.studies.at(-1)!.id); choose('Overview') }}>Experiments</button>
        </div>}
        {study ? <>
          <label><span className="sr-only">Strategy version</span><select value={active} onChange={e => { setActive(e.target.value); setCreating(undefined) }}>
            {catalog.studies.map(s => <option value={s.id} key={s.id}>{s.strategy} / {s.version}</option>)}
          </select></label>
          <div className="lab-row lab-phases" role="group" aria-label="Study phase">
            {phases.map(p => <button key={p} aria-pressed={phase === p} onClick={() => { setPhase(p); setCreating(undefined) }}>{p} · {catalog.assignments.filter(a => a.experimentId === active && a.phase === p).length}</button>)}
          </div>
        </> : catalog.sessions.length > 0 && <label className="lab-source">Source<select value={selected} disabled={!catalog.sessions.length} onChange={e => setSelected(e.target.value)}>
          {!catalog.sessions.some(s => s.id === selected) && <option value={selected} disabled>Choose a saved session</option>}
          {catalog.sessions.map(s => <option key={s.id} value={s.id}>{s.kind === 'live' ? 'Live account' : s.kind === 'eval' ? 'Evaluation' : 'Replay'} · {replaySessionDisplayName(s)}{s.kind !== 'live' && ' · ' + s.symbol}{s.sealed ? ' · Sealed' : ''}</option>)}
        </select></label>}
        {journal && compact && <div ref={setJournalBar} className="journal-bar" />}
        {journal && !hideOutcomes && selected && <a className="lab-actions" href={'/research?session=' + encodeURIComponent(selected)}>Open in Strategy Lab</a>}
      </div>}
      <div className="lab-content">
        {!journal && !hideOutcomes && !creating && <nav className="lab-trail" aria-label="Analysis path">
          <span>Strategy Lab</span> / {study ? <><span>{study.strategy} · {study.version}</span> / <span>{phase}</span></> : <span>Journal</span>} / <span aria-current="page">{tool}</span>
        </nav>}
        {creating ? <><button className="lab-cancel" onClick={() => setCreating(undefined)}>Cancel</button>
          <NewStudy key={creating + active} previous={creating === 'version' ? study : undefined} onSaved={refresh} /></> : <>
          {!journal && !hideOutcomes && tool !== 'Spaced practice' && <div className="lab-row lab-management">
            {study && <RuleSheet key={active} catalog={catalog} study={study} onSaved={refresh} />}
            {!study && <small>Explore a saved session or lock rules for an experiment.</small>}
            <div className="lab-row lab-actions">
              {study && <button onClick={() => setCreating('version')}>New version</button>}
              <button className={study ? undefined : 'primary-button'} onClick={() => setCreating('strategy')}><Plus size={16} aria-hidden="true" />New strategy</button>
            </div>
          </div>}
          {tool === 'Data quality & backups' && !hideOutcomes ? <Suspense fallback={<p role="status">Opening data tools…</p>}><DataCenter /></Suspense> :
            <ScopeData journalBar={journalBar} key={[active, phase, selected].join(':')} catalog={catalog} phase={phase} selected={selected} study={study} refresh={refresh} tool={hideOutcomes ? 'Overview' : tool} hideOutcomes={hideOutcomes} setHideOutcomes={setHideOutcomes} />}
        </>}
      </div>
    </div>
  </div>
}

export default function StrategyLab(): ReactElement {
  const { query, journal } = useLabRoute()
  const utility = query.has('playbooks') ? 'Playbooks' : query.has('challenge') ? 'Challenges' : null
  const [hideOutcomes, setHideOutcomes] = useState(query.has('practice'))
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const reviewing = useUiStore(s => s.reviewOpen)
  const [error, setError] = useState('')
  const [preferred, setPreferred] = useState('')
  const [heldPhase, setHeldPhase] = useState<Phase>('Discovery')
  const [generation, setGeneration] = useState(0)
  const [loading, setLoading] = useState(true)
  function reload() {
    setError('')
    setLoading(true)
    setGeneration(g => g + 1)
  }
  function refresh(id: string): void { setPreferred(id); setCatalog(null); reload() }
  useEffect(() => {
    let active = true
    const pending = initialCatalog ?? requestCatalog()
    void pending.then(result => {
      if (!active) return
      initialCatalog = undefined
      setLoading(false)
      if ('error' in result) setError(String(result.error))
      else setCatalog(result.data)
    })
    return () => { active = false }
  }, [generation])
  const title = utility ?? (journal ? 'Journal' : 'Strategy Lab')
  return <main className="lab">
    <header>
      <h1>{journal && !utility && !!catalog?.sessions.length ? 'Trade journal' : title}</h1>
      <div className="lab-row">
        {utility && <a href="/research">Strategy Lab</a>}
        <button disabled={loading} onClick={reload}><RefreshCw size={16} aria-hidden="true" />{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
    </header>
    {error && <p role="alert">{catalog && 'Could not refresh. Showing previous data. '}{error}</p>}
    {catalog ? utility ? <div className="lab-scroll"><div className="lab-content">
      <Suspense fallback={<p role="status">Loading {title}…</p>}>
        {utility === 'Playbooks' ? <Playbooks catalog={catalog} /> : <Challenge catalog={catalog} />}
      </Suspense>
    </div></div> : <Workspace hideOutcomes={hideOutcomes} setHideOutcomes={hidden => { if (hidden) useUiStore.getState().closeReview(); setHideOutcomes(hidden) }} catalog={catalog} preferred={preferred} heldPhase={heldPhase} refresh={(id, p) => { setHeldPhase(p ?? 'Discovery'); refresh(id) }} />
      : !error && <p className="ui-loading" role="status">Loading {title}…</p>}
    {reviewing && !hideOutcomes && <Suspense fallback={<p role="status">Loading review…</p>}><ReviewPanel /></Suspense>}
  </main>
}
