import { Download, ImagePlus, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type RefObject } from 'react'
import { deleteJournalImage, fetchSymbols, fetchTrades, listJournalImages, putTrades, uploadJournalImage } from '../../api/client'
import type { JournalImageMeta } from '../../api/client'
import type { ClosedTrade, SymbolMeta } from '../../api/types'
import { clipboardImageFiles } from '../../lib/clipboard-images'
import { loadLiveNote, saveLiveNote, type LiveTemplate } from '../../store/live-store'
import type { AccountStage } from './live-calendar'
import { DetailDialog } from '../ui/DetailDialog'
import { MarkdownPreview } from '../review/MarkdownPreview'
import { TradeHistoryTable } from '../trades/TradeHistoryTable'
import { liveTradesToCsv, parseLiveTradesCsv } from './live-csv'
import { LiveTradeReviewDialog } from './LiveTradeReviewDialog'
import { useUiStore } from '../../store/ui-store'

const tradeMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

function pnlLabel(cents: number): string {
  const formatted = tradeMoney.format(Math.abs(cents) / 100)
  if (cents > 0) return `+${formatted}`
  if (cents < 0) return `−${formatted}`
  return formatted
}

interface Props {
  returnFocusRef?: RefObject<HTMLButtonElement | null>
  actionError?: string
  sessionId: string
  title: string
  stage: AccountStage
  onClose: () => void
  onChanged: () => void
  onDelete: () => void
  onToggleStage: () => void
  templates: LiveTemplate[]
  onCompose: (templateId: string) => void
}

export function LiveJournalDetail({ returnFocusRef, actionError, sessionId, title, stage, onClose, onChanged, onDelete, onToggleStage, templates, onCompose }: Props) {
  const openReview = useUiStore((state) => state.openReview)
  const [images, setImages] = useState<JournalImageMeta[]>([])
  const [symbols, setSymbols] = useState<SymbolMeta[]>([])
  const [trades, setTrades] = useState<ClosedTrade[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [importing, setImporting] = useState(false)
  const [composeTemplate, setComposeTemplate] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [importFeedback, setImportFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState(() => loadLiveNote(sessionId))
  const [noteMode, setNoteMode] = useState<'write' | 'preview'>('write')
  const [imageFeedback, setImageFeedback] = useState<string | null>(null)
  const [tradeReviewOpen, setTradeReviewOpen] = useState(false)

  const totalPnlCents = useMemo(() => trades.reduce((sum, trade) => sum + trade.realizedCents, 0), [trades])

  const reload = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      setTrades(await fetchTrades(sessionId))
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  const reloadImages = useCallback(async () => {
    setImages(await listJournalImages(sessionId))
  }, [sessionId])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    void reloadImages().catch(() => setImageFeedback('Could not load screenshots. Reopen the journal to try again.'))
  }, [reloadImages])

  useEffect(() => {
    let current = true
    void fetchSymbols().then((next) => { if (current) setSymbols(next) }).catch(() => { if (current) setSymbols([]) })
    return () => { current = false }
  }, [])

  const handleUpload = async (file: File) => {
    setImageFeedback(null)
    try {
      await uploadJournalImage(sessionId, file)
      await reloadImages()
      setImageFeedback(`${file.name} attached.`)
    } catch {
      setImageFeedback(`Couldn't attach ${file.name}. Try again.`)
    }
  }

  const handleImagePaste = (event: ClipboardEvent<HTMLElement>) => {
    const pasted = clipboardImageFiles(event.clipboardData)
    if (pasted.length === 0) return
    event.preventDefault()
    void Promise.all(pasted.map(handleUpload))
  }

  const handleDeleteImage = async (id: string) => {
    try {
      await deleteJournalImage(id)
      await reloadImages()
      setImageFeedback(null)
    } catch {
      setImageFeedback('Could not remove this image. Reopen the journal to check.')
    }
  }

  const handleReviewedTrade = async (trade: ClosedTrade) => {
    await putTrades(sessionId, [...trades, trade])
    onChanged()
    await reload()
  }

  const handleExportCsv = () => {
    const csv = liveTradesToCsv(trades)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    const safeTitle = title.trim().replace(/\s+/g, '-') || 'live-account'
    anchor.download = `${safeTitle}-trades.csv`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  const handleImportCsv = async (file: File) => {
    setImporting(true)
    setImportFeedback(null)
    try {
      const imported = parseLiveTradesCsv(await file.text())
      if (imported.length === 0) {
        setImportFeedback({ tone: 'error', text: 'No valid trades found in the file.' })
        return
      }
      const tradeFingerprint = (t: { symbol: string; side: string; entryTs: number; exitTs: number; entryPriceTicks: number; exitPriceTicks: number }) =>
        `${t.symbol}|${t.side}|${t.entryTs}|${t.exitTs}|${t.entryPriceTicks}|${t.exitPriceTicks}`
      const existing = new Set(trades.map(tradeFingerprint))
      const uniqueRows: ClosedTrade[] = []
      let skipped = 0
      for (const row of imported) {
        const fp = tradeFingerprint(row)
        if (existing.has(fp)) {
          skipped += 1
          continue
        }
        existing.add(fp)
        uniqueRows.push({ ...row, sessionId, createdAt: row.exitTs })
      }
      if (uniqueRows.length === 0) {
        setImportFeedback({ tone: 'ok', text: `All ${skipped} trade${skipped === 1 ? '' : 's'} already exist (0 duplicates imported).` })
        return
      }
      await putTrades(sessionId, [...trades, ...uniqueRows])
      onChanged()
      const dupNote = skipped > 0 ? ` (${skipped} duplicate${skipped === 1 ? '' : 's'} skipped)` : ''
      setImportFeedback({ tone: 'ok', text: `Imported ${uniqueRows.length} trade${uniqueRows.length === 1 ? '' : 's'}${dupNote}.` })
      await reload()
    } catch {
      setImportFeedback({ tone: 'error', text: 'Could not import trades. Check the CSV and try again.' })
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const winners = trades.filter((trade) => trade.realizedCents > 0).length
  const losers = trades.filter((trade) => trade.realizedCents < 0).length
  const winRate = trades.length ? (winners / trades.length) * 100 : 0
  const addButton = useRef<HTMLButtonElement>(null)
  return (
    <>
      <DetailDialog
        contentClassName="sm:w-[min(65rem,calc(100vw-2rem))]!"
        titleId="live-account-detail-heading"
        returnFocusRef={returnFocusRef}
        title={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="shrink-0 rounded-control bg-profit/10 px-2 py-1 text-ui-meta font-semibold text-profit-bright">LIVE</span>
            <h2 id="live-account-detail-heading" className="min-w-0 truncate text-ui-section font-semibold text-ink" title={title}>{title}</h2>
          </div>
        }
        status={<>
          <button type="button" onClick={onToggleStage} aria-label={`Mark ${title} ${stage === 'eval' ? 'funded' : 'eval'}`}
            title={stage === 'eval' ? 'Mark as funded' : 'Mark as evaluation'} className={`inline-flex min-h-(--ui-button) min-w-20 shrink-0 items-center justify-center gap-1 rounded-control border border-transparent px-2 text-ui-meta font-semibold hover:border-current ${stage === 'eval' ? 'bg-evaluation/10 text-evaluation' : 'bg-profit/10 text-profit-bright'}`}>
            {stage === 'eval' ? 'EVAL' : 'FUNDED'}
          </button>
          <button type="button" onClick={() => { if (confirmingDelete) onDelete(); else setConfirmingDelete(true) }}
            aria-label={confirmingDelete ? 'Confirm delete account' : 'Delete account'}
            className={`flex min-h-(--ui-button) items-center gap-2 rounded-control px-2 text-ui-control ${confirmingDelete ? 'bg-loss/15 text-loss-bright' : 'text-muted hover:bg-loss/10 hover:text-loss-bright'}`}>
            <Trash2 size={16} /><span className={confirmingDelete ? '' : 'max-sm:hidden'}>{confirmingDelete ? 'Confirm?' : 'Delete'}</span>
          </button>
        </>}
        onClose={onClose}
      >
        {actionError && <p role="alert" className="p-3 text-ui-body text-loss-bright">{actionError}</p>}
        {loadError && <p role="alert" className="flex flex-wrap items-center gap-2 p-3 text-ui-body text-loss-bright">
          Trade history is unavailable. <button type="button" className="secondary-button" onClick={() => void reload()}>Retry</button>
        </p>}
        {loading ? <p className="ui-loading" role="status">Loading trade history…</p> : !loadError && (
          <dl className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
            <StatCard label="Net P&L" value={pnlLabel(totalPnlCents)} tone={totalPnlCents > 0 ? 'text-profit-bright' : totalPnlCents < 0 ? 'text-loss-bright' : 'text-ink'} />
            <StatCard label="Closed trades" value={String(trades.length)} />
            <StatCard label="Win rate" value={trades.length ? `${winRate.toFixed(1)}%` : '—'} />
            <StatCard label="Winners / losers" value={`${winners} / ${losers}`} />
          </dl>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-0 p-4">
          <div>
            <h3 className="text-ui-title font-semibold text-ink">Trade history</h3>
            <p className="text-ui-table text-muted">Record a closed trade or select one to review it.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="secondary-button" aria-label="Export trades CSV" disabled={loading || loadError || !trades.length} onClick={handleExportCsv}>
              <Download size={16} />Export CSV
            </button>
            <label className="secondary-button cursor-pointer focus-within:outline-2 focus-within:outline-focus has-disabled:cursor-not-allowed has-disabled:opacity-50">
              <Upload size={16} />Import CSV
              <input ref={importInputRef} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Import trades CSV"
                disabled={loading || loadError || importing} onChange={(e) => { const file = e.target.files?.[0]; if (file) void handleImportCsv(file) }} />
            </label>
            <button type="button" ref={addButton} className="primary-button" disabled={loading || loadError || importing} onClick={() => setTradeReviewOpen(true)}>+ Trade</button>
          </div>
          {importFeedback && <p role="status" className={`w-full text-ui-table ${importFeedback.tone === 'ok' ? 'text-profit-bright' : 'text-loss-bright'}`}>{importFeedback.text}</p>}
        </div>
        {!loadError && !loading && !!trades.length && (
          <TradeHistoryTable
            headingId={`live-trade-history-${sessionId}`}
            onTradeClick={(trade) => openReview({ id: sessionId, type: 'live', title }, trade.id)}
            trades={trades.map((trade) => ({
              id: trade.id, symbol: trade.symbol, side: trade.side, qty: trade.qty,
              // Live timestamps are in milliseconds; the shared table expects seconds.
              entryTime: trade.entryTs / 1000, exitTime: trade.exitTs / 1000,
              realizedCents: trade.realizedCents, mfeTicks: trade.mfeTicks, maeTicks: trade.maeTicks, rMultiple: trade.rMultiple,
            }))}
          />
        )}
        {!loading && !loadError && !trades.length && <p className="border-t border-line px-4 py-6 text-center text-ui-body text-muted">No closed trades yet.</p>}
        <section className="grid gap-4 border-t border-line bg-surface-1 p-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" aria-label="Account journal">
          <div className="min-w-0 overflow-hidden rounded-control border border-line bg-surface-0">
            <div className="flex min-h-(--ui-panel) flex-wrap items-center justify-between gap-2 border-b border-line px-3">
              <h4 className="min-w-0 truncate text-ui-title font-semibold text-ink">Journal note</h4>
              <div className="flex shrink-0 rounded-control bg-surface-2 p-0.5">
                <button type="button" onClick={() => setNoteMode('write')} aria-pressed={noteMode === 'write'} className="min-h-(--ui-button) rounded-control px-3 text-ui-control text-muted aria-pressed:bg-active/15 aria-pressed:text-active-bright">Write</button>
                <button type="button" onClick={() => setNoteMode('preview')} aria-pressed={noteMode === 'preview'} className="min-h-(--ui-button) rounded-control px-3 text-ui-control text-muted aria-pressed:bg-active/15 aria-pressed:text-active-bright">Preview</button>
              </div>
            </div>
            <div className="min-h-28 p-3">
              {noteMode === 'write' ? (
                <textarea
                  value={note}
                  onChange={(event) => { setNote(event.target.value); saveLiveNote(sessionId, event.target.value) }}
                  onPaste={handleImagePaste}
                  placeholder="Enter your journal note in Markdown."
                  aria-label="Journal note Markdown"
                  className="min-h-28 w-full resize-y bg-transparent text-ui-journal text-ink placeholder:text-dim"
                />
              ) : note ? (
                <MarkdownPreview markdown={note} />
              ) : (
                <p className="italic text-ui-control text-dim">Nothing to preview yet.</p>
              )}
            </div>
            <div className="flex min-h-14 flex-wrap items-center gap-2 border-t border-line p-3">
              <select disabled={!templates.length} className="field-input min-w-40 max-w-full flex-1" value={composeTemplate} onChange={(e) => setComposeTemplate(e.target.value)} aria-label="Stats template">
                <option value="" disabled>{templates.length ? 'Pick a template…' : 'Create a stats template first'}</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button type="button" className="secondary-button" disabled={!composeTemplate} onClick={() => onCompose(composeTemplate)}>Compose</button>
            </div>
          </div>

          <div className="min-w-0 rounded-control border border-line bg-surface-0 p-3" onPaste={handleImagePaste} tabIndex={0} aria-label="Screenshots. Paste an image or attach one from your device.">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div><h4 className="text-ui-title font-semibold text-ink">Screenshots</h4><p className="mt-0.5 text-ui-meta text-muted">Paste an image here or attach one from your device.</p></div>
              <label className="secondary-button cursor-pointer focus-within:outline-2 focus-within:outline-focus">
                <ImagePlus size={15} /> Attach image
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleUpload(f); e.target.value = '' }} />
              </label>
            </div>
            {imageFeedback ? <p role="status" className="mb-2 text-ui-meta text-muted">{imageFeedback}</p> : null}
            {images.length === 0 && <p className="text-ui-body text-muted">No screenshots yet.</p>}
            <ul className="grid grid-cols-2 gap-2">
              {images.map((img) => (
                <li key={img.id} className="group relative overflow-hidden rounded-control border border-line bg-chart">
                  <img src={`/api/v1/images/${img.id}`} alt={img.caption || 'journal screenshot'} className="aspect-video w-full object-cover" loading="lazy" />
                  <button type="button" onClick={() => void handleDeleteImage(img.id)} className="tool-button absolute right-1 top-1 bg-surface-0 text-loss-bright" aria-label={`Delete ${img.id}`}>
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </DetailDialog>
      {tradeReviewOpen && <LiveTradeReviewDialog sessionId={sessionId} accountName={title} symbols={symbols} returnFocusRef={addButton}
        onClose={() => setTradeReviewOpen(false)} onSave={handleReviewedTrade} />}
    </>
  )
}

/** Shared stat mini-card, also used by the journal composer preview. */
export function StatCard({ label, value, tone = 'text-ink' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 bg-surface-1 px-4 py-3">
      <dt className="text-ui-table text-muted">{label}</dt>
      <dd className={`mt-1 wrap-anywhere font-mono text-ui-section font-semibold tabular-nums ${tone}`}>{value}</dd>
    </div>
  )
}
