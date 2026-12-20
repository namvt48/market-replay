import { useLayoutEffect, type RefObject } from 'react'
import { z } from 'zod'

const rect = z.object({ x:z.number(), y:z.number(), width:z.number().positive(), height:z.number().positive() })

export function useWindowGeometry(ref: RefObject<HTMLElement | null>, id: string) {
  useLayoutEffect(() => {
    const node = ref.current
    const bar = node?.querySelector('header')
    if (!node || !bar || typeof matchMedia !== 'function') return
    const key = 'market-replay:window:' + id.replace(/^session-details-.+$/, 'session')
    const media = matchMedia('(min-width: 640px)')
    let saved: z.infer<typeof rect> | null = null
    let moving: {dx: number; dy: number} | null = null
    let resizing = false
    function reset() {
      saved = null
      node!.classList.remove('mr-placed')
      for (const name of ['width','height','left','top']) node!.style.removeProperty(name)
    }
    function apply() {
      if (!media.matches) { reset(); return }
      if (!saved) return
      const width = Math.min(innerWidth - 16, Math.max(360, saved.width))
      const height = Math.min(innerHeight - 16, Math.max(200, saved.height))
      node!.classList.add('mr-placed')
      node!.style.left = Math.min(innerWidth - width - 8, Math.max(8, saved.x))+'px'
      node!.style.top = Math.min(innerHeight - height - 8, Math.max(8, saved.y))+'px'
      node!.style.setProperty('width',width+'px','important')
      node!.style.setProperty('height',height+'px','important')
    }
    function remember() {
      try { if (saved) localStorage.setItem(key,JSON.stringify(saved)); else localStorage.removeItem(key) }
      catch (e) { console.warn('Window geometry could not be saved', e) }
    }
    function start(e: PointerEvent) {
      if (!media.matches || e.button !== 0 || !(e.target instanceof Element)) return
      const box = node!.getBoundingClientRect()
      if (e.clientX > box.right - 20 && e.clientY > box.bottom - 20) { resizing=true; return }
      if (!bar!.contains(e.target) || e.target.closest('a,button,input,select,[role=button]')) return
      moving = { dx:e.clientX-box.left, dy:e.clientY-box.top }
      bar!.setPointerCapture(e.pointerId)
    }
    function move(e: PointerEvent) {
      if (!moving) return
      const { width,height } = node!.getBoundingClientRect()
      saved = { width,height,x:e.clientX-moving.dx,y:e.clientY-moving.dy }
      apply()
    }
    function finish() {
      if (!moving && !resizing) return
      moving=null; resizing=false
      saved = rect.parse(node!.getBoundingClientRect())
      apply(); remember()
    }
    function center(e: MouseEvent) {
      if ((e.target as Element).closest('button,a,input,select')) return
      reset();remember()
    }
    try { const raw=localStorage.getItem(key); if(raw) saved=rect.parse(JSON.parse(raw)) }
    catch (e) { console.warn('Invalid window geometry',e) }
    node.classList.add('mr-window')
    apply()
    bar.addEventListener('dblclick',center)
    node.addEventListener('pointerdown',start)
    bar.addEventListener('pointermove',move)
    window.addEventListener('pointerup',finish,true)
    window.addEventListener('pointercancel',finish,true)
    window.addEventListener('resize',apply)
    return () => {
      bar.removeEventListener('dblclick',center)
      node.removeEventListener('pointerdown',start)
      bar.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',finish,true)
      window.removeEventListener('pointercancel',finish,true)
      window.removeEventListener('resize',apply)
    }
  },[id,ref])
}
