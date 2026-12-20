import { Bell, BookOpen, Camera, Copy, Crosshair, Minus, Play, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { SymbolMeta } from '../../api/types'
import type { TradeMarker } from '../../replay/chart-adapter'
import { markerTrade } from '../../replay/marker-identity'
import { watchPrice } from '../../replay/price-alerts'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { challengeRoute } from '../../research/challenge-guard'
import { isEvalActive } from '../../store/eval-store'
import { useUiStore } from '../../store/ui-store'
import { navigate } from '../../workspace-route'
import { useDisclosure } from '../trading/disclosure'
import { ActionMenu } from '../ui/ActionMenu'
import type { MenuAnchor } from '../ui/menu-navigation'

export interface ChartTarget extends MenuAnchor {
  symbol: string
  sessionId: string | null
  hit?: { price: number | null; time: number | null; marker?: TradeMarker } | null
}

interface ChartMenuProps {
  target: ChartTarget | null
  symbol?: SymbolMeta
  paneId: string
  close: () => void
}

function replayAt(time: number) {
  if (replayEngine.hasTradingRisk() || isEvalActive() || challengeRoute || useUiStore.getState().blindReplay) return
  const { replayMode } = replayEngine.getSnapshot()
  if (replayMode === 'active') return replayEngine.seek(time)
  if (replayMode === 'inactive') replayEngine.beginReplaySelection()
  return replayEngine.selectReplayBar(time)
}

function MarkerItems({ marker, symbol, report }: { marker: TradeMarker; symbol: string; report: (text: string) => void }) {
  const { evaluation, id } = useDisclosure()
  const owner = evaluation ?? id
  const tradeId = markerTrade(marker)
  const inspect = () => {
    replayEngine.pause()
    if (owner && tradeId) {
      useUiStore.getState().openReview({ type: evaluation ? 'evaluation' : 'session', id: owner, title: symbol }, tradeId)
      return
    }
    replayEngine.focusTime(marker.time)
    report(symbol + ' · ' + (marker.shape === 'circle' ? 'Exit' : 'Entry') + ' ' + marker.text)
  }
  const journal = () => {
    if (replayEngine.hasTradingRisk()) return report('Close open risk before leaving replay.')
    replayEngine.pause()
    if (!owner) { window.dispatchEvent(new Event('mr:journal')); return }
    if (evaluation) { inspect(); return }
    const query = new URLSearchParams({ journal: '1', session: owner })
    if (tradeId) query.set('trade', tradeId)
    void navigate('/research?' + query)
  }
  return <>
    <p className="border-b border-line px-3 py-2 text-ui-table text-muted">{symbol} · {marker.shape === 'circle' ? 'Exit' : 'Entry'} {marker.text}</p>
    <button role="menuitem" type="button" onClick={inspect}><Crosshair size={16} />Inspect trade</button>
    <button role="menuitem" type="button" onClick={journal}><BookOpen size={16} />{owner ? 'Open journal' : 'Save to journal'}</button>
  </>
}

function PriceActions({ target, symbol, arm, report }: {
  target: ChartTarget
  symbol: SymbolMeta
  arm: (ticks: number, label: string) => void
  report: (text: string) => void
}) {
  const { allowJournal, blind, sealed } = useDisclosure()
  const mode = useReplaySelector(s => s.replayMode)
  const { price, time, marker } = target.hit ?? {}
  const ticks = price == null ? null : Math.round(price / symbol.tickSize)
  const label = ticks == null ? '' : (ticks * symbol.tickSize).toFixed(symbol.priceDecimals)
  const unlocked = !sealed && !blind
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(label)
      report('Copied ' + label)
    } catch { report('Clipboard unavailable. Price: ' + label) }
  }
  return <>
    {marker && allowJournal && <MarkerItems marker={marker} symbol={symbol.symbol} report={report} />}
    {ticks !== null && <button type="button" role="menuitem" onClick={copy}><Copy size={16} />Copy price <span className="ml-auto font-mono text-ui-table">{label}</span></button>}
    {unlocked && ticks !== null && <button type="button" role="menuitem" onClick={() => arm(ticks, label)}><Bell size={16} />Set price alert <span className="ml-auto font-mono text-ui-table">{label}</span></button>}
    <button type="button" role="menuitem" disabled={mode === 'selecting'} onClick={() => { replayEngine.setNextDrawingAppearance(null); replayEngine.setDrawingTool('horizontal-line') }}><Minus size={16} />Draw horizontal line</button>
    {unlocked && !isEvalActive() && time != null && <button type="button" role="menuitem" disabled={replayEngine.hasTradingRisk()} onClick={() => replayAt(time)}><Play size={16} />{mode === 'active' ? 'Jump to this bar' : 'Replay from here'}</button>}
    {allowJournal && <button type="button" role="menuitem" onClick={() => replayEngine.takeChartSnapshot()}><Camera size={16} />Save screenshot</button>}
  </>
}

export function ChartMenu({ paneId, symbol, target, close }: ChartMenuProps) {
  const [notice, report] = useState('')
  const [alert, setAlert] = useState('')
  const cancel = useRef<(() => void) | null>(null)
  const { blind, sealed, allowJournal } = useDisclosure()
  const clear = () => { cancel.current?.(); cancel.current = null; setAlert('') }
  useEffect(() => {
    if (blind || sealed) clear()
  }, [blind, sealed])
  useEffect(() => () => cancel.current?.(), [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => report(''), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])
  const arm = (ticks: number, label: string) => {
    if (!symbol) return
    clear()
    const snapshot = replayEngine.getSnapshot()
    const previous = (snapshot.activeSymbol ?? snapshot.symbol)?.symbol === symbol.symbol ? snapshot.lastBar?.closeTicks : undefined
    const name = symbol.symbol + ' · ' + label
    setAlert('Local alert · ' + name)
    cancel.current = watchPrice(symbol.symbol, ticks, previous, () => {
      cancel.current = null
      setAlert('Price reached · ' + name)
    })
  }
  return <>
    {target && <ActionMenu label="Chart actions" anchor={target} close={close}>
      {!challengeRoute && symbol && target.hit && <PriceActions target={target} symbol={symbol} arm={arm} report={report} />}
      <button type="button" role="menuitem" aria-label="Reset chart view" aria-keyshortcuts="Alt+R" onClick={() => replayEngine.resetChartView(paneId)}>
        <RotateCcw size={16} />Reset chart view <kbd aria-hidden="true" className="ml-auto font-sans text-ui-meta text-muted">Alt+R</kbd>
      </button>
    </ActionMenu>}
    {!blind && !sealed && (alert || (notice && allowJournal)) && <div className="absolute bottom-9 right-3 z-30 grid max-w-[90%] gap-1 rounded-control border border-line-strong bg-surface-2 px-3 py-1 text-ui-table text-ink shadow-overlay">
      {notice && allowJournal && <span role="status" className="py-1">{notice}</span>}
      {alert && <div role="status" className="flex items-center gap-2"><Bell size={15} className="text-active-bright" />{alert}
        <button type="button" aria-label="Dismiss price alert" className="tool-button" onClick={clear}><X size={15} /></button></div>}
    </div>}
  </>
}
