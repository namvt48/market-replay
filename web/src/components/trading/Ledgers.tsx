import { useState, type ReactElement } from 'react'
import type { SymbolMeta } from '../../api/types'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import type { EngineTrade, FillEngineState, WorkingOrder } from '../../fill-engine/types'
import { orderDelay } from '../../fill-engine/execution-model'
import { formatChartTime } from '../../replay/chart-timezone'
import { replayEngine } from '../../replay/replay-engine'
import { closedResult } from '../../replay/display-result'
import { useDisclosure } from './disclosure'
import { useUiStore } from '../../store/ui-store'
import { pnlTone } from '../review/review-format'
import { orderSides, orderTypes, price, roles } from './ticket'

interface LedgerProps {
  symbol: SymbolMeta
  fill: FillEngineState
  locked: boolean
  onOrders: () => void
  onTicket: () => void
}

export function PositionLedger({ symbol, fill, locked, onOrders, onTicket }: LedgerProps): ReactElement {
  const [closing, setClosing] = useState<number | null>(null)
  const position = fill.position
  if (!position) return <div className="ledger-empty">
    <span>No open position in {symbol.symbol}.</span>
    <button type="button" className="secondary-button" onClick={fill.orders.length ? onOrders : onTicket}>{fill.orders.length ? 'View orders' : 'Order ticket'}</button>
  </div>
  const queued = fill.orders.some(order => order.type === 'market')
  const qty = position.qty
  const delay = orderDelay(fill.config.executionModel, fill.sequence + 1)
  const stopQty = fill.orders.reduce((total, order) => total + (order.role === 'stopLoss' && order.active ? order.qty : 0), 0)
  const close = () => {
    if (closing !== qty) { replayEngine.pause(); setClosing(qty); return }
    if (replayEngine.getSnapshot().fill !== fill || replayEngine.getOrderDraft()) return
    replayEngine.flatten()
    setClosing(null)
    if (!replayEngine.getSnapshot().error) onOrders()
  }
  return <div className="grid gap-3 p-3">
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-ui-table">
      <strong className="text-ui-title">{symbol.symbol} · {qty > 0 ? 'Long' : 'Short'} × {Math.abs(qty)}</strong>
      <span>Avg entry <span className="font-mono">{price(symbol, position.avgPriceTicks)}</span></span>

      <button type="button" className="text-active-bright hover:underline" onClick={onOrders}>Stop coverage {stopQty}/{Math.abs(qty)} · Orders</button>
    </div>
    <div className="flex flex-wrap items-center gap-2 text-ui-table">
      {closing === qty && !queued && !locked ? <>
        <button type="button" className="secondary-button" onClick={() => setClosing(null)}>Keep position</button>
        <button type="button" className="primary-button" onClick={event => { if (event.detail < 2) close() }}>Confirm flatten × {Math.abs(qty)}</button>
        {delay ? <span className="text-caution-bright">Extra source bars before exit: {delay}. If position size changes, the exit is canceled. Other entries remain working.</span>
          : <span className="text-caution-bright">Market exit on the next bar. Other entries remain working.</span>}
      </> : <>
        <button type="button" className="secondary-button" disabled={locked || queued} onClick={close}>Flatten position</button>
        {queued ? <span>Market order queued. Advance replay or cancel it in Orders.</span> : locked ? <span>Confirm or discard your draft first.</span>
          : stopQty < Math.abs(qty) && <span className="text-caution-bright">A stop does not cover the full position.</span>}
      </>}
    </div>
  </div>
}

function orderStatus(order: WorkingOrder, fill: FillEngineState) {
  if (!order.active) return 'Awaiting entry'
  const remaining = (order.skipThroughBar ?? 0) - (fill.executionBar ?? 0)
  if (remaining > 0) return <span className="text-caution-bright">Bars to skip: {remaining}</span>
  return order.type === 'market' ? 'Next open' : 'Working'
}

export function OrdersLedger({ symbol, fill, locked, onTicket }: LedgerProps): ReactElement {
  const [cancel, setCancel] = useState<WorkingOrder | null>(null)
  if (!fill.orders.length) return <div className="ledger-empty">
    <span>No working orders in {symbol.symbol}.</span>
    <button type="button" className="secondary-button" onClick={onTicket}>Order ticket</button>
  </div>
  const edit = (orderId: string) => {
    replayEngine.pause()
    replayEngine.handleOrderLineAction({ type: 'edit', orderId })
    if (replayEngine.getOrderDraft()) onTicket()
  }
  const withdraw = (order: WorkingOrder) => {
    if (cancel !== order) { replayEngine.pause(); setCancel(order); return }
    if (replayEngine.getOrderDraft() || !replayEngine.getSnapshot().fill?.orders.includes(order)) return
    replayEngine.cancelOrder(order.id)
    setCancel(null)
  }
  return <>
    {locked && <p className="px-3 pt-2 text-ui-meta text-caution-bright">Confirm or discard the active ticket before changing orders.</p>}
    <table className="execution-ledger" aria-label="Working orders">
      <thead><tr><th>Order</th><th>Side</th><th>Type</th><th>Qty</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{fill.orders.map(order => <tr key={order.id}>
        <td data-label="Order">{roles[order.role]} · {symbol.symbol}</td><td data-label="Side">{orderSides[order.side]}</td><td data-label="Type">{orderTypes[order.type]}</td>
        <td data-label="Qty" className="font-mono">{order.qty}</td><td data-label="Price" className="font-mono">{order.priceTicks === null ? '—' : price(symbol, order.priceTicks)}</td>
        <td data-label="Status" className={order.active ? 'text-active-bright' : 'text-muted'}>{orderStatus(order, fill)}</td>
        <td className="ledger-actions" data-label="Actions">{cancel === order && !locked ? <>
          <button type="button" onClick={() => setCancel(null)}>Keep</button>
          <button type="button" className="text-loss-bright" onClick={event => { if (event.detail < 2) withdraw(order) }}>{order.role === 'entry' && fill.orders.some(item => item.parentId === order.id) ? 'Cancel bracket' : 'Confirm cancel'}</button>
        </> : <>
          {order.role === 'entry' && order.type !== 'market' && <button type="button" disabled={locked} onClick={() => edit(order.id)}>Edit</button>}
          <button type="button" disabled={locked} onClick={() => withdraw(order)}>Cancel</button>
        </>}</td>
      </tr>)}</tbody>
    </table>
  </>
}

interface TradesProps {
  trades: EngineTrade[]
  symbol: SymbolMeta
}

export function TradeLedger({ trades, symbol }: TradesProps): ReactElement {
  const [count, setCount] = useState<number>(50)
  const { id, evaluation, blind, allowJournal, hideResults, privacy, message } = useDisclosure()
  const { state } = useChartWorkspace()
  const owner = allowJournal ? evaluation ?? id : null
  const review = (trade: EngineTrade) => {
    if (!owner) return
    replayEngine.pause()
    useUiStore.getState().openReview({ type: evaluation ? 'evaluation' : 'session', id: owner, title: symbol.symbol }, trade.id)
  }
  if (hideResults) return <p className="ledger-empty" role="status">{message}</p>
  if (!trades.length) return <div className="ledger-empty">{symbol.symbol}{' · '}Closed trades appear here after an exit fills.</div>
  return <>
    <table className="execution-ledger" aria-label="Closed trades">
      <thead><tr><th>Exit time</th><th>Position</th><th>Entry</th><th>Exit</th><th>Reason</th><th>Net</th>{privacy === 'full' && <th>R</th>}{owner && <th>Journal</th>}</tr></thead>
      <tbody>{trades.slice(-count).reverse().map(trade => {
        const result = closedResult(trade, symbol, privacy)
        return <tr key={trade.id}>
          <td data-label="Exit time">{formatChartTime(trade.exitTs, state.timezone, !blind, true)}</td>
          <td data-label="Position">{trade.side === 'long' ? 'Long' : 'Short'} × {trade.qty}</td>
          <td data-label="Entry" className="font-mono">{price(symbol, trade.entryPriceTicks)}</td>
          <td data-label="Exit" className="font-mono">{price(symbol, trade.exitPriceTicks)}</td>
          <td data-label="Reason">{trade.exitReason === 'manual' ? 'Manual' : roles[trade.exitReason]}{trade.ambiguous && <span className="text-caution-bright"> · ambiguous</span>}</td>
          <td data-label="Net" className={'font-mono ' + (result === '—' ? 'text-muted' : pnlTone(trade.realizedCents))}>{result}</td>
          {privacy === 'full' && <td data-label="R" className="font-mono">{trade.rMultiple?.toFixed(2) ?? '—'}</td>}
          {owner && <td data-label="Journal"><button type="button" onClick={() => review(trade)}>Review</button></td>}
        </tr>
      })}</tbody>
    </table>
    {!owner && allowJournal && <p className="px-3 py-2 text-ui-meta text-muted">Save this temporary replay as a session to open the journal.</p>}
    {count < trades.length && <button type="button" className="secondary-button m-2" onClick={() => setCount(value => value + 50)}>Show older trades</button>}
  </>
}
