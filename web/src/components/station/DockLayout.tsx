import { GripVertical } from 'lucide-react'
import { useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type PointerEvent } from 'react'
import { useStation, type View } from '../../store/workstation'
import { useUiStore } from '../../store/ui-store'
import { replayEngine } from '../../replay/replay-engine'

import './station.css'

function readRisk() { return replayEngine.hasTradingRisk() || !!replayEngine.getSnapshot().error }

type Panel = 'dock'|'sidebar'
const edges = ['left','right','bottom'] as const
function Rail({panel, children, drag}: {panel:Panel; children:ReactNode; drag:(p:Panel|null)=>void}) {
  const state = useStation()
  const edge = state[panel]
  const bottom = edge==='bottom'
  const name = panel==='dock'?'Trading':'Operations'
  const prop = panel==='dock' ? bottom?'height':'width' : bottom?'sideHeight':'sideWidth'
  const [min,max] = ({width:[350,500],height:[160,580],sideWidth:[300,540],sideHeight:[180,540]})[prop]
  const clamp = (n:number)=>Math.max(min,Math.min(max,Math.round(n)))
  const initial = useRef<number|null>(null)
  const axis = (e:PointerEvent)=>bottom?e.clientY:e.clientX
  const delta = (e:PointerEvent)=>clamp(state[prop]+(axis(e)-(initial.current??axis(e)))*(edge==='left'?1:-1))
  const css = '--'+prop
  return <div className={'rail rail-'+panel} data-edge={edge}>
    <button className="rail-grip" draggable type="button" aria-label={'Move '+name+' panel'} title="Drag to dock · Click to cycle"
      onDragStart={e=>{e.dataTransfer.setData('text/plain',panel); e.dataTransfer.effectAllowed='move'; drag(panel)}}
      onDragEnd={()=>drag(null)} onClick={()=>state.update({[panel]:edges[(edges.indexOf(edge)+1)%edges.length]})}><GripVertical size={14}/></button>
    <div role="separator" tabIndex={0} aria-label={'Resize '+name+' panel'} aria-orientation={bottom?'horizontal':'vertical'}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={state[prop]} className="rail-size"
      onPointerDown={e=>{initial.current=axis(e);e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e=>{if(initial.current!==null)e.currentTarget.parentElement!.style.setProperty(css,delta(e)+'px')}}
      onPointerCancel={e=>{initial.current=null;e.currentTarget.parentElement!.style.removeProperty(css)}}
      onPointerUp={e=>{if(initial.current!==null){state.update({[prop]:delta(e)});initial.current=null;e.currentTarget.parentElement!.style.removeProperty(css)}}}
      onKeyDown={e=>{
        const dir=bottom?['ArrowDown','ArrowUp']:edge==='right'?['ArrowRight','ArrowLeft']:['ArrowLeft','ArrowRight']
        if(!dir.includes(e.key))return
        e.preventDefault();state.update({[prop]:clamp(state[prop]+(dir.indexOf(e.key)?1:-1)*(e.shiftKey?40:10))})
      }}/>
    {children}
  </div>
}
function areas(dock:View['dock'], side:View['sidebar']) {
  const cols = [dock==='left'?'ticket':'.',side==='left'?'ops':'.','chart',side==='right'?'ops':'.',dock==='right'?'ticket':'.']
  const rows = ['"'+cols.join(' ')+'"']
  if(side==='bottom') rows.push('"ops ops ops ops ops"')
  if(dock==='bottom') rows.push('"ticket ticket ticket ticket ticket"')
  return rows.join(' ')
}
export function DockLayout({children,trading,operations}:{children:ReactNode;trading:ReactNode;operations:ReactNode}) {
  const s=useStation()
  const open=useUiStore(ui=>ui.sidebarOpen)
  const [moving,drag]=useState<Panel|null>(null)
  const risk=useSyncExternalStore(replayEngine.subscribe, readRisk, readRisk)
  const style={gridTemplateAreas:areas(s.dock,s.sidebar),'--width':s.width+'px','--height':s.height+'px',
    '--sideWidth':s.sideWidth+'px','--sideHeight':s.sideHeight+'px'} as CSSProperties
  return <main className="station" data-risk={risk} data-open={open} data-auto={s.autoHide&&!risk} data-clean={s.clean&&!risk} style={style}>
    {children}
    <Rail panel="dock" drag={drag}>{trading}</Rail>
    <Rail panel="sidebar" drag={drag}>{operations}</Rail>
    {moving && edges.map(edge=><div key={edge} className={'dock-zone zone-'+edge}
      onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='move'}} onDrop={e=>{e.preventDefault();s.update({[moving]:edge});drag(null)}}>Dock {edge}</div>)}
  </main>
}
