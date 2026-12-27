import { X } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './sessions.css'

interface SessionModalProps {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  onClose: () => void
  busy?: boolean
  manager?: boolean
  suspended?: boolean
}

function trapFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'Tab') return
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, a[href], input:enabled, select:enabled, [tabindex="0"]')]
    .filter(control => control.getClientRects().length && control.tabIndex >= 0)
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || !last) { event.preventDefault(); return }
  if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
    event.preventDefault()
    const target = event.shiftKey ? last : first
    target.focus()
  }
}

export function SessionModal({ title, subtitle, actions, children, onClose, busy, manager, suspended }: SessionModalProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = manager ? 'session-manager-title' : 'replay-session-dialog-title'
  useEffect(() => {
    if (suspended) return
    const previous = document.activeElement
    const dialog = ref.current
    const target = dialog?.querySelector('input') ?? dialog?.querySelector('button:enabled')
    if (target instanceof HTMLElement) target.focus()
    return () => {
      if (previous instanceof HTMLElement) queueMicrotask(() => {
        if (document.activeElement === document.body) previous.focus({ preventScroll: true })
      })
    }
  }, [suspended])
  return createPortal(
    <div inert={suspended} aria-hidden={suspended} className="fixed inset-0 z-[150] flex items-center justify-center bg-(--ui-overlay) p-4 max-sm:p-0"
      onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}
      style={suspended ? { display: 'none' } : undefined}>
      <div role="dialog" aria-modal="true" data-session-dialog={manager ? 'manager' : 'edit'} aria-labelledby={titleId} ref={ref}
        onKeyDown={event => {
          if (event.key !== 'Escape') return trapFocus(event)
          event.preventDefault()
          if (!busy) onClose()
        }}
        className={`flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-panel border border-line-strong bg-surface-1 text-ink shadow-overlay max-sm:max-h-dvh max-sm:w-full max-sm:rounded-none ${manager ? 'h-[min(52rem,90dvh)] w-[min(80rem,100%)] max-sm:h-dvh' : 'w-[min(30rem,100%)]'}`}>
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-ui-section font-semibold tracking-tight">{title}</h2>
            {subtitle && <p className="mt-1 text-ui-table text-muted">{subtitle}</p>}
          </div>
          {actions}
          <button type="button" onClick={onClose} disabled={busy} className="tool-button shrink-0" aria-label={manager ? 'Close session manager' : 'Close session dialog'}><X size={18} /></button>
        </header>
        {children}
      </div>
    </div>, document.body,
  )
}
