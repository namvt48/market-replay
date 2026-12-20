import type { SymbolMeta } from '../../api/types'
import type { FillEngineState, Position } from '../../fill-engine/types'
import { hasStress } from '../../fill-engine/execution-model'
import { openResult } from '../../replay/display-result'
import { useReplaySelector } from '../../replay/use-replay'
import { pnlTone } from '../review/review-format'
import { useDisclosure } from './disclosure'
import { money, price } from './ticket'

function protection(fill: FillEngineState, position: Position, symbol: SymbolMeta) {
  const { tickValueCents: tick, commissionPerSideCents: fee, slippageTicks } = fill.config
  const size = Math.abs(position.qty)
  let covered = 0
  let stopValue = 0
  let stopSlip = 0
  const stops: string[] = []
  const targets: string[] = []
  for (const order of fill.orders) {
    if (!order.active || order.priceTicks === null || order.role === 'entry') continue
    const level = price(symbol, order.priceTicks) + (order.qty === size ? '' : ' × ' + order.qty)
    if (order.role === 'takeProfit') targets.push(level)
    else {
      stops.push(level)
      covered += order.qty
      stopValue += order.qty * order.priceTicks * tick
      stopSlip += Math.round(slippageTicks * order.qty * tick)
    }
  }
  const basis = position.costBasisCents ?? position.avgPriceTicks * size * tick
  const fees = (position.entryFeesCents ?? size * fee) + size * fee
  const loss = Math.sign(position.qty) * (basis - stopValue) + fees + stopSlip
  const risk = covered === size ? money(Math.max(0, loss)) + ' ' + symbol.currency
    : covered ? 'Partial ' + covered + '/' + size : 'No stop'
  return { stops, targets, risk, uncovered: covered !== size }
}

function levels(values: string[]): string {
  if (values.length > 1) return values.length + ' levels'
  return values[0] ?? '—'
}

export function Exposure() {
  const { fill, symbol } = useReplaySelector(s => ({
    fill: s.replayMode === 'active' && s.fill?.position ? s.fill : null, symbol: s.activeSymbol ?? s.symbol,
  }))
  const { privacy } = useDisclosure()
  if (!fill?.position || !symbol || fill.config.symbol !== symbol.symbol) return null
  const { stops, targets, risk, uncovered } = protection(fill, fill.position, symbol)
  const result = openResult(fill, symbol, privacy)
  return <div className="live-exposure" role="group" aria-label="Open position risk">
    <strong>{symbol.symbol} · {fill.position.qty > 0 ? 'Long' : 'Short'} × {Math.abs(fill.position.qty)}</strong>
    <span className={uncovered ? 'text-caution-bright' : 'text-muted'} title="Estimated loss at working stops including base exit costs. Stress and gaps can increase losses.">
      {hasStress(fill.config.executionModel) ? 'Base risk' : 'Risk'} <b className={uncovered ? '' : 'font-mono'}>{risk}</b>
    </span>
    <span title={stops.join(', ')}>SL <b className="font-mono">{levels(stops)}</b></span>
    <span title={targets.join(', ')}>TP <b className="font-mono">{levels(targets)}</b></span>
    {privacy !== 'hidden' && <span>Open P&amp;L <b className={'font-mono ' + (result === '—' ? 'text-muted' : pnlTone(fill.unrealizedCents))}>{result}</b></span>}
  </div>
}
