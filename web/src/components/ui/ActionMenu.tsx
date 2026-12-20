import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { navigateMenu, type MenuAnchor } from './menu-navigation'

interface ActionMenuProps {
  label: string
  anchor: MenuAnchor
  close: () => void
  children: ReactNode
}

export function ActionMenu({ label, anchor, close, children }: ActionMenuProps) {
  const menu = useRef<HTMLDivElement>(null)
  const dismiss = useRef(close)
  const doc = anchor.trigger.ownerDocument
  useLayoutEffect(() => { dismiss.current = close }, [close])
  useLayoutEffect(() => {
    const el = menu.current!
    const bounds = doc.documentElement
    const position = () => {
      el.style.left = Math.max(8, Math.min(anchor.x, bounds.clientWidth - el.offsetWidth - 8)) + 'px'
      el.style.top = Math.max(8, Math.min(anchor.y, bounds.clientHeight - el.offsetHeight - 8)) + 'px'
    }
    position()
    el.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true })
    function outside(event: Event) {
      if (!event.composedPath().includes(el)) dismiss.current()
    }
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('focusin', outside, true)
    doc.defaultView?.addEventListener('resize', position)
    return () => {
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('focusin', outside, true)
      doc.defaultView?.removeEventListener('resize', position)
    }
  }, [anchor, doc])
  const restore = () => { close(); anchor.trigger.focus({ preventScroll: true }) }
  return createPortal(<div ref={menu} role="menu" aria-label={label}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
    onKeyDown={event => {
      navigateMenu(event)
      if (event.key === 'Tab' || event.key === 'Escape') { event.preventDefault(); restore() }
    }}
    onClick={event => {
      event.stopPropagation()
      if ((event.target as Element).closest('[role="menuitem"]')) restore()
    }}
    className="fixed z-[170] max-h-[calc(100dvh-1rem)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-control border border-line-strong bg-surface-2 p-1 text-ui-control text-ink shadow-overlay [&>button]:flex [&>button]:min-h-(--ui-row) [&>button]:w-full [&>button]:items-center [&>button]:gap-2 [&>button]:rounded-control [&>button]:px-3 [&>button]:text-left [&>button:disabled]:opacity-40 [&>button:enabled:hover]:bg-surface-3 [&>button:focus-visible]:bg-active/15">
    {children}
  </div>, doc.body)
}
