import { useState } from 'react'
import { resolveReviewConflict, retryReviews, useReviewSaveState } from '../../review/review-sync'

export function SaveStatus() {
  const { status, pending, reason, conflict } = useReviewSaveState()
  const [expanded, setExpanded] = useState(false)
  const label = pending > 1 ? status + ' (' + pending + ')' : status
  const toggle = () => setExpanded((open) => !open)
  return (
    <span className="relative inline-flex shrink-0 items-center gap-2 text-ui-meta" onKeyDown={event => { if (expanded && event.key === 'Escape') { event.stopPropagation(); setExpanded(false) } }}>
      <span role="status" className={status === 'Sync failed' ? 'text-loss-bright' : status === 'Saved' ? 'text-profit-bright' : 'text-muted'}>
        {reason ? <button type="button" title={reason} aria-expanded={expanded} onClick={toggle}
          className="min-h-8 underline decoration-dotted underline-offset-4">{label}</button> : label}
      </span>
      {status === 'Sync failed' && !conflict && <button type="button" className="min-h-8 font-medium text-active-bright hover:underline" onClick={retryReviews}>Retry</button>}
      {conflict && <button type="button" className="min-h-8 text-active-bright hover:underline" onClick={toggle}>Resolve</button>}
      {reason && expanded && <span className="absolute right-0 top-full z-20 max-h-[45dvh] w-60 overflow-auto rounded-control [overflow-wrap:anywhere] border border-line-strong bg-surface-1 p-3 text-ink shadow-overlay">
        {reason}
        {conflict && <span className="mt-2 flex flex-wrap gap-2">
          <span className="w-full break-all text-muted">{conflict}</span>
          <button type="button" className="secondary-button min-h-8" onClick={() => { setExpanded(false); resolveReviewConflict(conflict, true) }}>Keep local</button>
          <button type="button" className="secondary-button min-h-8" onClick={() => { setExpanded(false); resolveReviewConflict(conflict, false) }}>Use server</button>
        </span>}
      </span>}
    </span>
  )
}
