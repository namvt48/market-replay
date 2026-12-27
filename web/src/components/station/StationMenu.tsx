import { Columns3, ExternalLink, X } from 'lucide-react'
import { fetchIndicators } from '../../api/client'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { replayEngine } from '../../replay/replay-engine'
import { useUiStore } from '../../store/ui-store'
import { isEvalActive } from '../../store/eval-store'
import { station, useStation, viewSchema } from '../../store/workstation'
import { useSealedSessions } from '../sessions/session-library'
import { capture, library, saveLibrary, resolveLayout, shortcuts, type Snapshot } from './layout-library'

function Preferences() {
  const state = useStation()
  return <div className="station-choices">
    {(['dock','sidebar'] as const).map(key=><label key={key}>{key==='dock'?'Trading panel':'Operations panel'}
      <select value={state[key]} onChange={e=>state.update({[key]:e.target.value})}>
        <option value="left">Left</option><option value="right">Right</option><option value="bottom">Bottom</option>
      </select></label>)}
    <label>Replay controller<select value={state.controller} onChange={e=>state.update({controller:e.target.value as typeof state.controller})}>
      <option value="minimal">Minimal</option><option value="standard">Standard</option><option value="advanced">Advanced</option></select></label>
    {(['chartZoom','journalZoom','tableZoom'] as const).map((key,i)=><label key={key}>{['Chart text','Journal text','Table text'][i]}
      <select value={state[key]} onChange={e=>state.update({[key]:Number(e.target.value)})}>{[90,100,110,125].map(scale=><option key={scale} value={scale}>{scale}%</option>)}</select></label>)}
    {(['hideNav','autoHide','floating','clean'] as const).map((key,i)=><label key={key}><input type="checkbox" checked={state[key]}
      onChange={e=>state.update({[key]:e.target.checked})}/>{['Auto-hide navigation','Auto-hide idle panels','Float replay controls','Pure chart'][i]}</label>)}
  </div>
}

function openReport(view:string,report:(msg:string)=>void,scoped=false) {
  const {sessionId, replayMode} = replayEngine.getSnapshot()
  const display=station()
  if (view==='Chart') { window.dispatchEvent(new Event('mr:detach')); return }
  if (useUiStore.getState().blindReplay || (sessionId && useSealedSessions.getState().has(sessionId)) ||
      (replayMode==='active' && (display.privacy!=='full'||display.hideResults||display.hideBalance||display.hideWinRate))) {
    report('Reports are hidden during this practice session.');return
  }
  const id = sessionId ? encodeURIComponent(sessionId) : ''
  const url = view==='Journal' ? '/research?journal=1'+(id?'&session='+id:'') : view==='Research' ? '/research'+(scoped && id?'?session='+id:'')
    : '/analytics'+(id?'?analytics='+id+'&sourceType='+(isEvalActive()?'evaluation':'session'):'')
  const checkpoint = sessionId && !isEvalActive()
  const child=window.open(checkpoint ? 'about:blank' : url,'market-replay-report-'+view,'popup,width=1240,height=840')
  if (!child) { report('Window blocked. Allow pop-ups for this site and retry.');return }
  child.focus()
  if (checkpoint) void replayEngine.flushReplayCheckpoint().then(saved=>{
    if (!saved) report('Checkpoint failed. The other window shows the last saved data.')
    if (!child.closed) child.location.replace(url)
  })
}

function CompanionWindows({report}:{report:(msg:string)=>void}) {
  return <><h3>Companion windows</h3><p>Charts stay linked. Reports read saved data; refresh after a new checkpoint.</p>
    <div className="station-actions">{['Chart','Journal','Analytics','Research'].map(view=><button key={view} type="button" className="secondary-button" onClick={()=>openReport(view,report)}><ExternalLink size={14}/>{view}</button>)}</div></>
}

function Editor({close,apply}:{close:()=>void;apply:(name:string)=>void}) {
  const ref=useRef<HTMLDialogElement>(null)
  const { state }=useChartWorkspace()
  const [message,report]=useState('')
  const [layouts,setLayouts]=useState<Snapshot[]|null>(()=>{try{return library()}catch{return null}})
  const [name,setName]=useState('')
  const [undo,restore]=useState<Snapshot[]|null>(null)
  useEffect(()=>{ const node=ref.current!;node.showModal();return ()=>node.close() },[])
  function persist(next:Snapshot[]) {
    try {saveLibrary(next);restore(layouts);setLayouts(next);setName('');report('Saved on this device.')}
    catch(error) {report(String(error))}
  }
  const reset=()=>{station().update(viewSchema.parse({}));report('Panel settings restored. Saved layouts kept.')}
  return createPortal(<dialog ref={ref} aria-modal="true" aria-label="Workspace layouts" className="station-modal" onCancel={close}>
    <header><h2>Workspace layouts</h2><button type="button" className="tool-button" aria-label="Close workspace layouts" onClick={close}><X size={17}/></button></header>
    <div className="station-body">
      <div className="station-presets">{shortcuts.map((preset,i)=><button type="button" key={preset} onClick={()=>apply(preset)}>{preset}<kbd>Alt {i+1}</kbd></button>)}</div>
      <h3>Panels and scale</h3><Preferences/>
      <button type="button" className="secondary-button" onClick={reset}>Reset panel settings</button>
      <h3>Saved layouts</h3>
      <p>Layout only. No trades, cursor, notes or privacy settings. Drag panel grips to dock. Resize with arrow keys.</p>
      {layouts ? <><form className="station-actions" onSubmit={e=>{e.preventDefault();persist([...layouts,capture(name.trim(),state)])}}>
        <input className="field-input" placeholder="Layout name" aria-label="Layout name" value={name} maxLength={60} onChange={e=>setName(e.target.value)}/>
        <button disabled={!name.trim()} className="primary-button">Save layout</button></form>
        {layouts.map((saved,i)=>{
          const other=layouts.filter(x=>x!==saved)
          return <div key={saved.name} className="station-actions"><button className="saved-layout" onClick={()=>apply(saved.name)}>{saved.name}</button>
            <button onClick={()=>persist(layouts.map(x=>x===saved?capture(saved.name,state):x))}>Update</button>
            <button disabled={!name.trim()} onClick={()=>persist(layouts.map((x,j)=>i===j?{...x,name:name.trim()}:x))}>Rename</button>
            <button onClick={()=>persist([...layouts,{...saved,name:name.trim()||saved.name+' copy'}])}>Duplicate</button>
            <button onClick={()=>{if(window.confirm('Remove this saved layout?'))persist(other)}}>Remove</button></div>
        })}</> : <button onClick={()=>{if(window.confirm('Clear invalid saved layouts?'))persist([])}}>Reset saved layouts</button>}
      <CompanionWindows report={report}/>
      <div role="status">{message} {undo && <button type="button" className="text-active-bright" onClick={()=>{persist(undo);restore(null)}}>Undo</button>}</div>
    </div>
  </dialog>,document.body)
}

async function applyFlow() {
  const studies=await fetchIndicators()
  for(const id of ['TV_CLUSTER','TV_PROFILE','TV_CVD']) {
    const study=studies.find(s=>s.id===id)
    if(!study)throw Error('Missing indicator: '+id)
    replayEngine.addIndicator(study)
  }
}

export function StationMenu() {
  const [open,edit]=useState(false)
  const [notice,notify]=useState('')
  const {state,loadLayout}=useChartWorkspace()
  const display=useStation()
  useEffect(()=>{
    document.documentElement.toggleAttribute('data-hide-navigation',display.hideNav)
    return ()=>document.documentElement.removeAttribute('data-hide-navigation')
  },[display.hideNav])
  function apply(name:string) {
    try {
      const item=resolveLayout(name,state)
      if(replayEngine.hasTradingRisk()) throw Error('Close positions, orders and drafts before switching chart layouts.')
      const snap=replayEngine.getSnapshot()
      if(snap.replayMode==='selecting') throw Error('Finish selecting a replay bar first.')
      if(item.name==='Research') {
        edit(false)
        openReport('Research',notify,true)
        return
      }
      const panes=Object.values(item.charts.panes)
      if (panes.some(p=>p.symbol && !snap.symbols.some(s=>s.symbol===p.symbol))) throw Error('A saved instrument is not available.')
      if (isEvalActive() && panes.some(p=>p.symbol && p.symbol!==snap.symbol?.symbol)) throw Error('Evaluation instrument locked.')
      station().update(item.view)
      loadLayout(item.charts)
      const ui=useUiStore.getState()
      ui.clearMaximizedPane();ui.setSidebarTab(item.tab);ui.setSidebarOpen(item.rail,true)
      window.dispatchEvent(new CustomEvent('mr:dock',{detail:item.ticket}))
      edit(false);notify(item.name)
      if(item.name==='Order Flow') void applyFlow().catch(e=>notify(String(e)))
      if(item.name==='Backtesting')window.dispatchEvent(new Event('mr:decision'))
      if(item.name==='Journaling')window.dispatchEvent(new Event('mr:journal'))
      if(item.name==='Multi-monitor')edit(true)
    } catch(error) {edit(false);notify(String(error))}
  }
  useEffect(()=>{
    const select=(event:Event)=>apply((event as CustomEvent<string>).detail)
    const key=(e:KeyboardEvent)=>{
      if(!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.defaultPrevented||document.querySelector('[aria-modal=true],dialog[open]')||
        (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]')))return
      if(e.code==='KeyJ'){e.preventDefault();edit(true)}
      if(/^Digit[1-8]$/.test(e.code)){e.preventDefault();apply(shortcuts[Number(e.code.slice(-1))-1])}
    }
    window.addEventListener('mr:layout',select);window.addEventListener('keydown',key)
    return ()=>{window.removeEventListener('mr:layout',select);window.removeEventListener('keydown',key)}
  })
  useEffect(()=>{if(notice){const timer=setTimeout(()=>notify(''),4200);return()=>clearTimeout(timer)}},[notice])
  return <><button className="tool-button" type="button" title="Workspace layouts · Alt J" aria-label="Workspace layouts" onClick={()=>edit(true)}><Columns3 size={16}/>Workspace layouts<kbd>Alt J</kbd></button>
    {open&&<Editor close={()=>edit(false)} apply={apply}/>}
    {notice && createPortal(<span className="station-notice" role="status">{notice}</span>, document.body)}</>
}
