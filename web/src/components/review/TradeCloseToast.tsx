import { Camera, Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { captureActiveChart } from '../../review/capture-chart'
import { reviewDocumentKey, type ReviewTradeSnapshot } from '../../review/types'
import { useReplaySelector } from '../../replay/use-replay'
import { useEvalStore } from '../../store/eval-store'
import { useReviewStore } from '../../store/review-store'
import { SaveStatus } from './SaveStatus'

import { ExecutionGrade } from './ReviewAssessment'
import { closedResult } from '../../replay/display-result'
import type { EngineTrade } from '../../fill-engine/types'
import type { SymbolMeta } from '../../api/types'
import { useDisclosure } from '../trading/disclosure'
import { pnlLabel, pnlTone } from './review-format'

interface ToastTrade {
  count: number
  key: string
  symbol: string
  side: 'long' | 'short'
  trade: EngineTrade
  metadata: SymbolMeta
  snapshotCaptured: boolean
  tradeSnapshot: ReviewTradeSnapshot
}

/**
 * Listens for newly closed trades in active Replay / Eval sessions,
 * automatically captures a chart snapshot into the Review store, and
 * surfaces a compact 1-click Quick Grade & Tag toast.
 */
export function TradeCloseToast() {
  const replay = useReplaySelector((snapshot) => ({
    sessionId: snapshot.sessionId,
    restoreCount: snapshot.journalRestoreCount,
    mode: snapshot.replayMode,
    metadata: snapshot.activeSymbol ?? snapshot.symbol,
    trades: snapshot.journal ?? snapshot.evalFill?.trades ?? snapshot.fill?.trades,
  }))
  const { privacy, hideResults } = useDisclosure()
  const account = useEvalStore((state) => state.accountId)
  const session = useEvalStore((state) => state.sessionId)
  const phase = useEvalStore((state) => state.phase)
  const evaluating = account && (phase === 'running' || ((phase === 'passed' || phase === 'failed') && session === replay.sessionId))
  const sourceType = evaluating ? 'evaluation' : 'session'
  const sourceId = evaluating ? (session ?? account!) : (replay.sessionId ?? 'quick-replay')
  const owner = replay.mode === 'active' ? sourceType + ':' + sourceId : null
  const tagGroups = useReviewStore((state) => state.tagGroups)
  const assignTag = useReviewStore((state) => state.assignTag)
  const [toast, setToast] = useState<ToastTrade | null>(null)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const seen = useRef({ owner, trades: replay.trades, restoreCount: replay.restoreCount })

  useEffect(() => {
    const previous = seen.current
    seen.current = { owner, trades: replay.trades, restoreCount: replay.restoreCount }
    if (!owner || owner !== previous.owner || previous.restoreCount !== replay.restoreCount) return
    if (!replay.trades || !previous.trades) return
    if (replay.trades === previous.trades || replay.trades.length < previous.trades.length) return
    // A multi-pane journal can insert a close in the middle of a timestamp
    // tie. Never attach the active chart to a different symbol's trade.
    const prior = new Set(previous.trades.map((trade) => trade.id))
    const metadata = replay.metadata
    if (!metadata) return
    const closed = replay.trades.filter((trade) => !prior.has(trade.id) && trade.symbol === metadata.symbol)
    if (!closed.length) return
    const snapshots: ReviewTradeSnapshot[] = closed.map(({ id, symbol, side, exitTs, realizedCents, rMultiple }) => ({
      id, sourceId, sourceType, symbol, side, exitTs, realizedCents, rMultiple,
    }))
    const capturedAt = Date.now()
    const record = (dataUrl?: string) => {
      if (seen.current.owner !== owner || seen.current.restoreCount !== replay.restoreCount) return
      for (const [index, trade] of snapshots.entries()) {
        const key = reviewDocumentKey(sourceType, sourceId, trade.id)
        const state = useReviewStore.getState()
        const id = 'auto-' + trade.id
        if (state.documents[key]?.screenshots.some((image) => image.id === id)) continue
        if (dataUrl) state.addScreenshot(key, trade, { id, dataUrl, capturedAt })
        if (index === snapshots.length - 1) setToast({ count: snapshots.length, key, symbol: trade.symbol, side: trade.side, trade: closed[index], metadata,
          snapshotCaptured: Boolean(dataUrl), tradeSnapshot: trade })
      }
    }
    void captureActiveChart().then(record, () => record())
  }, [owner, replay.metadata, replay.trades, replay.restoreCount, sourceId, sourceType])

  useEffect(() => {
    if (toast && owner !== toast.tradeSnapshot.sourceType + ':' + toast.tradeSnapshot.sourceId) {
      setToast(null)
      setHover(false)
      setFocus(false)
      return
    }
    if (!toast || hover || focus) return
    const timer = window.setTimeout(() => setToast(null), 14_000)
    return () => window.clearTimeout(timer)
  }, [toast, owner, hover, focus])

  const doc = useReviewStore((state) => toast ? state.documents[toast.key] : undefined)
  if (!toast || owner !== toast.tradeSnapshot.sourceType + ':' + toast.tradeSnapshot.sourceId) return null
  const quickGroup = tagGroups[0]
  const result = hideResults ? null : privacy === 'full' ? pnlLabel(toast.trade.realizedCents)
    : closedResult(toast.trade, toast.metadata, privacy)

  return (
    <div role="status" data-toast="trade" aria-label="Trade closed quick grade"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false) }}
      className="fixed right-4 bottom-16 z-[80] max-h-[calc(100dvh-5rem)] w-[min(22rem,calc(100vw-2rem))] max-lg:top-2 max-lg:right-2 max-lg:bottom-auto max-lg:max-h-[42dvh] max-lg:w-[min(22rem,calc(100vw-1rem))] space-y-3 overflow-y-auto rounded-panel border border-line-strong bg-surface-1 p-3 shadow-overlay">
      <div className="sticky top-0 flex items-center gap-2 border-b border-line bg-surface-1 pb-2">
        <span className="mr-auto text-ui-body font-medium text-ink">{toast.count > 1 ? <>{toast.count} · Closed together</> : 'Trade closed'}</span>
        <SaveStatus />
        <button type="button" onClick={() => { setToast(null); setHover(false); setFocus(false) }} aria-label="Dismiss quick grade" className="tool-button"><X size={16} /></button>
      </div>
      <div>
        <p className="flex flex-wrap justify-between gap-2 text-ui-title font-semibold text-ink">
          <span className="[overflow-wrap:anywhere]">{toast.symbol} · {toast.side === 'long' ? 'Long' : 'Short'}</span>
          {result && <span className={'font-mono ' + (result === '—' ? 'text-muted' : pnlTone(toast.trade.realizedCents))}>{result}</span>}
        </p>
        {toast.snapshotCaptured ? <p className="mt-1 flex items-center gap-1 text-ui-meta text-muted"><Camera size={14} />Chart captured</p>
          : <p className="mt-1 text-ui-meta text-loss-bright">Chart capture failed</p>}
      </div>
      <ExecutionGrade compact trade={toast.tradeSnapshot} />

      {quickGroup && quickGroup.tags.length > 0 ? (
        <div role="group" aria-label={quickGroup.name} className="flex flex-wrap gap-1">
          {quickGroup.tags.slice(0, 5).map((tag) => {
            const assigned = doc?.tagAssignments[quickGroup.id]
            const active = Array.isArray(assigned) ? assigned.includes(tag.id) : assigned === tag.id
            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => assignTag(toast.key, toast.tradeSnapshot, quickGroup.id, tag.id)}
                aria-pressed={active}
                className={`inline-flex min-h-(--ui-icon) max-w-full items-center gap-1 rounded-control border px-2 py-1 text-ui-table [overflow-wrap:anywhere] ${
                  active ? 'border-active bg-active/20 text-active-bright' : 'border-line bg-surface-0 text-muted hover:text-ink'
                }`}
              >
                {active ? <Check size={14} className="shrink-0" /> : null}
                {tag.name}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
