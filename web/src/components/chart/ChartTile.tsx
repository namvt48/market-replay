import { AlertTriangle, LoaderCircle, MousePointer2 } from 'lucide-react'
import { challengeRoute } from '../../research/challenge-guard'
import { ChartMenu, type ChartTarget } from './ChartMenu'
import { menuAnchor } from '../ui/menu-navigation'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { Timeframe } from '../../api/types'
import type { ChartPaneState } from '../../chart-workspace/types'
import { useDismissableLayer } from '../../hooks/use-dismissable-layer'
import type { LwcAdapter } from '../../replay/lwc-adapter'
import type { ChartPaneSettings } from '../../replay/chart-settings-store'
import { HoverBarStore } from '../../replay/hover-bar-store'
import { replayEngine } from '../../replay/replay-engine'
import { intervalLabel, visiblePins } from '../../replay/timeframe-preferences'
import { parseTimeframe, sortTimeframes } from '../../replay/timeframe'
import { useReplaySelector } from '../../replay/use-replay'
import { useTimeframePreferences } from '../timeframe/use-timeframe-preferences'
import { ChartActions } from './ChartActions'
import { ChartSettingsDialog } from './ChartSettingsDialog'
import { VOLUME_PANE_KEY } from '../../replay/chart-hud-layout'
import { OhlcLegend, VolumeLegend } from './OhlcLegend'
import { IndicatorLegend, IndicatorLegendToggle } from '../indicators/IndicatorLegend'
import { preferenceStorage } from '../../store/preference-sync'

import { useAppearance } from '../../store/appearance'
import { displaySettings } from './display-settings'

interface ChartTileProps {
  pane: ChartPaneState
  active: boolean
  removable: boolean
  maximized: boolean
  onActivate: () => void
  onToggleMaximize: () => void
  onRemove: () => void
  onSymbolChange: (symbol: string) => void
  onTimeframeChange: (timeframe: Timeframe) => void
  onSettingsChange: (settings: ChartPaneSettings) => void
  onPopOut?: () => void
  detached?: boolean
}


export function ChartTile({ pane, active, removable, maximized, onActivate, onToggleMaximize, onRemove, onSymbolChange, onTimeframeChange, onSettingsChange, onPopOut, detached = false }: ChartTileProps) {
  // A tile renders two <select>s and the OHLC legend host; none of that
  // depends on the replay cursor, so it must not
  // re-render at emit rate while playing.
  const replay = useReplaySelector((snapshot) => ({
    symbols: snapshot.symbols,
    symbol: snapshot.symbol?.symbol ?? '',
    priceDecimals: snapshot.symbol?.priceDecimals ?? 2,
    status: snapshot.status,
    error: snapshot.error,
    replayMode: snapshot.replayMode,
    sessionId: snapshot.sessionId,
  }))
  const paneSymbol = pane.symbol ?? replay.symbol
  const paneSymbolMeta = replay.symbols.find((symbol) => symbol.symbol === paneSymbol)
  const timeframePreferences = useTimeframePreferences()
  const hostRef = useRef<HTMLDivElement>(null)
  const adapterRef = useRef<LwcAdapter | null>(null)
  const theme = useAppearance()
  const display = useMemo(() => displaySettings(pane.settings, theme), [pane.settings, theme])
  const latestPaneRef = useRef(pane)
  latestPaneRef.current = display === pane.settings ? pane : { ...pane, settings: display }
  const [hoverStore] = useState(() => new HoverBarStore())
  const [paneTops, setPaneTops] = useState<ReadonlyMap<string, number>>(new Map())
  const volumeTop = paneTops.get(VOLUME_PANE_KEY)
  const [awaitingEnd, setAwaitingEnd] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const legendKey = 'market-replay:indicator-legend:' + pane.id
  const compact = theme.interfaceMode === 'minimal' && !challengeRoute
  const [legendPreference, setLegendPreference] = useState(() => preferenceStorage.getItem(legendKey))
  const legendOpen = legendPreference ? legendPreference === 'open' : display.appearance.legendOpen ?? !compact
  const [identityOpen, setIdentityOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<ChartTarget | null>(null)
  const identityMenuRef = useRef<HTMLDivElement>(null)
  const identityTrigger = useRef<HTMLButtonElement>(null)
  useDismissableLayer({ open: identityOpen, layerRef: identityMenuRef, onDismiss: reason => {
    setIdentityOpen(false)
    if (reason === 'escape') identityTrigger.current?.focus()
  } })

  useEffect(() => {
    const host = hostRef.current
    const paneId = latestPaneRef.current.id
    if (!host) return
    let mounted = true
    let registeredAdapter: LwcAdapter | null = null
    void import('../../replay/lwc-adapter').then(({ LwcAdapter }) => {
      if (!mounted) return
      const initial = latestPaneRef.current
      const adapter = new LwcAdapter(hoverStore, { onPaneTops: setPaneTops, onTrendAnchor: setAwaitingEnd })
      registeredAdapter = adapter
      adapterRef.current = adapter
      void replayEngine.registerChartView(initial.id, host, adapter, initial.timeframe, initial.settings, hoverStore, initial.symbol ?? undefined)
    })
    return () => {
      mounted = false
      if (adapterRef.current === registeredAdapter) adapterRef.current = null
      if (registeredAdapter) replayEngine.unregisterChartView(paneId, registeredAdapter)
    }
  }, [hoverStore])

  useEffect(() => { replayEngine.requestChartViewTimeframe(pane.id, pane.timeframe) }, [pane.id, pane.timeframe])
  useEffect(() => {
    if (pane.symbol) replayEngine.requestChartViewSymbol(pane.id, pane.symbol)
  }, [pane.id, pane.symbol])
  useEffect(() => { replayEngine.updateChartViewSettings(pane.id, display) }, [pane.id, display])

  // Runs after every commit (no deps), synchronously right after the DOM
  // has resized — e.g. the same render that moves a split's ratio while
  // dragging. syncContainerSize() no-ops when the size is unchanged, so
  // this stays cheap on renders that have nothing to do with layout.
  useLayoutEffect(() => { adapterRef.current?.syncContainerSize() })

  const activate = (): void => {
    if (active) return
    replayEngine.activateChartView(pane.id)
    onActivate()
  }

  const previewAllSettings = (settings: ChartPaneSettings): void => {
    adapterRef.current?.applyAppearance(displaySettings(settings, theme).appearance)
    adapterRef.current?.setDisplayTimezone(settings.timezone)
  }

  const showActions = (trigger: HTMLElement, x: number, y: number): void => {
    activate()
    const rect = trigger.getBoundingClientRect()
    const hit = adapterRef.current?.contextAt?.(x - rect.left, y - rect.top)
    setContextMenu({ trigger, x, y, hit, symbol: paneSymbol, sessionId: replay.sessionId })
  }
  const openContextMenu = (event: MouseEvent<HTMLElement>) => {
    const host = hostRef.current
    if (!host || event.defaultPrevented || (event.target !== event.currentTarget && !host.contains(event.target as Node))) return
    const { x, y } = menuAnchor(event)
    showActions(host, x, y)
  }
  const hasSecondsData = Boolean(paneSymbolMeta?.ranges?.['5s'])
  const pinned = visiblePins(timeframePreferences, hasSecondsData)
  const timeframes = sortTimeframes([...new Set([...pinned, pane.timeframe])])
  return (
    <section
      onPointerDownCapture={activate}
      onClickCapture={(event) => {
        if (event.altKey && !(event.target instanceof Element && event.target.closest('button, input, select, textarea, [role="dialog"], [role="menu"]'))) {
          event.preventDefault()
          onToggleMaximize()
        }
      }}
      onDoubleClick={(event) => {
        const target = event.target as Element
        if (event.altKey || event.defaultPrevented || target.closest('button, input, select, textarea, [role="dialog"], [role="menu"]')) return
        if (removable) { onToggleMaximize(); return }
        if (detached || challengeRoute || !target.closest('[data-chart-host]')) return
        const snapshot = replayEngine.getSnapshot()
        if (!snapshot.activeDrawingTool && !snapshot.selectedDrawing) window.dispatchEvent(new Event('mr:focus'))
      }}
      onContextMenu={openContextMenu}
      className="chart-tile relative h-full min-h-0 min-w-0 overflow-hidden bg-chart ring-1 ring-inset ring-line"
      data-active-chart={active}
      data-chart-capture-root
      style={{ backgroundColor: display.appearance.backgroundColor }}
      aria-label={`${pane.timeframe} market chart${active ? ', active' : ''}`}
    >
      <div
        ref={hostRef}
        data-chart-host={pane.id}
        onKeyDown={event => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          event.preventDefault()
          event.stopPropagation()
          const rect = event.currentTarget.getBoundingClientRect()
          showActions(event.currentTarget, rect.left + rect.width / 2, rect.top + rect.height / 2)
        }}
        tabIndex={0}
        aria-label={`${paneSymbol || 'Market'} ${pane.timeframe} interactive chart`}
        className="absolute inset-0 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-active"
      />
      {active && removable ? (
        <div data-active-chart-outline aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 border border-active/80">
          <span className="absolute left-0 top-0 size-4 border-l-2 border-t-2 border-active" />
          <span className="absolute bottom-0 right-0 size-4 border-b-2 border-r-2 border-active" />
        </div>
      ) : null}
      <div className="chart-hud" style={{ color: display.appearance.textColor, ['--pane-background' as string]: display.appearance.backgroundColor }}>
        <div className="chart-header">
          <div className="chart-identity" data-single={compact && !removable && !detached}>
            <div ref={identityMenuRef} className="pointer-events-auto relative shrink-0">
              <button ref={identityTrigger} type="button" onClick={() => setIdentityOpen((open) => !open)} aria-label={`${paneSymbol || 'No symbol'} ${pane.timeframe} chart symbol and timeframe`} aria-expanded={identityOpen} aria-haspopup="dialog" className="chart-identity-trigger flex h-7 items-center gap-1.5 rounded-control px-1 text-inherit">
                <strong className="text-base leading-none font-semibold tracking-tight">{paneSymbol || '—'}</strong>
                <span aria-hidden="true" className="size-0.5 rounded-full bg-current opacity-50" />
                <span className="font-sans text-ui-control leading-none font-semibold tabular-nums">{intervalLabel(pane.timeframe)}</span>
              </button>
              {identityOpen ? (
                <div role="dialog" aria-label="Chart symbol and timeframe" className="chart-identity-picker absolute left-0 top-full z-50 mt-1 rounded-panel border border-line-strong bg-surface-1 p-1 text-ui-meta text-muted shadow-overlay">
                  <label>
                    <span>Symbol</span>
                    <span aria-hidden="true" className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <strong>{paneSymbol || '—'}</strong>
                      {paneSymbolMeta?.name && <span>{paneSymbolMeta.name}</span>}
                    </span>
                    <select aria-label="Chart symbol" disabled={replay.symbols.length === 0} value={paneSymbol} onChange={event => {
                      const symbol = event.currentTarget.value
                      onSymbolChange(symbol)
                      replayEngine.requestChartViewSymbol(pane.id, symbol)
                    }}>
                      {replay.symbols.map(symbol => <option key={symbol.symbol} value={symbol.symbol}>{symbol.symbol} — {symbol.name}</option>)}
                    </select>
                  </label>
                  <label>
                    <span>Interval</span>
                    <strong aria-hidden="true" className="tabular-nums">{intervalLabel(pane.timeframe)}</strong>
                    <select aria-label="Chart timeframe" value={pane.timeframe} onChange={event => {
                      onTimeframeChange(event.currentTarget.value as Timeframe)
                      setIdentityOpen(false)
                      identityTrigger.current?.focus()
                    }}>
                      {timeframes.map(timeframe => <option key={timeframe} value={timeframe}>{intervalLabel(timeframe)}</option>)}
                    </select>
                  </label>
                </div>
              ) : null}
            </div>
            <IndicatorLegendToggle compact={compact} viewId={pane.id} open={legendOpen} onToggle={() => {
              setLegendPreference(legendOpen ? 'closed' : 'open')
              preferenceStorage.setItem(legendKey, legendOpen ? 'closed' : 'open')
            }} />
          </div>
          <OhlcLegend compact={compact} store={hoverStore} precision={paneSymbolMeta?.priceDecimals ?? replay.priceDecimals} textColor={display.appearance.textColor} timezone={pane.settings.timezone} seconds={parseTimeframe(pane.timeframe)?.unit === 's'} />
          <ChartActions timeframe={pane.timeframe} split={removable} maximized={maximized} detached={detached} onMaximize={onToggleMaximize} onSettings={() => setSettingsOpen(true)} onRemove={onRemove} onPopOut={onPopOut} />
        </div>
        {volumeTop !== undefined && <VolumeLegend store={hoverStore} top={volumeTop} />}
        {legendOpen && <IndicatorLegend viewId={pane.id} paneTops={paneTops} hoverStore={hoverStore} textColor={display.appearance.textColor} />}
      </div>
      {awaitingEnd && <div role="status" className="pointer-events-none absolute bottom-8 left-2 z-20 rounded-control bg-surface-1/95 px-2 py-1 text-xs text-ink">Choose end point · Esc to cancel</div>}
      {active && replay.replayMode === 'selecting' ? (
        <div aria-hidden="true" className="chart-select-hint pointer-events-none absolute left-1/2 top-11 z-30 flex -translate-x-1/2 items-center gap-2 rounded-control border border-active/50 bg-surface-2/95 px-3 py-2 text-ui-body font-medium text-ink shadow-overlay">
          <MousePointer2 size={14} className="text-active-bright" />
          <span>Click a candle to start replay</span>
          <kbd className="hidden rounded-[3px] border border-line-strong bg-surface-3 px-1.5 py-0.5 font-mono text-ui-meta text-muted sm:inline">←/→ + Enter</kbd>
        </div>
      ) : null}
      {replay.status === 'loading' || replay.status === 'idle' ? <div className="absolute inset-0 z-20 grid place-items-center bg-chart/90 text-ui-body text-muted"><span className="flex items-center gap-2"><LoaderCircle className="animate-spin text-active-bright" size={16} />Loading market data…</span></div> : null}
      {replay.status === 'error' ? <div className="absolute inset-0 z-20 grid place-items-center bg-chart/95 p-4"><div className="max-w-sm text-ui-body text-muted"><strong className="mb-2 flex items-center gap-2 text-ink"><AlertTriangle size={16} className="text-loss-bright" />Data could not be loaded</strong>{replay.error}</div></div> : null}
      {settingsOpen ? <ChartSettingsDialog value={pane.settings} onPreview={previewAllSettings} onCancel={() => { previewAllSettings(pane.settings); setSettingsOpen(false) }} onApply={(settings) => { onSettingsChange(settings); replayEngine.updateChartViewSettings(pane.id, displaySettings(settings, theme)); setSettingsOpen(false) }} /> : null}
      <ChartMenu key={JSON.stringify([paneSymbol, replay.sessionId])} paneId={pane.id} symbol={paneSymbolMeta}
        target={active && paneSymbol === contextMenu?.symbol && replay.sessionId === contextMenu?.sessionId ? contextMenu : null}
        close={() => setContextMenu(null)} />
    </section>
  )
}
