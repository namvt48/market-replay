import { uiText } from '../../locale/text'
import { useDisclosure } from '../trading/disclosure'
import { ChevronLeft, ChevronRight, ClipboardCheck, Crosshair, List, PanelRight, X } from 'lucide-react'
import { useContext, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { ChartWorkspaceContext } from '../../chart-workspace/use-chart-workspace'
import { DEFAULT_CHART_TIMEZONE, formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { useReplaySelector } from '../../replay/use-replay'
import { excursionLabel } from '../../review/mae-mfe'
import { reviewDocumentKey, type ReviewTrade } from '../../review/types'
import { useReviewTrades } from '../../review/use-review-trades'
import { useUiStore } from '../../store/ui-store'
import { InspectionChart } from './InspectionChart'
import { ReviewHistory } from './ReviewHistory'
import { ReviewJournal } from './ReviewJournal'
import { ReviewDialog, ReviewRail, useCompactView } from './ReviewLayout'
import { ReviewMetadata } from './ReviewMetadata'
import { SaveStatus } from './SaveStatus'
import { pnlLabel, pnlTone, rLabel } from './review-format'

interface EmptyProps {
  review: ReturnType<typeof useReviewTrades>
  onClose: () => void
  retry: () => void
}

function EmptyReview({ review, onClose, retry }: EmptyProps): ReactElement {
  const failed = review.status === 'error'
  const loading = review.status === 'loading'
  const hint = review.status === 'idle' ? 'Open a replay session, evaluation or live account to choose a trade.'
    : 'Closed trades will appear here automatically. Return to your account to continue trading.'
  return <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-6 text-center">
    <div role={failed ? 'alert' : 'status'} className="max-w-sm">
      <ClipboardCheck size={28} className="mx-auto text-muted" />
      <h2 className="mt-4 text-ui-section font-semibold">{loading ? 'Loading trade history…' : failed ? 'Review unavailable' : 'No trades to review'}</h2>
      {!loading && <p className={'mt-2 text-ui-body ' + (failed ? 'text-loss-bright' : 'text-muted')}>{review.error ?? hint}</p>}
      <button type="button" className="secondary-button mt-4" onClick={failed ? retry : onClose}>{failed ? 'Try again' : loading ? 'Cancel' : 'Back to account'}</button>
    </div>
  </div>
}

interface WorkspaceProps {
  trades: ReviewTrade[]
  initialId: string | null
  timezone: ChartTimezone
  title: string
  onClose: () => void
}

interface CenterProps extends Pick<WorkspaceProps, 'timezone'> {
  trade: ReviewTrade
  inspect: boolean
  onInspect: () => void
}

function ReviewCenter({ trade, timezone, inspect, onInspect }: CenterProps): ReactElement {
  const blind = useUiStore(s => s.blindReplay)
  return <section aria-label="Trade workspace" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto overscroll-contain bg-surface-0">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <h2 className="text-ui-section font-semibold [overflow-wrap:anywhere]">{trade.symbol} · {trade.side === 'long' ? 'Long' : 'Short'}</h2>
        <div className="mt-1 flex flex-wrap gap-x-3 text-ui-meta text-muted">
          <time className="font-mono">{formatChartTime(trade.exitTs, timezone, !blind)}</time>
          <span>{excursionLabel(trade)}</span>
        </div>
        {trade.ambiguous && <p className="mt-1 text-ui-meta text-caution-bright">Ambiguous intrabar path</p>}
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
        <button type="button" onClick={onInspect} aria-expanded={inspect} title="Inspect without moving the replay cursor" className="secondary-button">
          <Crosshair size={15} />{inspect ? 'Close chart' : 'Inspect chart'}
        </button>
        <div className="text-right font-mono">
          <strong className={'block text-ui-section font-semibold ' + pnlTone(trade.realizedCents)}>{pnlLabel(trade.realizedCents)}</strong>
          <span className="text-ui-table text-muted">{rLabel(trade)}</span>
        </div>
      </div>
    </header>
    {inspect && <InspectionChart trade={trade} timezone={timezone} />}
    <ReviewJournal trade={trade} timezone={timezone} inspect={inspect} />
  </section>
}

function Workspace({ trades, initialId, timezone, title, onClose }: WorkspaceProps): ReactElement {
  const symbols = useReplaySelector(snapshot => snapshot.symbols)
  const [selected, select] = useState(initialId ?? trades[0].id)
  const index = Math.max(0, trades.findIndex(trade => trade.id === selected))
  const trade = trades[index]
  const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
  const [inspect, setInspect] = useState(() => location.pathname.startsWith('/research') || (trade.sourceType !== 'live' && symbols.some(item => item.symbol === trade.symbol)))
  const narrow = useCompactView(899)
  const laptop = useCompactView(1399)
  const [historyOpen, setHistoryOpen] = useState(true)
  const [metadataOpen, setMetadataOpen] = useState(true)
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null)
  if (drawer === 'left' && !narrow || drawer === 'right' && !laptop) setDrawer(null)
  const showHistory = narrow ? drawer === 'left' : historyOpen
  const showMetadata = laptop ? drawer === 'right' : metadataOpen
  const history = <ReviewHistory trades={trades} selectedId={trade.id} timezone={timezone}
    onSelect={narrow ? id => { select(id); setDrawer(null) } : select} />
  const metadata = <ReviewMetadata key={key} trade={trade} symbols={symbols} timezone={timezone} />
  return <>
    <header className="flex min-h-(--ui-toolbar) shrink-0 flex-wrap items-center gap-2 border-b border-line-strong bg-surface-1 px-3 py-2">
      <button type="button" aria-label={showHistory ? 'Hide trade list' : 'Show trade list'} aria-expanded={showHistory}
        onClick={() => narrow ? setDrawer(showHistory ? null : 'left') : setHistoryOpen(!historyOpen)} className="secondary-button" title="Toggle trade list">
        <List size={16} /><span className="max-md:hidden">All trades</span>
      </button>
      <h1 className="text-ui-title font-semibold">Trade Review</h1>
      <p className="min-w-0 flex-1 truncate text-ui-table text-muted max-md:hidden" title={title}>{title}</p>
      <div className="ml-auto flex items-center gap-1">
        <button type="button" disabled={index === trades.length - 1} onClick={() => select(trades[index + 1].id)} className="tool-button" aria-label="Previous trade"><ChevronLeft size={17} /></button>
        <span className="font-mono text-ui-meta text-muted">{index + 1} / {trades.length}</span>
        <button type="button" disabled={index === 0} onClick={() => select(trades[index - 1].id)} className="tool-button" aria-label="Next trade"><ChevronRight size={17} /></button>
      </div>
      <SaveStatus />
      <button type="button" aria-expanded={showMetadata} aria-label={showMetadata ? 'Hide trade metadata' : 'Show trade metadata'}
        onClick={() => laptop ? setDrawer(showMetadata ? null : 'right') : setMetadataOpen(!metadataOpen)} className="secondary-button" title="Toggle trade metadata">
        <PanelRight size={16} /><span className="max-sm:hidden">Details</span>
      </button>
      <button type="button" onClick={onClose} className="primary-button" aria-label="Confirm trade review">Done</button>
      <button type="button" onClick={onClose} className="tool-button" aria-label="Close Review"><X size={18} /></button>
    </header>
    <div className="flex min-h-0 min-w-0 flex-1">
      {!narrow && <ReviewRail side="left" label="Trade list" hidden={!historyOpen}>{history}</ReviewRail>}
      <ReviewCenter key={key} trade={trade} timezone={timezone} inspect={inspect} onInspect={() => setInspect(!inspect)} />
      {!laptop && <ReviewRail side="right" label="Trade metadata" hidden={!metadataOpen}>{metadata}</ReviewRail>}
    </div>
    {narrow && showHistory && <ReviewDialog label="Trade list" layer="left" onClose={() => setDrawer(null)}>{history}</ReviewDialog>}
    {laptop && showMetadata && <ReviewDialog label="Trade metadata" layer="right" onClose={() => setDrawer(null)}>{metadata}</ReviewDialog>}
  </>
}

function ReviewSurface({ retry }: { retry: () => void }): ReactElement {
  const review = useReviewTrades()
  const blind = useUiStore(s => s.blindReplay)
  const title = blind ? uiText('Blind replay') : review.source?.title ?? uiText('No source selected')
  const initialId = useUiStore(s => s.reviewTradeId)
  const close = useUiStore(s => s.closeReview)
  const timezone = useContext(ChartWorkspaceContext)?.state.timezone ?? DEFAULT_CHART_TIMEZONE
  const { allowJournal } = useDisclosure()
  const active = useReplaySelector(s => s.replayMode === 'active' && (!review.source || review.source.id === s.sessionId || review.source.id === 'quick-replay'))
  if (active && !allowJournal) return <ReviewDialog label="Results hidden" onClose={close}>
    <div className="p-5"><p>Trade review is hidden during practice.</p><button type="button" className="secondary-button mt-3" onClick={close}>Back to replay</button></div>
  </ReviewDialog>
  return <ReviewDialog label={'Trade Review: ' + title} onClose={close}>
    {review.status === 'success' && review.trades.length > 0
      ? <Workspace key={initialId} title={title} trades={review.trades} initialId={initialId} timezone={timezone} onClose={close} />
      : <>
        <header className="flex min-h-(--ui-toolbar) shrink-0 items-center gap-3 border-b border-line bg-surface-1 px-4">
          <h1 className="text-ui-title font-semibold">Trade Review</h1>
          <span className="min-w-0 flex-1 truncate text-ui-table text-muted">{title}</span>
          <SaveStatus />
          <button type="button" aria-label="Close Review" className="tool-button" onClick={close}><X size={18} /></button>
        </header>
        <EmptyReview review={review} onClose={close} retry={retry} />
      </>}
  </ReviewDialog>
}

export function ReviewPanel(): ReactElement {
  const open = useUiStore(state => state.reviewOpen)
  const [attempt, setAttempt] = useState(0)
  return open ? createPortal(<ReviewSurface key={attempt} retry={() => setAttempt(value => value + 1)} />, document.body) : <></>
}
