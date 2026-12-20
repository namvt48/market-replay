import { Check, ChevronDown, Pencil, Trash2, X } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement, type RefObject } from 'react'
import {
  type DrawingAppearance,
  type DrawingAppearancePatch,
  type DrawingBorderStyle,
  type DrawingCoordinate,
  type PositionRiskMode,
  type PositionStatKey,
} from '../../replay/drawing-appearance'
import { priceTicks, validCoordinates, validPosition } from '../../replay/drawing-coordinates'
import { defaultDrawingTemplateAppearance, type DrawingTemplate } from '../../replay/drawing-templates'
import { DrawingCoordinatesPanel, DrawingVisibilityPanel } from './DrawingPropertySharedPanels'
import { useDrawingCancel } from './useDrawingCancel'
import { DrawingColorPalette, DrawingPropertyPopover, LineControls } from './DrawingPropertyPopover'

interface PositionDrawingInspectorProps {
  drawing: DrawingAppearance
  templates: DrawingTemplate[]
  templateError: string | null
  onChange: (patch: DrawingAppearancePatch) => void
  onDeleteTemplate: (id: string) => void
  onClose: () => void
}

interface InspectorDragState {
  pointerId: number
  pointerX: number
  pointerY: number
  originX: number
  originY: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

interface LineAppearanceButtonProps {
  buttonRef: RefObject<HTMLButtonElement | null>
  color: string
  style: DrawingBorderStyle
  width: number
  expanded: boolean
  onClick: () => void
}

interface ColorSwatchProps {
  buttonRef: RefObject<HTMLButtonElement | null>
  label: string
  color: string
  opacity: number
  expanded: boolean
  onClick: () => void
}

type PositionTab = 'style' | 'text' | 'coordinates' | 'visibility'
type PositionMenu = 'line' | 'stop' | 'target' | 'text' | 'stats' | 'template' | null

const TABS: readonly { id: PositionTab; label: string }[] = [
  { id: 'style', label: 'Style' },
  { id: 'text', label: 'Text' },
  { id: 'coordinates', label: 'Coordinates' },
  { id: 'visibility', label: 'Visibility' },
]

const POSITION_STAT_OPTIONS: readonly { key: PositionStatKey; label: string }[] = [
  { key: 'tp-price-offset', label: 'TP price offset' },
  { key: 'tp-percent-offset', label: 'TP percent offset' },
  { key: 'tp-tick-offset', label: 'TP tick offset' },
  { key: 'tp-amount', label: 'TP amount' },
  { key: 'tp-pl', label: 'TP PL' },
  { key: 'open-closed-pl', label: 'Open/closed PL' },
  { key: 'qty', label: 'Qty' },
  { key: 'risk-reward-ratio', label: 'Risk/reward ratio' },
  { key: 'sl-price-offset', label: 'SL price offset' },
  { key: 'sl-percent-offset', label: 'SL percent offset' },
  { key: 'sl-tick-offset', label: 'SL tick offset' },
  { key: 'sl-amount', label: 'SL amount' },
  { key: 'sl-pl', label: 'SL PL' },
]

const PANEL_INPUT = 'field-input disabled:cursor-not-allowed disabled:text-dim'
const CHECKBOX = 'size-4.5 shrink-0 accent-active'

function parseRiskMode(value: string): PositionRiskMode {
  return value === 'cash' ? 'cash' : 'percent'
}

function linePreview(style: DrawingBorderStyle, width = 1): ReactElement {
  return <span aria-hidden="true" className={`block w-8 border-current ${style === 'dashed' ? 'border-dashed' : style === 'dotted' ? 'border-dotted' : 'border-solid'}`} style={{ borderTopWidth: width }} />
}

function LineAppearanceButton({ buttonRef, color, style, width, expanded, onClick }: LineAppearanceButtonProps): ReactElement {
  return (
    <button ref={buttonRef} type="button" aria-label="Position lines appearance" aria-expanded={expanded} onClick={onClick} className="flex h-(--ui-input) w-[4.75rem] items-center gap-2 rounded-control border border-line-strong bg-surface-0 px-1 outline-none hover:border-dim hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-active">
      <span aria-hidden="true" className="size-6 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} />
      <span className="min-w-0" style={{ color }}>{linePreview(style, width)}</span>
    </button>
  )
}

function ColorSwatch({ buttonRef, label, color, opacity, expanded, onClick }: ColorSwatchProps): ReactElement {
  return (
    <button ref={buttonRef} type="button" aria-label={label} aria-expanded={expanded} onClick={onClick} className="relative grid size-(--ui-icon) place-items-center overflow-hidden rounded-control border border-line-strong outline-none focus-visible:ring-2 focus-visible:ring-active" style={{ backgroundImage: 'conic-gradient(#303030 25%, #202020 0 50%, #303030 0 75%, #202020 0)', backgroundSize: '8px 8px' }}>
      <span aria-hidden="true" className="absolute inset-1 rounded-[2px]" style={{ backgroundColor: color, opacity }} />
    </button>
  )
}

function fieldCoordinates(drawing: DrawingAppearance): [DrawingCoordinate, DrawingCoordinate, DrawingCoordinate] {
  const coordinates = drawing.coordinates ?? []
  const fallback = { price: 0, bar: 0 }
  return [coordinates[0] ?? fallback, coordinates[1] ?? fallback, coordinates[2] ?? fallback]
}

function coordinateError(drawing: DrawingAppearance): string | null {
  const coordinates = drawing.coordinates ?? []
  if (coordinates.length !== 3 || !coordinates.every(({ price }) => Number.isFinite(price))) {
    return 'Enter an entry, stop and target price.'
  }
  if (!validCoordinates(drawing)) {
    return 'Enter a whole bar number starting at 0.'
  }
  const tick = drawing.positionTickSize ?? 0.25
  if (validPosition(drawing.type, coordinates, tick)) return null
  const [entry, stop, target] = coordinates
  const long = drawing.type === 'long-position'
  if (long ? stop.price >= entry.price : stop.price <= entry.price) {
    return `Stop price must be ${long ? 'below' : 'above'} entry.`
  }
  if (long ? target.price <= entry.price : target.price >= entry.price) {
    return `Target price must be ${long ? 'above' : 'below'} entry.`
  }
  return 'Entry, stop and target prices must match the tick size.'
}

function sizingError(drawing: DrawingAppearance): string | null {
  if (!(drawing.positionAccountSize >= 0)) return 'Account size must be zero or greater.'
  if (!(drawing.positionLotSize >= 0.000001)) return 'Lot size must be at least 0.000001.'
  if (!(drawing.positionRisk >= 0)) return 'Risk must be zero or greater.'
  if (!(drawing.positionLeverage >= 0)) return 'Leverage must be zero or greater.'
  return null
}

function numericValue(value: number): number | '' {
  return Number.isFinite(value) ? value : ''
}


export function PositionDrawingInspector({ drawing, templates, templateError, onChange, onDeleteTemplate, onClose }: PositionDrawingInspectorProps): ReactElement {
  const [draft, setDraft] = useState<DrawingAppearance>(drawing)
  const [activeTab, setActiveTab] = useState<PositionTab>('style')
  const [openMenu, setOpenMenu] = useState<PositionMenu>(null)
  const [dragging, setDragging] = useState<boolean>(false)
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const dragRef = useRef<InspectorDragState | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const lineAnchorRef = useRef<HTMLButtonElement>(null)
  const stopAnchorRef = useRef<HTMLButtonElement>(null)
  const targetAnchorRef = useRef<HTMLButtonElement>(null)
  const textAnchorRef = useRef<HTMLButtonElement>(null)
  const statsAnchorRef = useRef<HTMLButtonElement>(null)
  const tabsId = useId()
  const [preview, setPreview] = useState<DrawingAppearance>(drawing)
  const [repairing] = useState(() => coordinateError(drawing) !== null)
  const [invalidTicks, setInvalidTicks] = useState<Partial<Record<1 | 2, string>>>({})
  const cancel = useDrawingCancel(drawing, preview, onChange, onClose)
  const matchingTemplates = templates.filter((template) => template.toolType === drawing.type)
  const isLong = drawing.type !== 'short-position'
  const title = isLong ? 'Long Position' : 'Short Position'
  const [entryCoordinate, stopCoordinate, targetCoordinate] = fieldCoordinates(draft)
  const tickSize = draft.positionTickSize ?? 0.25
  const entryTicks = priceTicks(entryCoordinate.price, tickSize)
  const tickValue = (index: 1 | 2): number | string => {
    const price = index === 1 ? stopCoordinate.price : targetCoordinate.price
    if (!Number.isFinite(price)) return invalidTicks[index] ?? ''
    const level = priceTicks(price, tickSize)
    if (level === null || entryTicks === null) return ''
    return (level - entryTicks) * (isLong === (index === 2) ? 1 : -1)
  }
  const error = invalidTicks[1] !== undefined || invalidTicks[2] !== undefined ? 'Ticks must be a positive whole number.'
    : coordinateError(draft) ?? sizingError(draft)
  const positionKey = `${position.x}:${position.y}`
  const selectedStatLabels = POSITION_STAT_OPTIONS.filter((option) => draft.positionStats.includes(option.key)).map((option) => option.label)
  const statsSummary = selectedStatLabels.length === 0 ? 'None' : `${selectedStatLabels[0]}${selectedStatLabels.length > 1 ? ', …' : ''}`

  const pending = useRef<DrawingAppearancePatch>({})
  const updateDraft = (patch: DrawingAppearancePatch): void => {
    const next = { ...draft, ...patch }
    if (patch.coordinates && (invalidTicks[1] !== undefined || invalidTicks[2] !== undefined)) {
      setInvalidTicks((current) => ({
        1: Number.isFinite(next.coordinates?.[1]?.price) ? undefined : current[1],
        2: Number.isFinite(next.coordinates?.[2]?.price) ? undefined : current[2],
      }))
    }
    setDraft(next)
    const change = { ...pending.current, ...patch }
    // Cancel không thể khôi phục bộ giá cũ không hợp lệ qua bộ kiểm tra của biểu đồ.
    if (repairing || coordinateError(next) || sizingError(next)) {
      pending.current = change
      return
    }
    pending.current = {}
    setPreview(next)
    onChange(change)
  }

  const apply = (): void => {
    if (error) return
    if (repairing) onChange(pending.current)
    onClose()
  }

  const updateCoordinate = (index: number, price: number): void => {
    const coordinates = fieldCoordinates(draft).map((coordinate, i) => i === index ? { ...coordinate, price } : coordinate)
    updateDraft({ coordinates })
  }

  const updateTicks = (index: 1 | 2, value: string): void => {
    const ticks = Number(value)
    if (entryTicks === null) return
    const level = entryTicks + (isLong === (index === 2) ? ticks : -ticks)
    if (!Number.isSafeInteger(ticks) || ticks <= 0 || !Number.isSafeInteger(level)) {
      setInvalidTicks((current) => ({ ...current, [index]: value }))
      updateCoordinate(index, Number.NaN)
      return
    }
    const price = level * tickSize
    const rounded = Number(price.toFixed(draft.positionPricePrecision ?? 8))
    updateCoordinate(index, priceTicks(rounded, tickSize) === level ? rounded : price)
  }

  const toggleStat = (key: PositionStatKey): void => {
    const selected = new Set(draft.positionStats)
    if (selected.has(key)) selected.delete(key)
    else selected.add(key)
    updateDraft({ positionStats: POSITION_STAT_OPTIONS.map((option) => option.key).filter((option) => selected.has(option)) })
  }

  const applyTemplate = (template?: DrawingTemplate): void => {
    const appearance = template?.appearance ?? defaultDrawingTemplateAppearance(drawing)
    updateDraft(structuredClone(appearance))
    setOpenMenu(null)
  }

  const startDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || event.isPrimary === false || !dialogRef.current) return
    const rect = dialogRef.current.getBoundingClientRect()
    const boundary = 8
    dragRef.current = {
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      originX: position.x,
      originY: position.y,
      minX: position.x + boundary - rect.left,
      maxX: position.x + window.innerWidth - boundary - rect.right,
      minY: position.y + boundary - rect.top,
      maxY: position.y + window.innerHeight - boundary - rect.bottom,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDragging(true)
    event.preventDefault()
  }

  const moveDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setPosition({
      x: Math.min(Math.max(drag.originX + event.clientX - drag.pointerX, drag.minX), drag.maxX),
      y: Math.min(Math.max(drag.originY + event.clientY - drag.pointerY, drag.minY), drag.maxY),
    })
    event.preventDefault()
  }

  const stopDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    setDragging(false)
  }

  const moveWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const distance = event.shiftKey ? 10 : 1
    const delta = event.key === 'ArrowLeft' ? [-distance, 0] : event.key === 'ArrowRight' ? [distance, 0] : event.key === 'ArrowUp' ? [0, -distance] : event.key === 'ArrowDown' ? [0, distance] : null
    if (!delta) return
    event.preventDefault()
    setPosition((current) => ({ x: current.x + delta[0], y: current.y + delta[1] }))
  }

  const moveTabFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    const currentIndex = buttons.indexOf(event.target as HTMLButtonElement)
    if (currentIndex < 0) return
    event.preventDefault()
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
    const next = TABS[nextIndex]
    if (!next) return
    setActiveTab(next.id)
    setOpenMenu(null)
    buttons[nextIndex]?.focus()
  }

  return (
    <section ref={dialogRef} data-drawing-inspector="" role="dialog" aria-modal="false" aria-label={`Edit ${drawing.type} drawing`} style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }} onKeyDown={(event) => { if (event.key !== 'Escape') return; if (openMenu) setOpenMenu(null); else cancel() }} className={`flex h-auto w-full max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-panel border border-line-strong bg-surface-1 text-ink shadow-overlay transition-[width] duration-100 motion-reduce:transition-none sm:max-h-[min(47rem,calc(100dvh-1rem))] ${activeTab === 'coordinates' || activeTab === 'visibility' ? 'sm:w-[28.5rem]' : 'sm:w-[26rem]'}`}>
      <header className="flex h-(--ui-panel) shrink-0 items-center justify-between px-4">
        <button type="button" aria-label="Move drawing properties" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag} onKeyDown={moveWithKeyboard} className={`flex h-full min-w-0 flex-1 touch-none items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-active ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}><span className="truncate text-ui-section font-semibold leading-6">{title}</span><Pencil size={20} strokeWidth={1.5} /></button>
        <button type="button" onClick={cancel} className="grid size-(--ui-icon) place-items-center rounded-control text-muted hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-active" aria-label="Close drawing properties"><X size={20} strokeWidth={1.35} /></button>
      </header>

      <div role="tablist" aria-label="Drawing property sections" onKeyDown={moveTabFocus} className="drawing-property-tabs">
        {TABS.map((tab) => <button key={tab.id} id={`${tabsId}-${tab.id}-tab`} type="button" role="tab" autoFocus={activeTab === tab.id} aria-selected={activeTab === tab.id} aria-controls={`${tabsId}-panel`} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => { setActiveTab(tab.id); setOpenMenu(null) }} className="drawing-property-tab">{tab.label}</button>)}
      </div>

      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${activeTab}-tab`} className="min-h-0 basis-[22rem] grow overflow-y-auto px-4 py-4 [scrollbar-width:thin]">
        {activeTab === 'style' ? <div className="space-y-4">
          {(['positionAccountSize', 'positionLotSize'] as const).map((key) => {
            const label = key === 'positionAccountSize' ? 'Account size' : 'Lot size'
            return (
              <label key={key} className="grid grid-cols-[5.75rem_6.25rem] items-center gap-4 text-ui-control">
                <span>{label}</span>
                <input aria-label={`Position ${label.toLowerCase()}`} type="number" min={key === 'positionLotSize' ? 0.000001 : 0} step="any" value={numericValue(draft[key])} onChange={(event) => updateDraft({ [key]: event.currentTarget.valueAsNumber })} className={PANEL_INPUT} />
              </label>
            )
          })}
          <div className="grid grid-cols-[5.75rem_1fr] items-center gap-4 text-ui-control"><label htmlFor={`${tabsId}-risk`}>Risk</label><div className="flex gap-2"><input id={`${tabsId}-risk`} aria-label="Position risk" type="number" min="0" step="any" value={numericValue(draft.positionRisk)} onChange={(event) => updateDraft({ positionRisk: event.currentTarget.valueAsNumber })} className={`${PANEL_INPUT} w-[6.25rem]`} /><select aria-label="Position risk mode" value={draft.positionRiskMode} onChange={(event) => updateDraft({ positionRiskMode: parseRiskMode(event.target.value) })} className={`${PANEL_INPUT} w-[6.25rem]`}><option value="percent">%</option><option value="cash">Cash</option></select></div></div>
          <label className="grid grid-cols-[5.75rem_minmax(0,1fr)] items-center gap-4 text-ui-control">
            <span>Entry price</span>
            <input aria-label="Position entry price" type="number" step={tickSize} value={numericValue(entryCoordinate.price)} onChange={(event) => updateCoordinate(0, event.currentTarget.valueAsNumber)} className={PANEL_INPUT} />
          </label>
          <label className="grid grid-cols-[5.75rem_6.25rem] items-center gap-4 text-ui-control"><span>Leverage</span><input aria-label="Position leverage" type="number" min="0" step="any" value={numericValue(draft.positionLeverage)} onChange={(event) => updateDraft({ positionLeverage: event.currentTarget.valueAsNumber })} className={PANEL_INPUT} /></label>

          {([2, 1] as const).map((index) => {
            const name = index === 2 ? 'profit' : 'stop'
            const coordinate = index === 2 ? targetCoordinate : stopCoordinate
            return (
              <div key={name} className="space-y-3 pt-2">
                <p className="text-ui-meta text-muted">{index === 2 ? 'PROFIT LEVEL' : 'STOP LEVEL'}</p>
                <label className="grid grid-cols-[5.75rem_6.25rem] items-center gap-4 text-ui-control">
                  <span>Ticks</span>
                  <input aria-label={`Position ${name} ticks`} type="number" min="1" step="1" disabled={entryTicks === null} value={tickValue(index)} onChange={(event) => updateTicks(index, event.currentTarget.value)} className={PANEL_INPUT} />
                </label>
                <label className="grid grid-cols-[5.75rem_minmax(0,1fr)] items-center gap-4 text-ui-control">
                  <span>Price</span>
                  <input aria-label={`Position ${name} price`} type="number" step={tickSize} value={numericValue(coordinate.price)} onChange={(event) => updateCoordinate(index, event.currentTarget.valueAsNumber)} className={PANEL_INPUT} />
                </label>
              </div>
            )
          })}

          <label className="grid grid-cols-[5.75rem_6.25rem] items-center gap-4 pt-3 text-ui-control"><span>QTY precision</span><select aria-label="Position quantity precision" value={draft.positionQtyPrecision} onChange={(event) => updateDraft({ positionQtyPrecision: event.target.value === 'default' ? 'default' : Number(event.target.value) })} className={PANEL_INPUT}><option value="default">Default</option>{Array.from({ length: 9 }, (_, index) => <option key={index} value={index}>{index}</option>)}</select></label>
          <p className="pt-2 text-ui-meta text-muted">APPEARANCE</p>
          <div className="grid grid-cols-[5rem_1fr] items-center gap-4"><span className="text-ui-control">Lines</span><LineAppearanceButton buttonRef={lineAnchorRef} color={draft.strokeColor} style={draft.borderStyle} width={draft.lineWidth} expanded={openMenu === 'line'} onClick={() => setOpenMenu((current) => current === 'line' ? null : 'line')} />{openMenu === 'line' ? <DrawingColorPalette anchorRef={lineAnchorRef} ariaLabel="Position lines color palette" color={draft.strokeColor} opacity={draft.strokeOpacity} opacityLabel="Position lines opacity" positionKey={positionKey} onColor={(strokeColor) => updateDraft({ strokeColor })} onOpacity={(strokeOpacity) => updateDraft({ strokeOpacity })}><LineControls label="position line" width={draft.lineWidth} style={draft.borderStyle} onWidth={lineWidth => updateDraft({ lineWidth })} onStyle={borderStyle => updateDraft({ borderStyle })} /></DrawingColorPalette> : null}</div>
          <div className="grid grid-cols-[5rem_1fr] items-center gap-4"><span className="text-ui-control">Stop color</span><ColorSwatch buttonRef={stopAnchorRef} label="Position stop color" color={draft.positionStopColor} opacity={draft.positionStopOpacity} expanded={openMenu === 'stop'} onClick={() => setOpenMenu((current) => current === 'stop' ? null : 'stop')} />{openMenu === 'stop' ? <DrawingColorPalette anchorRef={stopAnchorRef} ariaLabel="Position stop color palette" color={draft.positionStopColor} opacity={draft.positionStopOpacity} opacityLabel="Position stop opacity" positionKey={positionKey} onColor={(positionStopColor) => updateDraft({ positionStopColor })} onOpacity={(positionStopOpacity) => updateDraft({ positionStopOpacity })} /> : null}</div>
          <div className="grid grid-cols-[5rem_1fr] items-center gap-4"><span className="text-ui-control">Target color</span><ColorSwatch buttonRef={targetAnchorRef} label="Position target color" color={draft.positionTargetColor} opacity={draft.positionTargetOpacity} expanded={openMenu === 'target'} onClick={() => setOpenMenu((current) => current === 'target' ? null : 'target')} />{openMenu === 'target' ? <DrawingColorPalette anchorRef={targetAnchorRef} ariaLabel="Position target color palette" color={draft.positionTargetColor} opacity={draft.positionTargetOpacity} opacityLabel="Position target opacity" positionKey={positionKey} onColor={(positionTargetColor) => updateDraft({ positionTargetColor })} onOpacity={(positionTargetOpacity) => updateDraft({ positionTargetOpacity })} /> : null}</div>
        </div> : null}

        {activeTab === 'text' ? <div className="space-y-4">
          <div className="grid grid-cols-[5rem_1fr] items-center gap-4"><span className="text-ui-control">Text</span><div className="flex gap-2"><button ref={textAnchorRef} type="button" aria-label="Position text color" aria-expanded={openMenu === 'text'} onClick={() => setOpenMenu((current) => current === 'text' ? null : 'text')} className="grid size-(--ui-icon) place-items-center rounded-control border border-line-strong bg-surface-0"><span className="size-6 rounded-[3px]" style={{ backgroundColor: draft.textColor }} /></button><select aria-label="Position font size" value={draft.fontSize} onChange={(event) => updateDraft({ fontSize: Number(event.target.value) })} className={`${PANEL_INPUT} w-[6.25rem]`}>{Array.from({ length: 24 }, (_, index) => index + 9).map((size) => <option key={size} value={size}>{size}</option>)}</select>{openMenu === 'text' ? <DrawingColorPalette anchorRef={textAnchorRef} ariaLabel="Position text color palette" color={draft.textColor} opacity={draft.textOpacity} opacityLabel="Position text opacity" positionKey={positionKey} onColor={(textColor) => { updateDraft({ textColor }); setOpenMenu(null) }} onOpacity={(textOpacity) => updateDraft({ textOpacity })} /> : null}</div></div>
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-ui-control"><input type="checkbox" checked={draft.positionPriceLabels} onChange={(event) => updateDraft({ positionPriceLabels: event.target.checked })} className={CHECKBOX} />Price labels</label>
          <p className="pt-1 text-ui-meta text-muted">INFO</p>
          <div className="grid grid-cols-[5rem_1fr] items-center gap-4"><span className="text-ui-control">Stats</span><button ref={statsAnchorRef} type="button" aria-label="Position stats" aria-expanded={openMenu === 'stats'} onClick={() => setOpenMenu((current) => current === 'stats' ? null : 'stats')} className={`${PANEL_INPUT} flex w-[11.25rem] items-center justify-between gap-2 font-sans`}><span className="truncate">{statsSummary}</span><ChevronDown size={20} /></button>{openMenu === 'stats' ? <DrawingPropertyPopover anchorRef={statsAnchorRef} ariaLabel="Position stats options" positionKey={positionKey} className="w-[11.25rem] p-1.5">{POSITION_STAT_OPTIONS.map((option) => <label key={option.key} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-control px-1 text-ui-control hover:bg-surface-3"><input type="checkbox" checked={draft.positionStats.includes(option.key)} onChange={() => toggleStat(option.key)} className={CHECKBOX} />{option.label}</label>)}</DrawingPropertyPopover> : null}</div>
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-ui-control"><input type="checkbox" checked={draft.positionCompactStats} onChange={(event) => updateDraft({ positionCompactStats: event.target.checked })} className={CHECKBOX} />Compact stats mode</label>
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-ui-control"><input type="checkbox" checked={draft.positionAlwaysShowStats} onChange={(event) => updateDraft({ positionAlwaysShowStats: event.target.checked })} className={CHECKBOX} />Always show stats</label>
        </div> : null}

        {activeTab === 'coordinates' ? <DrawingCoordinatesPanel drawing={draft} onChange={updateDraft} /> : null}
        {activeTab === 'visibility' ? <DrawingVisibilityPanel drawing={draft} onChange={updateDraft} /> : null}
      </div>

      {error ? (
        <p role="alert" className="shrink-0 border-t border-line px-4 py-2 text-ui-control text-loss-bright">{error}{error === 'Entry, stop and target prices must match the tick size.' ? ' (' + tickSize + ')' : null}</p>
      ) : repairing ? (
        <p className="shrink-0 border-t border-line px-4 py-2 text-ui-control text-muted">Press Ok to apply the corrected position.</p>
      ) : null}
      <footer className="flex shrink-0 items-center justify-between border-t border-line px-4 py-3"><div className="relative"><button type="button" aria-label="Drawing template" aria-expanded={openMenu === 'template'} onClick={() => setOpenMenu((current) => current === 'template' ? null : 'template')} className={`${PANEL_INPUT} flex min-w-[6.25rem] items-center justify-between gap-3 font-sans`}>Template<ChevronDown size={20} /></button>{openMenu === 'template' ? <div role="menu" aria-label="Drawing template menu" className="absolute bottom-[calc(100%+0.35rem)] left-0 z-30 w-56 rounded-panel border border-line bg-surface-2 p-1 shadow-overlay"><button type="button" role="menuitem" onClick={() => applyTemplate()} className="flex h-(--ui-input) w-full items-center gap-2 rounded-control px-2 text-left text-ui-control hover:bg-surface-3"><Check size={20} />Default</button>{matchingTemplates.map((template) => <div key={template.id} className="flex"><button type="button" role="menuitem" onClick={() => applyTemplate(template)} className="h-(--ui-input) min-w-0 flex-1 truncate rounded-control px-2 text-left text-ui-control hover:bg-surface-3">{template.name}</button><button type="button" aria-label={`Delete ${template.name} template`} onClick={() => onDeleteTemplate(template.id)} className="grid size-(--ui-icon) place-items-center rounded-control hover:bg-loss/10 hover:text-loss-bright"><Trash2 size={20} /></button></div>)}{templateError ? <p role="alert" className="px-2 py-1.5 text-ui-meta text-loss-bright">{templateError}</p> : null}</div> : null}</div><div className="flex gap-3"><button type="button" onClick={cancel} className="secondary-button">Cancel</button><button type="button" disabled={!!error} onClick={apply} className="primary-button disabled:cursor-not-allowed disabled:opacity-50">Ok</button></div></footer>
    </section>
  )
}
