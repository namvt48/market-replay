import { useLayoutEffect, useRef, useState } from 'react'

// Keep menus inside the chart column, not the window: both the trading rail
// and the controller itself can move while a popup is open.
function place(layer: HTMLElement, panel: HTMLElement, host: HTMLElement) {
  const area = host.getBoundingClientRect()
  const anchor = layer.getBoundingClientRect()
  const gap = 6
  const above = anchor.top - area.top - 2 * gap
  const below = area.bottom - anchor.bottom - 2 * gap
  panel.style.maxWidth = `${Math.max(0, area.width - 2 * gap)}px`
  panel.style.maxHeight = `${Math.max(0, above, below)}px`
  const left = Math.max(area.left + gap, Math.min(area.right - panel.offsetWidth - gap, anchor.right - panel.offsetWidth))
  panel.style.left = `${left - anchor.left}px`
  panel.style.top = `${above >= below ? -panel.offsetHeight - gap : anchor.height + gap}px`
}

export function useReplayPopup() {
  const [open, setOpen] = useState(false)
  const layer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    const root = layer.current
    const menu = panel.current
    const stage = root?.closest('.replay-stage')
    const host = stage?.parentElement
    if (!open || !root || !menu || !host || !stage) return
    const doc = root.ownerDocument
    const align = () => place(root, menu, host)
    const outside = (event: Event) => { if (!event.composedPath().includes(root)) setOpen(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    align()
    const first = menu.querySelector<HTMLElement>('[aria-selected=true], [aria-pressed=true]')
      ?? menu.querySelector<HTMLElement>('button:not(:disabled)')
    first?.focus({ preventScroll: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align)
    observer?.observe(host)
    observer?.observe(stage)
    observer?.observe(menu)
    doc.addEventListener('focusin', outside, true)
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('keydown', escape, true)
    return () => {
      observer?.disconnect()
      doc.removeEventListener('focusin', outside, true)
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('keydown', escape, true)
    }
  }, [open])
  return { layer, panel, trigger, open, close, toggle: () => setOpen(value => !value) }
}
