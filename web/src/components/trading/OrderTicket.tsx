import { Minus, Plus } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import type { SymbolMeta } from '../../api/types'
import type { FillEngineState, OrderSide, OrderType } from '../../fill-engine/types'
import { hasStress, orderDelay } from '../../fill-engine/execution-model'
import { createOrderTicketDraft, type OrderTicketDraft } from '../../replay/order-ticket'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { useEvalStore } from '../../store/eval-store'
import { useDisclosure } from './disclosure'
import { contracts, draftError, entryNotice, estimate, money, orderSides, orderTypes, price, priceTicks, roles } from './ticket'

interface TicketProps {
  symbol: SymbolMeta
  fill: FillEngineState
  draft: Readonly<OrderTicketDraft> | null
  last: number
  onSubmitted: () => void
}

type Protection = 'stopLoss' | 'takeProfit'
const exits = ['stopLoss', 'takeProfit'] as const
const kinds = ['market', 'limit', 'stop'] as const
const sides = ['buy', 'sell'] as const
const lineId = { entry: 'ticket-entry', stopLoss: 'ticket-stop-loss', takeProfit: 'ticket-take-profit' }

interface QuantityProps {
  max: number
  value: string
  onChange: (text: string) => void
}

function Quantity({ max, value, onChange }: QuantityProps): ReactElement {
  const qty = contracts(value, max)
  return <div className="ticket-field">
    <label htmlFor="ticket-quantity">Quantity <span className="text-dim">· max {max}</span></label>
    <div className="flex min-w-0 items-center gap-1">
      <button type="button" aria-label="Decrease quantity" className="tool-button shrink-0 disabled:opacity-40" disabled={qty === null || qty <= 1} onClick={() => onChange(String(Number(value) - 1))}><Minus size={16} /></button>
      <input id="ticket-quantity" inputMode="numeric" className="field-input w-0 min-w-0 flex-1 text-center font-mono" value={value} aria-invalid={qty === null} aria-describedby="ticket-feedback" onChange={event => onChange(event.target.value)} />
      <button type="button" aria-label="Increase quantity" className="tool-button shrink-0 disabled:opacity-40" disabled={qty === null || qty >= max} onClick={() => onChange(String(Number(value) + 1))}><Plus size={16} /></button>
    </div>
  </div>
}

interface SummaryProps {
  fill: FillEngineState
  kind: OrderType
  qty: number | null
  stop: number | null
  target: number | null
  currency: string
}

function RiskSummary({ fill, kind, qty, stop, target, currency }: SummaryProps): ReactElement {
  const { hideBalance } = useDisclosure()
  const session = useReplaySelector(s => s.sessionEquityCents)
  const evaluation = useEvalStore(s => s.phase === 'running' ? s.lastEvalEquity ?? s.config?.accountSize : null)
  const equity = evaluation == null ? session ?? fill.equityCents : Math.round(evaluation * 100)
  const totals = qty === null ? null : estimate(fill.config, kind, qty, stop, target)
  const pct = (cents: number | null) => hideBalance || cents === null || equity <= 0 ? '' : ` · ${(100 * cents / equity).toFixed(2)}%`
  const risk = totals?.netRisk ?? null
  const reward = totals?.netReward ?? null
  return <div className="ticket-summary text-ui-table">
    <div><span>Est. net risk · {currency}</span><strong className="text-loss-bright">{money(risk === null ? null : -risk)}{pct(risk)}</strong></div>
    <div><span>Net reward</span><strong className={reward !== null && reward <= 0 ? 'text-loss-bright' : 'text-profit-bright'}>{money(reward, true)}{pct(reward)}</strong></div>
    <div><span>Reward / risk</span><strong>{risk && reward !== null ? `${(reward / risk).toFixed(2)} R` : '—'}</strong></div>
    {hasStress(fill.config.executionModel) && <p className="text-ui-meta text-caution-bright">Base costs only. Variable execution costs can increase risk and reduce reward.</p>}
    <details className="text-ui-meta text-muted">
      <summary className="text-active-bright hover:underline">Cost details · per round trip</summary>
      {!hideBalance && <div><span>Equity basis</span><span>{money(equity)}</span></div>}
      <div><span>Gross risk / reward</span><span>{money(totals?.risk ?? null)} / {money(totals?.reward ?? null)}</span></div>
      <div><span>Commission · both sides</span><span>{money(totals?.commission ?? null)}</span></div>
      <div><span>Slippage · entry / stop</span><span>{money(totals?.entrySlip ?? null)} / {money(stop === null ? null : totals?.stopSlip ?? null)}</span></div>
      <p>{fill.config.slippageTicks} base ticks per market or stop fill. No slippage on limits. Gaps can increase losses.</p>
    </details>
  </div>
}

interface Preview {
  kind: OrderType
  manual: string | null
  stopLoss: string | null
  takeProfit: string | null
}

type Field = Protection | 'entry' | 'qty'
interface RawFields {
  draft: TicketProps['draft']
  values: Partial<Record<Field, string>>
}

interface Fields {
  preview: Preview
  update: (next: Preview) => void
  max: number
  kind: OrderType
  quantity: string
  qty: number | null
  changeQty: (value: string) => void
  entryText: string
  entry: number | null
  changePrice: (field: Exclude<Field, 'qty'>, value: string) => void
  legs: { role: Protection; value: string | null; distance: number | null; toggle: () => void; invalid: boolean }[]
  error: string | null
}

function buildDraft(side: OrderSide, kind: OrderType, qty: number, entry: number, stop: number | null, target: number | null): OrderTicketDraft {
  const direction = side === 'buy' ? 1 : -1
  return {
    ...createOrderTicketDraft(side, kind, qty, entry),
    stopLossTicks: stop === null ? null : entry - direction * stop,
    takeProfitTicks: target === null ? null : entry + direction * target,
  }
}

function stage(order: OrderTicketDraft, symbol: SymbolMeta): void {
  const current = replayEngine.getSnapshot()
  if (replayEngine.getOrderDraft() || current.status !== 'ready' || current.replayMode !== 'active' || current.fill?.config.symbol !== symbol.symbol) return
  replayEngine.pause()
  if (order.type === 'market') replayEngine.placeMarket(order.side)
  else replayEngine.placePending(order.side, order.type, order.entryPriceTicks * symbol.tickSize)
  const created = replayEngine.getOrderDraft()
  if (!created) return
  // Playback can advance between the render and the click. Preserve the selected distances.
  const shift = created.entryPriceTicks - order.entryPriceTicks
  if (order.stopLossTicks !== null) replayEngine.moveOrderLine(lineId.stopLoss, (order.stopLossTicks + shift) * symbol.tickSize)
  if (order.takeProfitTicks !== null) replayEngine.moveOrderLine(lineId.takeProfit, (order.takeProfitTicks + shift) * symbol.tickSize)
}

function useFields({ symbol, draft, fill, last }: TicketProps): Fields {
  const [preview, update] = useState<Preview>({ kind: 'market', manual: null, stopLoss: '20', takeProfit: '40' })
  const [raw, setRaw] = useState<RawFields>({ draft, values: {} })
  const selectedQty = useReplaySelector(s => s.qty)
  const max = fill.config.maxContracts
  const kind = draft?.type ?? preview.kind
  // Keep partially typed numbers across field changes, but chart edits replace the local buffer.
  if (raw.draft !== draft) setRaw({ draft, values: {} })
  const text = (field: Field, fallback: string) => raw.values[field] ?? fallback
  const remember = (field: Field, value: string | undefined) => {
    setRaw({ draft: replayEngine.getOrderDraft(), values: { ...raw.values, [field]: value } })
  }
  const quantity = text('qty', String(selectedQty))
  const qty = contracts(quantity, max)
  const changeQty = (value: string) => {
    const next = contracts(value, max)
    if (next !== null) replayEngine.setQty(next)
    remember('qty', next === null ? value : undefined)
  }
  const entryText = draft ? text('entry', price(symbol, draft.entryPriceTicks)) : preview.manual ?? price(symbol, last)
  const entry = priceTicks(symbol, entryText)
  const changePrice = (field: Protection | 'entry', value: string) => {
    if (!draft) { update({ ...preview, [field === 'entry' ? 'manual' : field]: value }); return }
    const ticks = priceTicks(symbol, value)
    if (ticks !== null) replayEngine.moveOrderLine(lineId[field], ticks * symbol.tickSize)
    remember(field, value)
  }
  const legs = exits.map(role => {
    const level = role === 'stopLoss' ? draft?.stopLossTicks : draft?.takeProfitTicks
    const value = draft ? level == null ? null : text(role, price(symbol, level)) : preview[role]
    const ticks = value === null ? null : draft ? priceTicks(symbol, value) : contracts(value, Number.MAX_SAFE_INTEGER)
    const distance = ticks === null || entry === null ? null : draft ? Math.abs(ticks - entry) : ticks
    const toggle = () => {
      if (draft) {
        replayEngine.handleOrderLineAction({ type: role === 'stopLoss' ? 'toggle-stop-loss' : 'toggle-take-profit' })
        remember(role, undefined)
      } else update({ ...preview, [role]: value === null ? (role === 'stopLoss' ? '20' : '40') : null })
    }
    const wrongSide = draft && ticks !== null && entry !== null && ((draft.side === 'buy') === (role === 'stopLoss') ? ticks >= entry : ticks <= entry)
    const malformed = value !== null && ticks === null
    return { role, value, distance, toggle, invalid: malformed || !!wrongSide, malformed }
  })
  const error = qty === null ? `Enter a whole quantity from 1 to ${max}.`
    : entry === null || legs.some(leg => leg.malformed) ? (!draft && entry !== null ? 'Enter a positive whole number of ticks.' : `Enter a positive price in steps of ${symbol.tickSize}.`)
    : draft ? draftError(fill, draft, last) : null
  return { preview, update, max, kind, quantity, qty, changeQty, entryText, entry, changePrice, legs, error }
}

interface InputProps extends TicketProps { fields: Fields }

function OrderInputs({ fields: f, draft, symbol, last }: InputProps): ReactElement {
  return <div className="ticket-inputs">
    {draft ? <strong className="text-ui-control">{draft.mode === 'edit' ? 'Replace' : 'Review'} {orderSides[draft.side]} · {orderTypes[draft.type]} · {symbol.symbol}</strong>
      : <div className="ticket-segments" role="group" aria-label="Order type">
        {kinds.map(kind => <button key={kind} type="button" aria-pressed={kind === f.kind} onClick={() => f.update({ ...f.preview, kind, manual: kind === 'market' ? null : f.preview.manual })}>{orderTypes[kind]}</button>)}
      </div>}
    <span className="text-ui-meta text-muted">{draft ? 'Drag chart lines or edit prices' : 'Protection · distance in ticks'}</span>
    <Quantity max={f.max} value={f.quantity} onChange={f.changeQty} />
    <div className="ticket-field">
      <div className="flex items-center justify-between gap-1">
        <label htmlFor="ticket-entry">{f.kind === 'market' ? 'Reference' : draft ? 'Entry' : f.preview.manual === null ? 'Chart' : 'Manual'}</label>
        {draft ? <span className="text-dim">Chart line</span> : f.kind === 'market' ? <span className="text-dim">Chart</span> :
          <button type="button" className="text-active-bright hover:underline" onClick={() => f.update({ ...f.preview, manual: f.preview.manual === null ? price(symbol, last) : null })}>
            {f.preview.manual === null ? 'Use manual' : 'Use chart'}
          </button>}
      </div>
      <input id="ticket-entry" aria-label={f.kind === 'market' ? 'Reference price' : 'Entry price'} aria-describedby="ticket-feedback" className="field-input w-full text-right font-mono read-only:text-muted" inputMode="decimal" value={f.entryText} aria-invalid={f.entry === null}
        readOnly={f.kind === 'market' || (!draft && f.preview.manual === null)} onChange={event => f.changePrice('entry', event.target.value)} />
    </div>
    {f.legs.map(leg => <div className="ticket-field" key={leg.role}>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={leg.value !== null} onChange={leg.toggle} />{roles[leg.role]}</label>
      <input aria-label={`${roles[leg.role]} ${draft ? 'price' : 'ticks'}`} inputMode={draft ? 'decimal' : 'numeric'} className="field-input w-full text-right font-mono disabled:opacity-50" disabled={leg.value === null}
        aria-invalid={leg.invalid} aria-describedby="ticket-feedback" value={leg.value ?? ''} onChange={event => f.changePrice(leg.role, event.target.value)} />
    </div>)}
  </div>
}

function SubmitOrder({ fields: f, draft, fill, symbol, last, onSubmitted }: InputProps): ReactElement {
  const feedback = useRef<HTMLDivElement>(null)
  const reviewing = draft !== null
  useLayoutEffect(() => {
    if (!reviewing) return
    feedback.current?.focus({ preventScroll: true })
    feedback.current?.parentElement?.scrollIntoView?.({ block: 'nearest' })
  }, [reviewing])
  const confirm = () => {
    if (!draft || f.error || replayEngine.getOrderDraft() !== draft) return
    const current = replayEngine.getSnapshot()
    if (current.fill !== fill || current.replayMode !== 'active' || current.status !== 'ready' || current.lastBar?.closeTicks !== last) return
    replayEngine.handleOrderLineAction({ type: 'confirm' })
    if (!replayEngine.getSnapshot().error && !replayEngine.getOrderDraft()) onSubmitted()
  }
  const choices = sides.map(side => {
    const order = f.error || !f.qty || !f.entry || draft ? null : buildDraft(side, f.kind, f.qty, f.entry, f.legs[0].distance, f.legs[1].distance)
    return { side, order, error: order && draftError(fill, order, last) }
  })
  const error = f.error ?? choices[0].error ?? choices[1].error
  const warning = f.legs[0].value === null ? 'No stop loss. Downside is not capped.' : null
  const delay = orderDelay(fill.config.executionModel, fill.sequence + 1)
  const reduces = draft && fill.position && (draft.side === 'buy') !== (fill.position.qty > 0)
  return <div className="ticket-submit text-ui-meta">
    <div id="ticket-feedback" ref={feedback} tabIndex={-1} className="grid gap-1" aria-live="polite">
      {error && <p className="text-loss-bright">{error}</p>}
      {warning && <p className="text-caution-bright">{warning}</p>}
      {!error && (!delay || reduces || !draft) && <p className={draft ? 'text-caution-bright' : 'text-muted'}>{draft ? entryNotice(draft, last, fill.position?.qty ?? 0) : 'Buy or sell to pause and review before submission.'}</p>}
      {!error && delay > 0 && <p className="text-caution-bright">Extra source bars before eligibility: {delay}. The order cannot fill during this delay.</p>}
    </div>
    {draft ? <div className="flex flex-wrap gap-2">
      <button type="button" className="secondary-button" onClick={event => { if (event.detail < 2) replayEngine.handleOrderLineAction({ type: 'discard' }) }}>Discard</button>
      <button type="button" className="primary-button flex-1" disabled={!!error} aria-describedby="ticket-feedback" onClick={event => { if (event.detail < 2) confirm() }}>Confirm {orderSides[draft.side]} × {draft.qty}</button>
    </div> : <div className="grid grid-cols-2 gap-2">
      {choices.map(({ side, order, error: sideIssue }) => <button type="button" data-side={side} className="ticket-side" key={side} aria-describedby="ticket-feedback" disabled={!order || !!sideIssue} onClick={() => order && stage(order, symbol)}>
        {orderSides[side]}{f.qty !== null && <span className="font-mono"> × {f.qty}</span>}
      </button>)}
    </div>}
  </div>
}

export function OrderTicket(props: TicketProps): ReactElement {
  const fields = useFields(props)
  const { fill, symbol, draft } = props
  const added = draft && fill.position && (draft.side === 'buy') !== (fill.position.qty > 0)
    ? Math.max(0, (fields.qty ?? 0) - Math.abs(fill.position.qty)) : fields.qty
  return <div className="order-ticket">
    <OrderInputs {...props} fields={fields} />
    <RiskSummary fill={fill} kind={fields.kind} qty={fields.error ? null : added || null} stop={fields.legs[0].distance} target={fields.legs[1].distance} currency={symbol.currency} />
    <SubmitOrder {...props} fields={fields} />
  </div>
}
