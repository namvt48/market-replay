import { useEffect } from 'react'
import { station, subscribeStation } from '../../store/workstation'
import './feedback.css'

function scaleText() {
  const {chartZoom, journalZoom, tableZoom} = station()
  const style = document.documentElement.style
  style.setProperty('--text-ui-journal', .9375 * journalZoom/100 + 'rem')
  style.setProperty('--text-ui-journal--line-height', 1.5625 * journalZoom/100 + 'rem')
  style.setProperty('--text-ui-table', .8125 * tableZoom/100 + 'rem')
  style.setProperty('--text-ui-table--line-height', 1.25 * tableZoom/100 + 'rem')
  return chartZoom
}

function hints() {
  const hint = document.createElement('div')
  hint.className = 'mr-hint'
  hint.setAttribute('role','tooltip')
  let timer: number | undefined
  let active: HTMLElement | null = null
  function hide() {
    clearTimeout(timer)
    hint.remove()
    active=null
  }
  function show(e: Event) {
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('button[title],a[title],button[aria-keyshortcuts],.mr-window>header') : null
    if (target===active) return
    hide()
    if (!target || target.matches(':disabled') || target.closest('[data-chart-host]')) return
    if (e.type === 'focusin' && !target.matches(':focus-visible')) return
    active=target
    timer=window.setTimeout(()=>{
      if (!target.isConnected) return
      const box=target.getBoundingClientRect()
      const title=target.title || (target.tagName==='HEADER' ? 'Drag to move · Double-click to reset' : target.ariaLabel)
      if (!title) return
      const keys=target.getAttribute('aria-keyshortcuts')
      hint.textContent=title + (keys && !title.includes('·') ? ' · '+keys : '')
      ;(target.closest('dialog[open]') ?? document.body).appendChild(hint)
      const left=box.left+(box.width-hint.offsetWidth)/2
      const above=box.top-hint.offsetHeight-7
      hint.style.top=(above>4?above:Math.min(box.bottom+7,innerHeight-hint.offsetHeight-4))+'px'
      hint.style.left=Math.max(4,Math.min(left,innerWidth-hint.offsetWidth-4))+'px'
    },400)
  }
  const close=['pointerdown','keydown','scroll','focusout','pointerleave','resize']
  for(const event of close) window.addEventListener(event,hide,true)
  document.addEventListener('pointerover', show)
  document.addEventListener('focusin',show)
  return ()=>{
    hide()
    for(const event of close) window.removeEventListener(event,hide,true)
    document.removeEventListener('pointerover',show)
    document.removeEventListener('focusin',show)
  }
}
export function Feedback() {
  useEffect(()=>{
    let zoom = scaleText()
    const unsubscribe=subscribeStation(()=>{
      const next=scaleText()
      if (zoom !== next) window.dispatchEvent(new Event('mr:appearance'))
      zoom=next
    })
    const dismiss=hints()
    return ()=>{unsubscribe();dismiss()}
  },[])
  return null
}
