import { ChevronDown, ChevronRight, Copy, Ellipsis, Eye, EyeOff, LoaderCircle, Settings2, X } from 'lucide-react'
import { ActionMenu } from '../ui/ActionMenu'
import { menuAnchor, type MenuAnchor } from '../ui/menu-navigation'
import { challengeRoute } from '../../research/challenge-guard'
import { useRef, useState, useSyncExternalStore, type ReactElement } from 'react'
import { useStore } from 'zustand'
import { useUiStore } from '../../store/ui-store'
import { indicatorReadouts } from '../../replay/indicator-readouts'
import { textSizePercent } from '../../replay/indicator-input-settings'
import { HoverBarStore } from '../../replay/hover-bar-store'
import { plotLegendAt, singlePlotValue } from '../../replay/plot-legend'
import { viewportNotesFor } from '../../replay/viewport-notes'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { IndicatorSettingsDialog } from './IndicatorSettingsDialog'
import { useIndicatorCatalog } from './use-indicator-catalog'
import './indicator-controls.css'
import { studyParameters } from './indicator-parameters'

export function IndicatorLegendToggle({ open, onToggle, viewId, compact }: { compact?: boolean; open: boolean; onToggle: () => void; viewId?: string }) {
  const indicators = useReplaySelector(snapshot => viewId && snapshot.indicatorsByView ? snapshot.indicatorsByView[viewId] : snapshot.indicators)
  if (!indicators?.length) return null
  return <button className="tv-study-toggle" type="button" aria-label="Show / hide the indicator list" title="Show / hide the indicator list" aria-expanded={open} onClick={onToggle}>
    {compact && <span>{indicators[0].scriptId}{indicators.length > 1 && ' +' + (indicators.length - 1)}</span>}
    {open ? <ChevronDown size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />}
  </button>
}

interface IndicatorLegendProps {
  /** Same value as the chart's "Price & time text" appearance setting
   * (ChartAppearanceSettings.textColor), so an active indicator's name
   * matches the price/time axis labels instead of a fixed Tailwind shade. */
  textColor: string
  viewId: string
  paneTops?: ReadonlyMap<string, number>
  hoverStore?: HoverBarStore
}

const noHover = new HoverBarStore()

export function IndicatorLegend({ textColor, viewId, paneTops, hoverStore = noHover }: IndicatorLegendProps): ReactElement | null {
  const hoverTime = useSyncExternalStore(hoverStore.subscribe, () => {
    const bar = hoverStore.getSnapshot()
    return bar?.hovered ? bar.time : null
  })
  const blind = useUiStore((s) => s.blindReplay)
  const viewportNotes = useStore(viewportNotesFor(hoverStore), state => state)
  const readouts = useStore(indicatorReadouts, state => state.get(viewId))
  const state = useReplaySelector(snapshot => ({ indicators: snapshot.indicatorsByView ? snapshot.indicatorsByView[viewId] : snapshot.indicators, loading: snapshot.indicatorLoading, hidden: snapshot.indicatorsHidden }))
  const catalog = useIndicatorCatalog(Boolean(state.indicators?.length))
  const [settingsId, setSettingsId] = useState<string | null>(null)
  const [menu, setMenu] = useState<(MenuAnchor & { id: string }) | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const indicators = state.indicators ?? []
  if (indicators.length === 0) return null
  const target = menu && indicators.find(item => item.id === menu.id)
  const settingsIndicator = indicators.find((indicator) => indicator.id === settingsId)
  const settingsDescriptor = catalog.descriptors.find((item) => item.id === settingsIndicator?.scriptId)

  return (
    <div ref={root} className="tv-study-legend" aria-label="Active indicators">
      {indicators.map((indicator) => {
        const descriptor = catalog.descriptors.find(item => item.id === indicator.scriptId)
        const args = !blind && descriptor ? studyParameters(descriptor, indicator.inputs).join(' ') : ''
        const readout = indicator.visible ? readouts?.get(indicator.id) : undefined
        const value = hoverTime !== null && readout?.plotLegend && readout.plots
          ? plotLegendAt(readout.plotLegend, readout.plots, hoverTime) : readout?.legend
        const note = !blind && indicator.visible ? viewportNotes.get(indicator.id) : undefined
        const shortName = indicator.scriptId === 'EMA' || indicator.scriptId === 'RSI' ? indicator.scriptId : undefined
        // A multi-line template keeps its series labels so each value is identifiable.
        const single = shortName && value?.match(/^[^:]+:\s*(-?\d+(?:\.\d+)?)$/)
        const raw = single && readout?.plotLegend?.fields.length === 1 && readout.plots
          ? singlePlotValue(readout.plots, hoverTime) : undefined
        const displayValue = single ? (raw ?? Number(single[1])).toFixed(2) : blind ? undefined : value
        const top = paneTops?.get(indicator.id)
        const swatch = readout?.plots?.[0]?.color
        const legend = note && displayValue ? `${note} · ${displayValue}` : note || displayValue
        return (
          <div key={indicator.id} className="tv-study-row" data-subpane={top === undefined ? undefined : true} style={{ fontSize: textSizePercent(indicator.inputs) + '%',
            position: top === undefined ? undefined : 'absolute',
            top: top === undefined ? undefined : `calc(var(--chart-header-space, 0px) + ${top}px)`, left: 0 }}
            tabIndex={challengeRoute ? undefined : 0} aria-haspopup={challengeRoute ? undefined : 'menu'}
            onContextMenu={event => {
              if (!challengeRoute) setMenu({ ...menuAnchor(event), id: indicator.id })
            }}
            onKeyDown={event => {
              if (challengeRoute || (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey))) return
              event.preventDefault()
              event.stopPropagation()
              const trigger = event.currentTarget
              const rect = trigger.getBoundingClientRect()
              setMenu({ trigger, x: rect.left, y: rect.bottom, id: indicator.id })
            }}>
            {swatch && <span aria-hidden="true" className="tv-study-series-color" style={{ backgroundColor: swatch }} />}
            <span className={indicator.visible ? 'tv-study-name' : 'tv-study-name text-dim line-through'} style={indicator.visible ? { color: textColor } : undefined} title={blind ? undefined : indicator.name}>{shortName ?? (blind ? indicator.scriptId : indicator.name)}{args && ' ' + args}</span>
            <span title={legend || undefined} className="tv-study-value">{legend && <><span aria-hidden="true">· </span>{legend}</>}</span>
            {!blind && readout?.alert ? <span key={readout.alert.time} role="status">{readout.alert.message}</span> : null}
            {state.loading && indicator.visible ? <LoaderCircle size={20} aria-label={(blind ? indicator.scriptId : indicator.name) + ' loading'} className="animate-spin motion-reduce:animate-none" /> : null}
            {!challengeRoute && <button type="button" className="tv-study-more" aria-label="Indicator actions"
              aria-haspopup="menu" aria-expanded={indicator.id === target?.id} onClick={event => {
                const trigger = event.currentTarget
                const rect = trigger.getBoundingClientRect()
                setMenu({ trigger, x: rect.left, y: rect.bottom, id: indicator.id })
              }}><Ellipsis size={17} aria-hidden="true" /></button>}
            <span className="tv-study-actions">
              <button type="button" disabled={state.hidden} onClick={() => replayEngine.setIndicatorVisibility(indicator.id, !indicator.visible, viewId)} title="Hide / show" aria-label={(indicator.visible ? 'Hide ' : 'Show ') + (blind ? indicator.scriptId : indicator.name)}>{indicator.visible ? <Eye size={20} aria-hidden="true" /> : <EyeOff size={20} aria-hidden="true" />}</button>
              <button type="button" disabled={!descriptor} onClick={() => setSettingsId(indicator.id)} title="Settings" aria-label={'Settings for ' + (blind ? indicator.scriptId : indicator.name)}><Settings2 size={20} aria-hidden="true" /></button>
              <button type="button" onClick={() => replayEngine.removeIndicator(indicator.id, viewId)} title="Remove" aria-label={'Remove ' + (blind ? indicator.scriptId : indicator.name)}><X size={20} aria-hidden="true" /></button>
            </span>
          </div>
        )
      })}
      {menu && target && <ActionMenu label="Indicator actions" anchor={menu} close={() => setMenu(null)}>
        <p className="border-b border-line px-3 py-2 text-ui-table font-medium text-muted [overflow-wrap:anywhere]">{blind ? target.scriptId : target.name}</p>
        <button type="button" role="menuitem" disabled={!catalog.descriptors.some(item => item.id === target.scriptId)} onClick={() => setSettingsId(target.id)}><Settings2 size={16} />Settings</button>
        <button type="button" role="menuitem" disabled={state.hidden || blind} onClick={() => replayEngine.duplicateIndicator(target.id, viewId)}><Copy size={16} />Duplicate indicator</button>
        <button type="button" role="menuitem" disabled={state.hidden} onClick={() => replayEngine.setIndicatorVisibility(target.id, !target.visible, viewId)}>{target.visible ? <><EyeOff size={16} />Hide indicator</> : <><Eye size={16} />Show indicator</>}</button>
        <button type="button" role="menuitem" className="text-loss-bright" onClick={() => replayEngine.removeIndicator(target.id, viewId)}><X size={16} />Remove indicator</button>
      </ActionMenu>}
      {settingsIndicator && settingsDescriptor ? <IndicatorSettingsDialog key={settingsIndicator.id} indicator={settingsIndicator} descriptor={settingsDescriptor} portalTarget={root.current?.ownerDocument.body} onApply={inputs => replayEngine.updateIndicatorInputs(settingsIndicator.id, inputs, viewId)} onVisibility={state.hidden ? undefined : visible => replayEngine.setIndicatorVisibility(settingsIndicator.id, visible, viewId)} onClose={() => setSettingsId(null)} /> : null}
    </div>
  )
}
