import { CircleHelp } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface TooltipAnchor {
  x: number
  y: number
  bottom?: number
}

interface FloatingTipProps {
  anchor: TooltipAnchor
  id?: string
  children: ReactNode
  className: string
}

// Help text and trade amounts vary with content and UI scale. Position the
// rendered box so even the first and last points can be read at the edge.
function FloatingTip({ anchor, id, children, className }: FloatingTipProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const update = () => {
      const { width, height } = node.getBoundingClientRect()
      const margin = 8
      const below = (anchor.bottom ?? anchor.y) + 10
      const above = anchor.y - height - 10
      const top = below + height + margin <= window.innerHeight || above < margin ? below : above
      node.style.left = Math.max(margin, Math.min(anchor.x - width / 2, window.innerWidth - width - margin)) + 'px'
      node.style.top = Math.max(margin, Math.min(top, window.innerHeight - height - margin)) + 'px'
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [anchor, children])
  return createPortal(
    <div ref={ref} id={id} role="tooltip" aria-live={id ? undefined : 'polite'}
      className={`pointer-events-none fixed left-0 top-0 z-[140] max-w-[calc(100vw-16px)] wrap-anywhere rounded-control border border-line-strong bg-surface-2 text-left text-ui-meta shadow-overlay ${className}`}>
      {children}
    </div>,
    document.body,
  )
}

interface AnalyticsInfoTipProps {
  label: string
  children: ReactNode
  className?: string
}

export function AnalyticsInfoTip({ label, children, className = '' }: AnalyticsInfoTipProps): ReactElement {
  const id = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<TooltipAnchor | null>(null)

  useEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    const update = (): void => {
      const rect = anchorRef.current?.getBoundingClientRect()
      if (rect) setPosition({ x: rect.left + rect.width / 2, y: rect.top, bottom: rect.bottom })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  return (
    <span className={`inline-flex align-middle ${className}`} onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      <button ref={anchorRef} type="button" aria-label={`About ${label}`} aria-describedby={open ? id : undefined}
        onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }} onClick={() => setOpen(true)}
        className="inline-grid size-6 place-items-center rounded-control text-muted transition-colors hover:bg-surface-3 hover:text-ink focus-visible:text-ink">
        <CircleHelp size={14} strokeWidth={1.8} />
      </button>
      {open && position && <FloatingTip id={id} anchor={position} className="w-72 p-3 font-normal leading-5 text-muted">
        {children}
      </FloatingTip>}
    </span>
  )
}

const colors = {
  profit: 'text-profit-bright',
  loss: 'text-loss-bright',
  blue: 'text-active-bright',
  default: 'text-ink',
}

export interface TooltipRow { label: string; value: string; tone?: keyof typeof colors }
export interface TooltipData { title: string; rows: TooltipRow[] }
export type TooltipState = TooltipData & TooltipAnchor

export function ChartTooltip({ tooltip }: { tooltip: TooltipState }) {
  return <FloatingTip anchor={tooltip} className="w-max min-w-[min(13rem,calc(100vw-16px))] px-3 py-2.5">
    <p className="font-semibold text-ink">{tooltip.title}</p>
    <dl className="mt-1.5 space-y-1">
      {tooltip.rows.map((row, index) => (
        <div key={index} className="flex flex-wrap items-baseline justify-between gap-x-4">
          <dt className="text-muted">{row.label}</dt>
          <dd className={`ml-auto font-mono font-semibold tabular-nums ${colors[row.tone ?? 'default']}`}>{row.value}</dd>
        </div>
      ))}
    </dl>
  </FloatingTip>
}
