import { GripVertical } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type PointerEvent } from 'react'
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
  const prop = panel==='dock' ? bottom?'height':'width' : bottom?'sideHeight':'sideWidth'
  const [min,max] = ({width:[350,500],height:[160,580],sideWidth:[300,540],sideHeight:[180,540]})[prop]
  const clamp = (n:number)=>Math.max(min,Math.min(max,Math.round(n)))
  const rail = useRef<HTMLDivElement>(null)
  const separator = useRef<HTMLDivElement>(null)
  const initial = useRef<{ axis: number; size: number } | null>(null)
  const autoHeight = prop === 'height' && state.height === null
  useEffect(() => {
    const node = rail.current
    if (!node || !autoHeight || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      separator.current?.setAttribute('aria-valuenow', String(Math.max(min, node.offsetHeight)))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [autoHeight, min])
  const axis = (e:PointerEvent)=>bottom?e.clientY:e.clientX
  const size = () => bottom ? rail.current!.offsetHeight : rail.current!.offsetWidth
  const delta = (event: PointerEvent) => {
    const start = initial.current!
    return clamp(start.size + (axis(event) - start.axis) * (edge === 'left' ? 1 : -1))
  }
  const css = '--'+prop
  function endResize() {
    initial.current = null
    rail.current?.style.removeProperty(css)
  }
  return <div ref={rail} className={'rail rail-'+panel} data-edge={edge}>
    <button className="rail-grip" draggable type="button" aria-label={panel === 'dock' ? 'Move Trading panel' : 'Move Operations panel'} title="Drag to dock · Click to cycle"
      onDragStart={e=>{e.dataTransfer.setData('text/plain',panel); e.dataTransfer.effectAllowed='move'; drag(panel)}}
      onDragEnd={()=>drag(null)} onClick={()=>state.update({[panel]:edges[(edges.indexOf(edge)+1)%edges.length]})}><GripVertical size={14}/></button>
    <div ref={separator} role="separator" tabIndex={0}
      aria-label={panel === 'dock' ? 'Resize Trading panel' : 'Resize Operations panel'}
      aria-orientation={bottom ? 'horizontal' : 'vertical'}
      aria-keyshortcuts={prop === 'height' ? 'Home' : undefined}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={state[prop] ?? undefined} className="rail-size"
      title={prop === 'height' ? 'Drag to resize · Double-click to fit content' : 'Drag to resize'}
      onDoubleClick={() => { if (prop === 'height') state.update({ height: null }) }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        initial.current = { axis: axis(event), size: size() }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        if (initial.current) rail.current?.style.setProperty(css, delta(event)+'px')
      }}
      onPointerCancel={endResize}
      onLostPointerCapture={endResize}
      onPointerUp={event => {
        if (initial.current && axis(event) !== initial.current.axis) state.update({ [prop]: delta(event) })
        endResize()
      }}
      onKeyDown={event => {
        if (prop === 'height' && event.key === 'Home') {
          event.preventDefault()
          state.update({ height: null })
          return
        }
        const keys = bottom ? ['ArrowDown','ArrowUp'] : edge === 'right' ? ['ArrowRight','ArrowLeft'] : ['ArrowLeft','ArrowRight']
        if (!keys.includes(event.key)) return
        event.preventDefault()
        const direction = event.key === keys[1] ? 1 : -1
        state.update({ [prop]: clamp(size() + direction * (event.shiftKey ? 40 : 10)) })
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
  const style={gridTemplateAreas:areas(s.dock,s.sidebar),'--width':s.width+'px','--height':s.height === null ? undefined : s.height+'px',
    '--sideWidth':s.sideWidth+'px','--sideHeight':s.sideHeight+'px'} as CSSProperties
  return <main className="station" data-risk={risk} data-open={open} data-auto={s.autoHide&&!risk} data-clean={s.clean&&!risk} style={style}>
    {children}
    <Rail panel="dock" drag={drag}>{trading}</Rail>
    <Rail panel="sidebar" drag={drag}>{operations}</Rail>
    {moving && edges.map(edge=><div key={edge} className={'dock-zone zone-'+edge}
      onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='move'}} onDrop={e=>{e.preventDefault();s.update({[moving]:edge});drag(null)}}>Dock {edge}</div>)}
  </main>
}
