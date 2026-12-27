import { BriefcaseBusiness, ChevronDown, ChevronUp, History, ListOrdered, Ticket } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactElement } from 'react'
import type { OrderTicketDraft } from '../../replay/order-ticket'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { useEvalSession } from '../../replay/use-eval-session'
import { useAppearance } from '../../store/appearance'
import { useStation } from '../../store/workstation'
import { SessionProgressPanel } from '../sessions/SessionProgressPanel'
import { JournalButton, Psychology } from './DockActions'
import { Exposure } from './Exposure'
import { OrdersLedger, PositionLedger, TradeLedger } from './Ledgers'
import { OrderTicket } from './OrderTicket'
import { orderSides, orderTypes } from './ticket'
import './trading.css'

const tabs = ['Order ticket', 'Position', 'Orders', 'Trades'] as const
type Tab = typeof tabs[number]
const tabIcons = { 'Order ticket': Ticket, Position: BriefcaseBusiness, Orders: ListOrdered, Trades: History }
interface BodyProps {
  tab: Tab
  draft: Readonly<OrderTicketDraft> | null
  select: (tab: Tab) => void
}

function DockBody({ tab, draft, select }: BodyProps): ReactElement {
  const { symbol, fill, last, session, mode, status, view } = useReplaySelector(s => ({
    symbol: s.activeSymbol ?? s.symbol, fill: s.fill, last: s.lastBar, mode: s.replayMode,
    status: s.status, session: s.sessionId, view: s.activeViewId,
  }))
  const finished = useEvalSession(s => (s.phase === 'failed' || s.phase === 'passed') && session === s.sessionId)
  if (status === 'error') return <p className="ledger-empty text-loss-bright" role="alert">Replay is unavailable. Resolve the chart error before trading.</p>
  if (status !== 'ready') return <p className="ledger-empty" role="status">Waiting for replay data…</p>
  if (mode !== 'active') return <div className="ledger-empty">
    <span>{mode === 'selecting' ? 'Choose a starting bar on the chart.' : 'Start a replay to simulate orders on the active chart.'}</span>
    {mode === 'inactive' && <button type="button" className="primary-button" onClick={() => replayEngine.beginReplaySelection()}>Select starting bar</button>}
  </div>
  if (!symbol || !fill || fill.config.symbol !== symbol.symbol) return <p className="ledger-empty" role="status">Waiting for the active chart’s trading data…</p>
  const key = `${session}:${view}:${symbol.symbol}`
  const onOrders = () => select('Orders')
  const common = { fill, symbol, locked: !!draft || finished, onOrders, onTicket: () => select('Order ticket') }
  if (tab === 'Trades') return <TradeLedger key={key} trades={fill.trades} symbol={symbol} />
  if (finished) return <p className="ledger-empty">Evaluation complete. Open Trades to review closed positions.</p>
  if (tab === 'Orders') return <OrdersLedger key={key} {...common} />
  if (tab === 'Position') return <PositionLedger key={key} {...common} />
  if (!last || last.ts !== fill.lastTs) return <p className="ledger-empty" role="status">No price is available at this replay point. Advance to the next bar.</p>
  return <OrderTicket key={key} fill={fill} symbol={symbol} draft={draft} last={last.closeTicks} onSubmitted={onOrders} />
}

function useDockTabs(side: boolean) {
  const [active, setActive] = useState<Tab | null>(side ? 'Order ticket' : null)
  const [last, setLast] = useState<Tab>('Order ticket')
  const buttons = useRef<HTMLDivElement>(null)
  const select = useCallback((tab: Tab) => {
    setActive(tab)
    setLast(tab)
    // The tab list mounts when the compact trading strip expands.
    requestAnimationFrame(() => buttons.current?.querySelectorAll('button')[tabs.indexOf(tab)]?.focus({ preventScroll: true }))
  }, [])
  useEffect(() => {
    const command = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      if (event.detail === 'collapse') setActive(null)
      else if (tabs.includes(event.detail)) select(event.detail)
    }
    window.addEventListener('mr:dock', command)
    return () => window.removeEventListener('mr:dock', command)
  }, [select])
  const currentTab = active ?? (last === 'Trades' ? 'Order ticket' : last)
  const switchTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const index = tabs.indexOf(currentTab)
    const next = event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
    if (next === null) return
    event.preventDefault()
    select(tabs[next])
  }
  return { active, last, currentTab, buttons, select, switchTab, collapse: () => setActive(null) }
}

export function TradingPanel(): ReactElement {
  const { dock } = useStation()
  const minimal = useAppearance().interfaceMode === 'minimal'
  const opener = useRef<HTMLButtonElement>(null)
  const { active, last, currentTab, buttons, select, switchTab, collapse } = useDockTabs(dock !== 'bottom')
  const draft = useSyncExternalStore(replayEngine.subscribe, replayEngine.getOrderDraft, replayEngine.getOrderDraft)
  const { symbol, qty, orders, trades, mode } = useReplaySelector(s => {
    const fill = s.replayMode === 'active' ? s.fill : null
    return { symbol: s.activeSymbol?.symbol ?? s.symbol?.symbol, qty: fill?.position?.qty ?? 0,
      orders: fill?.orders.length ?? 0, trades: fill?.trades.length ?? 0, mode: s.replayMode }
  })
  const compact = minimal && !active
  const toggle = () => {
    if (!active) return select(draft ? 'Order ticket' : last)
    collapse()
    if (minimal) requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }))
  }
  const draftLabel = draft ? ['Draft', orderSides[draft.side], orderTypes[draft.type]].join(' · ') : ''
  const labels = [draftLabel, qty || minimal ? '' : 'Flat', orders || (minimal ? '' : 0), trades || (minimal ? '' : 0)]
  return <section className="trading-dock" data-collapsed={!active} aria-label="Trading panel" data-dock={active ? dock : 'bottom'} data-open={!!qty} data-draft={!!draft} data-replay={mode === 'active'}>
    <div className="ticket-toolbar">
      {compact ? <div className="trading-strip">
        <button type="button" ref={opener} onClick={toggle} aria-expanded={false} aria-label="Expand trading panel">
          Trading <ChevronUp size={14} aria-hidden />
        </button>
        {draft && <button type="button" className="text-caution-bright" onClick={() => select('Order ticket')}>{draftLabel}</button>}
        {orders > 0 && <button type="button" onClick={() => select('Orders')}>Orders <b>{orders}</b></button>}
      </div> : <div ref={buttons} role="tablist" aria-label="Trading panel" onKeyDown={switchTab}>
        {tabs.map((tab, i) => {
          const Icon = tabIcons[tab]
          return <button type="button" role="tab" key={tab} id={`execution-tab-${i}`} tabIndex={currentTab === tab ? 0 : -1}
            aria-label={tab} title={i === 0 && draft ? draftLabel : tab} aria-selected={active === tab} aria-controls={active === tab ? 'execution-body' : undefined} onClick={() => select(tab)}>
            <Icon aria-hidden="true" size={15} />
            <span className="ticket-tab-label">{tab}</span>
            {labels[i] !== '' && <span className={i === 0 ? 'text-caution-bright' : i === 1 ? 'text-muted' : 'font-mono text-muted'}>{labels[i]}</span>}
          </button>
        })}
      </div>}
      <JournalButton />
      <div className="dock-context">
        {qty ? <Exposure /> : !minimal && <span className="ticket-status">{symbol} · {mode === 'active' ? 'Simulated' : 'Replay inactive'}</span>}
      </div>
      <div className="dock-controls">
        <Psychology />
        <SessionProgressPanel docked />
        {!compact && <button type="button" className="tool-button shrink-0" title={active ? 'Collapse trading panel' : 'Expand trading panel'} aria-expanded={!!active} aria-label={active ? 'Collapse trading panel' : 'Expand trading panel'} onClick={toggle}>
          {active ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>}
      </div>
    </div>
    {active && <div id="execution-body" key={active} role="tabpanel" aria-labelledby={`execution-tab-${tabs.indexOf(active)}`}>
      <DockBody tab={active} draft={draft} select={select} />
    </div>}
  </section>
}
