import { ChevronLeft, Plus } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { preferenceStorage } from '../../store/preference-sync'
import type { IndicatorColor } from '../../api/types'
import { asHex, asHSV, fromHex, fromHSV, isHex, palette } from './study-palette'
import './study-color-picker.css'

const key = 'market-replay:study-custom-colours'
const clamp = (v: number) => Math.min(1, Math.max(0, v))
interface Props { anchor: HTMLButtonElement; name: string; rgb: IndicatorColor; onChange: (rgb: IndicatorColor) => void; onClose: () => void }

function CustomColour({ name, rgb, onChange, save }: Pick<Props, 'name'|'rgb'|'onChange'> & {save: (hex:string) => void}) {
  const [hsv, setHSV] = useState(() => asHSV(rgb)), [typed, setTyped] = useState(asHex(rgb))
  const change = (next: typeof hsv) => { const colour = fromHSV(next,rgb.a); setHSV(next); setTyped(asHex(colour)); onChange(colour) }
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    change({ ...hsv, s:clamp((e.clientX-box.left)/box.width), v:clamp(1-(e.clientY-box.top)/box.height) })
  }
  return <><div className="hx"><span className="sw" style={{background:asHex(rgb)}} />
    <input aria-label={name+' hex'} spellCheck={false} maxLength={7} value={typed} onChange={e => {
      const val = e.target.value; setTyped(val)
      if(isHex(val)) { const next=fromHex(val,rgb.a); setHSV(asHSV(next)); onChange(next) }
    }} /><button type="button" disabled={!isHex(typed)} aria-label="Add colour" onClick={() => save(typed.toLowerCase())}>Add</button></div>
    <div className="sv" style={{'--h':hsv.h} as CSSProperties} aria-hidden="true" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); pick(e) }} onPointerMove={e => { if(e.currentTarget.hasPointerCapture(e.pointerId)) pick(e) }}>
      <i style={{left:hsv.s*100+'%',top:(1-hsv.v)*100+'%'}} /></div>
    <input className="hue" aria-label={name+' hue'} type="range" min="0" max="359" value={Math.round(hsv.h)} onChange={e => change({...hsv, h:+e.target.value})} />
  </>
}

export function StudyColorPicker({anchor,name,rgb,onClose,onChange}: Props) {
  const root = useRef<HTMLDivElement>(null), doc = anchor.ownerDocument
  const [custom,setCustom] = useState(false), [saved,setSaved] = useState(() => (preferenceStorage.getItem(key) ?? '').split(' ').filter(isHex))
  const [pct,setPct] = useState<string|null>(null), percent = Math.round(rgb.a*100), hex = asHex(rgb)
  useLayoutEffect(() => {
    const box = root.current!, win = doc.defaultView!
    const position = () => {
      const r = anchor.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight
      box.style.left = Math.max(4,Math.min(win.innerWidth-w-4,r.right-w))+'px'
      box.style.top = Math.max(4,Math.min(win.innerHeight-h-4,r.bottom+4+h <= win.innerHeight ? r.bottom+4 : r.top-h-4))+'px'
    }
    const outside = (e: Event) => { const node=e.target as Node; if(!box.contains(node) && !anchor.contains(node)) onClose() }
    position(); win.addEventListener('resize',position); doc.addEventListener('scroll',position,true); doc.addEventListener('pointerdown',outside,true)
    return () => { win.removeEventListener('resize',position); doc.removeEventListener('scroll',position,true); doc.removeEventListener('pointerdown',outside,true) }
  }, [anchor,doc,custom,saved,onClose])
  useLayoutEffect(() => { (custom ? root.current?.querySelector('input') : root.current)?.focus() }, [custom])
  const swatch = (c: string, index: number, row: string[]) => <button type="button" className="s" key={c} aria-label={'Choose '+c} aria-pressed={hex===c} tabIndex={hex===c || row===palette[0] && index===0 ? 0 : -1} style={{background:c}} onClick={() => onChange(fromHex(c,rgb.a))} />
  return createPortal(<div ref={root} tabIndex={-1} role="group" aria-label={name+' colours'} className="study-tvcp" style={{'--c':hex} as CSSProperties}
    onKeyDown={e => { e.stopPropagation(); if(e.key==='Escape') { e.preventDefault(); onClose(); anchor.focus() }
      const buttons = root.current?.querySelectorAll<HTMLButtonElement>('button.s')
      const active = doc.activeElement
      const offsets: Record<string,number> = {ArrowUp:-10,ArrowDown:10,ArrowLeft:-1,ArrowRight:1}
      if(buttons && active?.matches('button.s') && Object.hasOwn(offsets,e.key)) {
        e.preventDefault(); const i=Array.from(buttons).indexOf(active as HTMLButtonElement); buttons[Math.max(0,Math.min(buttons.length-1,i+offsets[e.key]))].focus()
      }
      const first = root.current?.querySelector('button:not([tabindex="-1"]),input'), last = root.current?.querySelector('.pct')
      if(e.key==='Tab' && (!e.shiftKey && active===last || e.shiftKey && (active===root.current || active===first))) { e.preventDefault(); onClose(); anchor.focus() }
    }}>
    {custom ? <><CustomColour name={name} rgb={rgb} onChange={onChange} save={c => {
      const next=[...new Set([...saved,c])]; preferenceStorage.setItem(key,next.join(' ')); setSaved(next); setCustom(false)
    }}/><button type="button" className="back" onClick={() => setCustom(false)}><ChevronLeft size={20} aria-hidden="true" /> Back to the palette</button></> : <>
      {palette.map((row,i) => <Fragment key={row[0]}>{i===2 && <div className="sep" />}<div className="g">{row.map(swatch)}</div></Fragment>)}
      <div className="sep"/><div className="g">{saved.map(swatch)}<button className="add" type="button" title="Add a colour of your own" aria-label="Add a colour of your own" onClick={() => setCustom(true)}><Plus size={20} aria-hidden="true" /></button></div></>}
    <div className="op"><label><span>Opacity</span><input className="opb" type="range" aria-label={name+' opacity'} min="0" max="100" value={percent} onChange={e => {setPct(null); onChange({...rgb,a:+e.target.value/100})}} /></label>
      <input className="pct" aria-label={name+' opacity percent'} value={pct ?? percent+'%'} onFocus={() => setPct(String(percent))} onBlur={() => setPct(null)} onChange={e => {
        setPct(e.target.value); if(/^\d{1,3}%?$/.test(e.target.value) && parseInt(e.target.value)<=100) onChange({...rgb,a:parseInt(e.target.value)/100})
      }} /></div>
  </div>, doc.body)
}
