import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { GripVertical, X } from 'lucide-react'

export function useCompactView(width: number): boolean {
  const [query] = useState(() => window.matchMedia?.('(max-width: ' + width + 'px)'))
  const [matches, setMatches] = useState(query?.matches ?? false)
  useEffect(() => {
    if (!query) return
    const sync = (): void => setMatches(query.matches)
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [query])
  return matches
}

interface DialogProps {
  label: string
  children: ReactNode
  onClose: () => void
  layer?: 'workspace' | 'left' | 'right' | 'image'
}

function dialogKeys(event: KeyboardEvent<HTMLDivElement>, onClose: () => void): void {
  if (event.key === 'Escape' || event.key === 'Tab') event.stopPropagation()
  if (event.defaultPrevented || event.nativeEvent.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    onClose()
    return
  }
  if (event.key !== 'Tab') return
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, a[href], [contenteditable="true"], [tabindex="0"], summary',
  )].filter(item => !item.matches(':disabled, [tabindex="-1"]') && !item.closest('[hidden]'))
  const first = items[0]
  const last = items.at(-1)
  if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

export function ReviewDialog({ label, children, onClose, layer = 'workspace' }: DialogProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const drawer = layer === 'left' || layer === 'right'
  useEffect(() => {
    const previous = document.activeElement
    ref.current?.focus({ preventScroll: true })
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }) }
  }, [])
  const placement = drawer ? (layer === 'left' ? 'justify-start' : 'justify-end') : 'justify-center p-4 max-sm:p-0'
  const surface = drawer ? 'h-full w-[min(24rem,96vw)]' : layer === 'image' ? 'max-h-full max-w-full'
    : 'h-full max-h-[100rem] w-full max-w-[136rem] sm:rounded-panel'
  return (
    <div className={'fixed inset-0 flex items-center bg-desk/85 ' + placement + (layer === 'workspace' ? ' z-[150]' : ' z-[170]')}
      onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        onKeyDown={event => dialogKeys(event, onClose)}
        className={'relative flex min-h-0 min-w-0 flex-col overflow-hidden border border-line-strong bg-surface-0 text-ink shadow-overlay outline-none ' + surface}>
        {drawer && <div className="flex min-h-(--ui-panel) shrink-0 items-center justify-between gap-2 border-b border-line bg-surface-1 px-3">
          <h2 className="text-ui-title font-semibold">{label}</h2>
          <button type="button" className="tool-button" aria-label={'Close ' + label.toLowerCase()} onClick={onClose}><X size={17} /></button>
        </div>}
        {children}
      </div>
    </div>
  )
}

interface RailProps {
  side: 'left' | 'right'
  label: string
  hidden: boolean
  children: ReactNode
}

export function ReviewRail({ side, label, hidden, children }: RailProps): ReactElement {
  const left = side === 'left'
  const min = left ? 268 : 300
  const max = left ? 400 : 452
  const initial = left ? 312 : 348
  const [width, setWidth] = useState(initial)
  const drag = useRef<{ origin: number; width: number; pointer: number } | null>(null)
  const resize = (next: number): void => setWidth(Math.round(Math.max(min, Math.min(max, next))))
  const direction = left ? 1 : -1
  return (
    <aside aria-label={label} hidden={hidden} style={{ width }}
      className={'relative min-h-0 shrink-0 bg-surface-1 ' + (left ? 'border-r border-line' : 'border-l border-line')}>
      <div className="flex h-full min-h-0 flex-col">{children}</div>
      <button type="button" role="separator" aria-label={'Resize ' + label.toLowerCase()} aria-orientation="vertical"
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={width + ' pixels'}
        title="Drag or use arrow keys to resize. Double-click to reset."
        onDoubleClick={() => resize(initial)}
        onKeyDown={event => {
          const step = (event.shiftKey ? 32 : 8) * direction
          if (event.key === 'ArrowRight') resize(width + step)
          else if (event.key === 'ArrowLeft') resize(width - step)
          else if (event.key === 'Home') resize(min)
          else if (event.key === 'End') resize(max)
          else return
          event.preventDefault()
        }}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { origin: event.clientX, width, pointer: event.pointerId }
          event.preventDefault()
        }}
        onPointerMove={event => {
          const start = drag.current
          if (start && start.pointer === event.pointerId) resize(start.width + direction * (event.clientX - start.origin))
        }}
        onLostPointerCapture={() => { drag.current = null }}
        className={'absolute inset-y-0 z-10 grid w-2 select-none cursor-col-resize touch-none place-items-center text-muted hover:bg-active/25 hover:text-active-bright focus-visible:bg-active/25 ' + (left ? '-right-1' : '-left-1')}>
        <GripVertical className="-mx-1 bg-surface-1" size={16} aria-hidden="true" />
      </button>
    </aside>
  )
}
