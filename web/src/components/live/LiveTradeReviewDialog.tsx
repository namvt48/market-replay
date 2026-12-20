import { FileText, Plus, X } from 'lucide-react'
import { useMemo, useState, type RefObject } from 'react'
import type { ClosedTrade, SymbolMeta } from '../../api/types'
import type { ChartTimezone } from '../../replay/chart-timezone'
import { reviewDocumentKey, reviewTradeSnapshot, type ReviewTrade } from '../../review/types'
import { useReviewStore } from '../../store/review-store'
import { DetailDialog } from '../ui/DetailDialog'
import { InlineMarkdownEditor } from '../review/InlineMarkdownEditor'
import { MarkdownPreview } from '../review/MarkdownPreview'
import { ReviewDialog } from '../review/ReviewLayout'
import { ReviewMetadata } from '../review/ReviewMetadata'
import { buildTradeFromForm, type TradeForm } from './live-trade-form'

const emptyForm: TradeForm = { symbol: '', side: 'long', qty: '1', entryPrice: '', exitPrice: '', stopLoss: '', takeProfit: '', entryTime: '', exitTime: '' }

function reviewTrade(sessionId: string, trade: ClosedTrade): ReviewTrade {
  return {
    id: trade.id, sourceId: sessionId, sourceType: 'live', symbol: trade.symbol, side: trade.side, qty: trade.qty,
    entryTs: Math.floor(trade.entryTs / 1000), exitTs: Math.floor(trade.exitTs / 1000), entryPriceTicks: trade.entryPriceTicks, exitPriceTicks: trade.exitPriceTicks,
    realizedCents: trade.realizedCents, feesCents: trade.feesCents, mfeTicks: trade.mfeTicks, maeTicks: trade.maeTicks,
    rMultiple: trade.rMultiple, initialStopTicks: trade.initialStopTicks, initialTakeProfitTicks: trade.initialTakeProfitTicks,
    protectionAdjustments: trade.protectionAdjustments, exitReason: trade.exitReason,
  }
}

interface Props {
  returnFocusRef?: RefObject<HTMLButtonElement | null>
  sessionId: string
  accountName: string
  symbols: SymbolMeta[]
  onClose: () => void
  onSave: (trade: ClosedTrade) => Promise<void>
}

export function LiveTradeReviewDialog({ returnFocusRef, sessionId, accountName, symbols, onClose, onSave }: Props) {
  const setNote = useReviewStore((state) => state.setNote)
  const [form, setForm] = useState<TradeForm>(emptyForm)
  const [saved, setSaved] = useState<ReviewTrade | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [image, setImage] = useState<{ src: string; alt: string } | null>(null)
  const [mode, setMode] = useState<'write' | 'preview'>('write')
  const currentNote = useReviewStore((state) => saved ? state.documents[reviewDocumentKey(saved.sourceType, saved.sourceId, saved.id)]?.note ?? '' : '')
  const key = saved ? reviewDocumentKey(saved.sourceType, saved.sourceId, saved.id) : ''
  const timezone: ChartTimezone = { kind: 'preset', id: 'ET' }
  const canSave = Boolean(form.symbol && form.entryPrice && form.exitPrice)
  const template = useMemo(() => ['## Trade thesis', '', '- Setup:', '- Entry trigger:', '- Invalidation:', '', '## Execution review', '', '- What went well:', '- What to improve:', ''].join('\n'), [])

  const save = async () => {
    if (!canSave || saving) return
    setSaving(true)
    setError('')
    try {
      const built = buildTradeFromForm(form)
      const trade: ClosedTrade = { ...built, sessionId, createdAt: built.exitTs }
      await onSave(trade)
      setSaved(reviewTrade(sessionId, trade))
    } catch {
      setError('Unable to save this trade. Try again.')
    } finally {
      setSaving(false)
    }
  }

  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const sectionTitle = "mb-2 text-ui-title font-semibold text-ink"
  const fieldLabel = "grid min-w-0 gap-1 text-ui-table font-medium text-muted"
  const fieldInput = "field-input min-w-0 w-full"
  const input = (key: Exclude<keyof TradeForm, 'symbol' | 'side'>, label: string, type = 'number') => (
    <label className={fieldLabel}>{label}
      <input className={fieldInput + ' font-mono'} type={type} step={type === 'number' && key !== 'qty' ? 'any' : undefined}
        min={key === 'qty' ? 1 : undefined} value={form[key]} aria-label={label}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </label>
  )
  return (
    <DetailDialog
      titleId="live-trade-review-heading"
      returnFocusRef={returnFocusRef}
      title={<div><h2 id="live-trade-review-heading" className="text-ui-section font-semibold text-ink">{saved ? `${saved.symbol} · ${saved.side === 'long' ? 'Long' : 'Short'}` : 'New live trade'}</h2><p className="truncate text-ui-table text-muted">{accountName}</p></div>}
      status={<>{saved && <span className="text-ui-table font-medium text-muted" role="status">Saved</span>}<span className="shrink-0 rounded-control bg-profit/10 px-2 py-1 text-ui-meta font-semibold text-profit-bright">LIVE</span></>}
      onClose={onClose}
      contentClassName="sm:max-h-[92dvh]! sm:w-[min(55rem,calc(100vw-2rem))]!"
    >
      {!saved ? (
        <form className="space-y-4 bg-surface-1 p-(--ui-gutter)" onSubmit={(event) => { event.preventDefault(); void save() }}>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
            <label className={fieldLabel}>Symbol
              <select aria-label="Trade symbol" className={fieldInput} value={form.symbol} onChange={(event) => setForm({ ...form, symbol: event.target.value })}>
                <option value="" disabled>Select symbol</option>
                {symbols.map((symbol) => <option key={symbol.symbol} value={symbol.symbol}>{symbol.symbol} · {symbol.name}</option>)}
              </select>
            </label>
            <label className={fieldLabel}>Side
              <select className={fieldInput} value={form.side} onChange={(event) => setForm({ ...form, side: event.target.value as 'long' | 'short' })}>
                <option value="long">Long</option><option value="short">Short</option>
              </select>
            </label>
            {input('qty', 'Quantity')}
          </div>
          {!symbols.length && <p role="status" className="text-ui-table text-caution-bright">No symbols available. Reopen the account to retry.</p>}
          <div className="grid gap-4 border-y border-line py-4 sm:grid-cols-2">
            {(['entry', 'exit'] as const).map((leg) => {
              const label = leg === 'entry' ? 'Entry' : 'Exit'
              return <fieldset key={leg} className="min-w-0 space-y-2">
                <legend className={sectionTitle}>{label}</legend>
                {input(`${leg}Price`, `${label} price`)}
                {input(`${leg}Time`, `${label} time`, 'datetime-local')}
              </fieldset>
            })}
          </div>
          <p className="text-ui-table text-muted">Times use {localZone}. Leave a time blank to use the time of entry in this journal.</p>
          <fieldset>
            <legend className={sectionTitle}>Protection <span className="text-ui-meta font-normal text-muted">(optional)</span></legend>
            <div className="grid gap-3 sm:grid-cols-2">{input('stopLoss', 'Stop loss')}{input('takeProfit', 'Take profit')}</div>
          </fieldset>
          {error && <p role="alert" className="text-ui-body text-loss-bright">{error}</p>}
          <button type="submit" className="primary-button gap-2" disabled={!canSave || saving}><Plus size={15} />{saving ? 'Saving…' : 'Add trade & review'}</button>
        </form>
      ) : <>
        <dl aria-label="Execution summary" className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
          {[
            ['Entry price', Number(form.entryPrice).toFixed(2)],
            ['Exit price', Number(form.exitPrice).toFixed(2)],
            ['Quantity', saved.qty],
            ['Net P/L', new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(saved.realizedCents / 100)],
          ].map(([label, value]) => <div key={label} className="min-w-0 bg-surface-1 p-3"><dt className="text-ui-meta text-muted">{label}</dt><dd className="mt-1 wrap-anywhere font-mono text-ui-title font-semibold text-ink">{value}</dd></div>)}
        </dl>
        <ReviewMetadata trade={saved} symbols={symbols} timezone={timezone} note={
          <section aria-label="Live trade review note">
            <div className="flex items-center justify-between border-b border-line p-2">
              <button type="button" onClick={() => setNote(key, reviewTradeSnapshot(saved), template)} disabled={currentNote.trim().length > 0} className="secondary-button"><FileText size={15} />Template</button>
              <div className="flex rounded-control bg-surface-2 p-0.5">
                {(['write', 'preview'] as const).map((view) => <button key={view} type="button" onClick={() => setMode(view)} aria-pressed={mode === view} className="min-h-(--ui-button) rounded-control px-3 text-ui-control text-muted aria-pressed:bg-active/15 aria-pressed:text-active-bright">{view === 'write' ? 'Write' : 'Preview'}</button>)}
              </div>
            </div>
            <div className="h-[28dvh] min-h-36 overflow-auto p-4">
              {mode === 'write' ? <InlineMarkdownEditor value={currentNote} onChange={(note) => setNote(key, reviewTradeSnapshot(saved), note)} onImageOpen={setImage} />
                : currentNote ? <MarkdownPreview markdown={currentNote} onImageOpen={setImage} /> : <p className="text-ui-body italic text-dim">Nothing to preview yet.</p>}
            </div>
          </section>
        } />
        {image && <ReviewDialog layer="image" label="Image preview" onClose={() => setImage(null)}>
          <button type="button" onClick={() => setImage(null)} className="tool-button absolute right-2 top-2 bg-surface-0" aria-label="Close image preview"><X size={18} /></button>
          <img src={image.src} alt={image.alt} className="max-h-[90dvh] max-w-[94vw] object-contain" />
        </ReviewDialog>}
      </>}
    </DetailDialog>
  )
}
