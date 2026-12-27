import { ExternalLink, Maximize2, Minimize2, MoreHorizontal, Settings, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useDismissableLayer } from '../../hooks/use-dismissable-layer'

interface Props {
  timeframe: string
  split: boolean
  maximized: boolean
  detached: boolean
  onMaximize: () => void
  onSettings: () => void
  onRemove: () => void
  onPopOut?: () => void
}

export function ChartActions({ timeframe, split, maximized, detached, onMaximize, onSettings, onRemove, onPopOut }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useDismissableLayer({ open, layerRef: root, onDismiss: reason => {
    setOpen(false)
    if (reason === 'escape') trigger.current?.focus()
  } })
  const iconButton = 'tool-button chart-action-button'
  const actions = [
    { label: 'Chart settings for ' + timeframe, title: 'Chart settings', Icon: Settings, run: onSettings },
    ...(onPopOut ? [{ label: 'Open ' + timeframe + ' chart in new window', title: 'Open in new window', Icon: ExternalLink, run: onPopOut }] : []),
    ...(split ? [{ label: 'Remove ' + timeframe + ' chart', title: 'Remove chart', Icon: X, run: onRemove }] : []),
  ]
  return <div ref={root} className="chart-actions">
    {!detached && <button type="button" className={iconButton} onClick={onMaximize} aria-label={(maximized ? 'Restore ' + timeframe + ' chart layout' : 'Maximize ' + timeframe + ' chart')} title={maximized ? 'Restore layout' : 'Maximize chart'}>{maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>}
    {!split && actions.map(({ label, title, Icon, run }) => (
      <button key={label} type="button" className={iconButton + ' chart-action-direct'} aria-label={label} title={title} onClick={run}>
        <Icon size={15} />
      </button>
    ))}
    <div className={split ? 'chart-action-menu' : 'chart-action-menu chart-action-compact'}>
      <button type="button" ref={trigger} className={iconButton} aria-label="More chart actions" title="More chart actions" aria-expanded={open} onClick={() => setOpen(!open)}><MoreHorizontal size={14} /></button>
      {open && <div className="chart-action-list absolute right-0 top-full z-20 mt-1 min-w-44 w-max rounded-control border border-line-strong bg-surface-1 p-1 shadow-overlay">
        {actions.map(({ label, title, Icon, run }) => <button key={label} type="button" aria-label={label} className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-control px-2 text-left text-ui-control text-muted hover:bg-surface-2 focus-visible:bg-surface-2" onClick={() => { setOpen(false); run() }}><Icon size={14} className="shrink-0" />{title}</button>)}
      </div>}
    </div>
  </div>
}
