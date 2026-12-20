import { Bold, Check, ChevronDown, Italic, Pencil, Trash2, X } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react'
import {
  type DrawingAppearance,
  type DrawingAppearancePatch,
  type DrawingHorizontalAlign,
  type DrawingLineEndStyle,
  type DrawingVerticalAlign,
} from '../../replay/drawing-appearance'
import { defaultDrawingTemplateAppearance, type DrawingTemplate } from '../../replay/drawing-templates'
import { DrawingColorPalette, LineControls } from './DrawingPropertyPopover'
import { DrawingCoordinatesPanel, DrawingVisibilityPanel } from './DrawingPropertySharedPanels'
import { useDrawingCancel } from './useDrawingCancel'
import { validCoordinates } from '../../replay/drawing-coordinates'

interface LineDrawingInspectorProps {
  drawing: DrawingAppearance
  drawingName: string
  templates: DrawingTemplate[]
  templateError: string | null
  onChange: (patch: DrawingAppearancePatch) => void
  onDeleteTemplate: (id: string) => void
  onClose: () => void
}

type InspectorTab = 'style' | 'text' | 'coordinates' | 'visibility'
type StyleMenu = 'line' | 'start' | 'end' | 'extend' | 'textColor' | 'template' | null

interface TabOption {
  id: InspectorTab
  label: string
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

const TABS: readonly TabOption[] = [
  { id: 'style', label: 'Style' },
  { id: 'text', label: 'Text' },
  { id: 'coordinates', label: 'Coordinates' },
  { id: 'visibility', label: 'Visibility' },
]

const PANEL_INPUT = 'field-input disabled:cursor-not-allowed disabled:text-dim'
const ICON_BUTTON = 'drawing-property-icon'

function endpointIcon(style: DrawingLineEndStyle, reverse = false): ReactElement {
  return (
    <svg aria-hidden="true" width="21" height="12" viewBox="0 0 21 12" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" className={reverse ? '-scale-x-100' : undefined}>
      <path d="M3 6h15" />
      {style === 'normal' ? <circle cx="3" cy="6" r="1.6" fill="var(--color-surface-0)" /> : <path d="m7 2-4 4 4 4" />}
    </svg>
  )
}

export function LineDrawingInspector({ drawing, drawingName, templates, templateError, onChange, onDeleteTemplate, onClose }: LineDrawingInspectorProps): ReactElement {
  const [draft, setDraft] = useState<DrawingAppearance>(drawing)
  const [activeTab, setActiveTab] = useState<InspectorTab>('style')
  const [openMenu, setOpenMenu] = useState<StyleMenu>(null)
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState<boolean>(false)
  const tabsId = useId()
  const cancel = useDrawingCancel(drawing, draft, onChange, onClose)
  const lineRef = useRef<HTMLButtonElement>(null)
  const textColorRef = useRef<HTMLButtonElement>(null)
  const positionKey = `${position.x}:${position.y}`
  const dialogRef = useRef<HTMLElement>(null)
  const dragRef = useRef<InspectorDragState | null>(null)
  const matchingTemplates = templates.filter((template) => template.toolType === drawing.type)

  const updateDraft = (patch: DrawingAppearancePatch): void => {
    setDraft((current) => ({ ...current, ...patch }))
    if (!patch.coordinates || validCoordinates({ ...draft, coordinates: patch.coordinates })) onChange(patch)
  }

  const startDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || event.isPrimary === false) return
    const dialog = dialogRef.current
    if (!dialog) return
    const rect = dialog.getBoundingClientRect()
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
    if (typeof event.currentTarget.setPointerCapture === 'function') event.currentTarget.setPointerCapture(event.pointerId)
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
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (typeof event.currentTarget.hasPointerCapture === 'function' && event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    setDragging(false)
  }

  const moveWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const distance = event.shiftKey ? 10 : 1
    const offsets: Partial<Record<string, { x: number; y: number }>> = {
      ArrowDown: { x: 0, y: distance },
      ArrowLeft: { x: -distance, y: 0 },
      ArrowRight: { x: distance, y: 0 },
      ArrowUp: { x: 0, y: -distance },
    }
    const offset = offsets[event.key]
    const dialog = dialogRef.current
    if (!offset || !dialog) return
    event.preventDefault()
    const rect = dialog.getBoundingClientRect()
    setPosition((current) => ({
      x: current.x + Math.min(Math.max(offset.x, 8 - rect.left), window.innerWidth - 8 - rect.right),
      y: current.y + Math.min(Math.max(offset.y, 8 - rect.top), window.innerHeight - 8 - rect.bottom),
    }))
  }

  const moveTabFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    const current = buttons.indexOf(event.target as HTMLButtonElement)
    if (current < 0) return
    event.preventDefault()
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
    const next = TABS[nextIndex]
    if (!next) return
    setActiveTab(next.id)
    buttons[nextIndex]?.focus()
  }

  const applyTemplate = (template?: DrawingTemplate): void => {
    const appearance = template?.appearance ?? defaultDrawingTemplateAppearance(drawing)
    setDraft((current) => ({ ...current, ...structuredClone(appearance) }))
    onChange(appearance)
    setOpenMenu(null)
  }

  return (
    <section ref={dialogRef} data-drawing-inspector="" role="dialog" aria-modal="false" aria-label={`Edit ${drawing.type} drawing`} style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }} onKeyDown={(event) => { if (event.key === 'Escape') { if (openMenu) setOpenMenu(null); else cancel() } }} className={`flex h-auto w-full max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-panel border border-line-strong bg-surface-1 text-ink shadow-overlay transition-[width] duration-100 motion-reduce:transition-none sm:max-h-[min(37.5rem,calc(100dvh-1rem))] ${activeTab === 'visibility' ? 'sm:w-[28.5rem]' : 'sm:w-[26rem]'}`}>
      <header className="flex h-(--ui-panel) shrink-0 items-center justify-between px-5">
        <button
          type="button"
          aria-label="Move drawing properties"
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
          onLostPointerCapture={stopDrag}
          onKeyDown={moveWithKeyboard}
          className={`flex h-full min-w-0 flex-1 touch-none items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-active ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          title="Drag to move · arrow keys move by 1px · Shift + arrow moves by 10px"
        >
          <span className="truncate text-ui-section font-semibold leading-6 text-ink">{drawingName}</span>
          <Pencil aria-hidden="true" size={20} strokeWidth={1.5} />
        </button>
        <button type="button" onClick={cancel} className="grid size-(--ui-icon) place-items-center rounded-control text-muted hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-active" aria-label="Close drawing properties"><X size={20} strokeWidth={1.35} /></button>
      </header>

      <div role="tablist" aria-label="Drawing property sections" onKeyDown={moveTabFocus} className="drawing-property-tabs">
        {TABS.map((tab) => (
          <button key={tab.id} id={`${tabsId}-${tab.id}-tab`} type="button" role="tab" autoFocus={activeTab === tab.id} aria-selected={activeTab === tab.id} aria-controls={`${tabsId}-panel`} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => { setActiveTab(tab.id); setOpenMenu(null) }} className="drawing-property-tab">
            {tab.label}
          </button>
        ))}
      </div>

      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${activeTab}-tab`} className="relative min-h-0 basis-[22rem] grow overflow-y-auto px-5 py-4">
        {activeTab === 'style' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-[5.75rem_1fr] items-center gap-3">
              <span className="text-ui-control">Line</span>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <button ref={lineRef} type="button" aria-label="Line appearance" aria-expanded={openMenu === 'line'} onClick={() => setOpenMenu((current) => current === 'line' ? null : 'line')} className="flex h-(--ui-input) w-[4.75rem] items-center gap-2 rounded-control border border-line-strong bg-surface-0 px-1">
                    <span className="size-6 rounded-[3px]" style={{ backgroundColor: draft.strokeColor }} />
                    <span className="h-0 w-8 border-t-2" style={{ borderColor: draft.strokeColor, borderTopWidth: draft.lineWidth, borderTopStyle: draft.borderStyle }} />
                  </button>
                  {openMenu === 'line' ? (
                    <DrawingColorPalette anchorRef={lineRef} positionKey={positionKey} ariaLabel="Line color palette" opacityLabel="Line opacity" color={draft.strokeColor} opacity={draft.strokeOpacity} onColor={(strokeColor) => updateDraft({ strokeColor })} onOpacity={(strokeOpacity) => updateDraft({ strokeOpacity })}>
                      <LineControls width={draft.lineWidth} style={draft.borderStyle} onWidth={lineWidth => updateDraft({ lineWidth })} onStyle={borderStyle => updateDraft({ borderStyle })} />
                    </DrawingColorPalette>
                  ) : null}
                </div>

                {(['start', 'end'] as const).map((side) => {
                  const value = side === 'start' ? draft.lineStartStyle : draft.lineEndStyle
                  return <div key={side} className="relative">
                    <button type="button" aria-label={`${side === 'start' ? 'Start' : 'End'} line endpoint`} aria-expanded={openMenu === side} onClick={() => setOpenMenu((current) => current === side ? null : side)} className={`${ICON_BUTTON} ${openMenu === side ? 'border-active' : ''}`}>{endpointIcon(value, side === 'end')}</button>
                    {openMenu === side ? <div role="menu" aria-label={`${side} endpoint menu`} className="absolute left-0 top-[calc(100%+0.35rem)] z-20 w-[6.2rem] overflow-hidden rounded-panel border border-line bg-surface-0 py-1 shadow-overlay">
                      {(['normal', 'arrow'] as const).map((style) => <button key={style} type="button" role="menuitemradio" aria-checked={value === style} onClick={() => { updateDraft(side === 'start' ? { lineStartStyle: style } : { lineEndStyle: style }); setOpenMenu(null) }} className="flex h-(--ui-input) w-full items-center gap-2 px-2 text-left text-ui-control capitalize hover:bg-surface-3">{endpointIcon(style)}<span>{style}</span></button>)}
                    </div> : null}
                  </div>
                })}
              </div>
            </div>

            {draft.supportsExtend ? <div className="grid grid-cols-[5.75rem_1fr] items-center gap-3">
              <span className="text-ui-control">Extend</span>
              <div className="relative w-[11.25rem]">
                <button type="button" aria-label="Line extension" aria-expanded={openMenu === 'extend'} onClick={() => setOpenMenu((current) => current === 'extend' ? null : 'extend')} className={`${PANEL_INPUT} flex w-full items-center justify-between text-left`}><span>{draft.extendLeft || draft.extendRight ? `${draft.extendLeft ? 'Left' : ''}${draft.extendLeft && draft.extendRight ? ' & ' : ''}${draft.extendRight ? 'Right' : ''}` : "Don't extend"}</span><ChevronDown size={20} /></button>
                {openMenu === 'extend' ? <div role="menu" aria-label="Line extension menu" className="absolute left-0 top-[calc(100%+0.3rem)] z-20 w-full rounded-panel bg-surface-2 py-1 shadow-overlay">
                  {([['extendLeft', 'Extend left line'], ['extendRight', 'Extend right line']] as const).map(([key, label]) => <label key={key} className="flex h-(--ui-input) cursor-pointer items-center gap-2 px-3 text-ui-control hover:bg-surface-3"><input type="checkbox" checked={draft[key]} onChange={(event) => updateDraft({ [key]: event.target.checked })} className="size-4.5 accent-active" />{label}</label>)}
                </div> : null}
              </div>
            </div> : null}

            <label className="flex min-h-(--ui-input) cursor-pointer items-center gap-3 text-ui-control"><input type="checkbox" checked={draft.showMiddlePoint} onChange={(event) => updateDraft({ showMiddlePoint: event.target.checked })} className="size-4.5 accent-active" />Middle point</label>
            <label className="flex min-h-(--ui-input) cursor-pointer items-center gap-3 text-ui-control"><input type="checkbox" checked={draft.showPriceLabels} onChange={(event) => updateDraft({ showPriceLabels: event.target.checked })} className="size-4.5 accent-active" />Price labels</label>
          </div>
        ) : null}

        {activeTab === 'text' ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <div className="relative">
                <button ref={textColorRef} type="button" aria-label="Text color" aria-expanded={openMenu === 'textColor'} onClick={() => setOpenMenu((current) => current === 'textColor' ? null : 'textColor')} className={`${ICON_BUTTON} p-1`}><span className="size-6 rounded-[3px]" style={{ backgroundColor: draft.textColor }} /></button>
                {openMenu === 'textColor' ? <DrawingColorPalette anchorRef={textColorRef} positionKey={positionKey} ariaLabel="Text color palette" color={draft.textColor} opacity={draft.textOpacity} opacityLabel="Text opacity" onColor={(textColor) => { updateDraft({ textColor }); setOpenMenu(null) }} onOpacity={(textOpacity) => updateDraft({ textOpacity })} /> : null}
              </div>
              <select aria-label="Font size" value={draft.fontSize} onChange={(event) => updateDraft({ fontSize: Number(event.target.value) })} className={`${PANEL_INPUT} w-[6.25rem]`}>{Array.from({ length: 24 }, (_, index) => index + 9).map((size) => <option key={size} value={size}>{size}</option>)}</select>
              <button type="button" aria-label="Bold text" aria-pressed={draft.bold} onClick={() => updateDraft({ bold: !draft.bold })} className={ICON_BUTTON}><Bold size={20} /></button>
              <button type="button" aria-label="Italic text" aria-pressed={draft.italic} onClick={() => updateDraft({ italic: !draft.italic })} className={ICON_BUTTON}><Italic size={20} /></button>
            </div>
            <textarea aria-label="Drawing text" rows={4} value={draft.text} onChange={(event) => updateDraft({ text: event.target.value })} placeholder="Add text" className="min-h-[6.25rem] w-full resize-none rounded-panel border border-line-strong bg-surface-0 px-2.5 py-2 text-ui-control text-ink outline-none placeholder:text-dim focus:border-active" />
            <div className="grid grid-cols-[6.5rem_1fr] items-center gap-3">
              <span className="text-ui-control">Text alignment</span>
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Vertical text alignment" value={draft.verticalAlign} onChange={(event) => updateDraft({ verticalAlign: event.target.value as DrawingVerticalAlign })} className={PANEL_INPUT}><option value="top">Top</option><option value="inside">Middle</option><option value="bottom">Bottom</option></select>
                <select aria-label="Horizontal text alignment" value={draft.horizontalAlign} onChange={(event) => updateDraft({ horizontalAlign: event.target.value as DrawingHorizontalAlign })} className={PANEL_INPUT}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select>
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'coordinates' ? (
          <DrawingCoordinatesPanel drawing={draft} onChange={updateDraft} />
        ) : null}

        {activeTab === 'visibility' ? (
          <DrawingVisibilityPanel drawing={draft} onChange={updateDraft} />
        ) : null}
      </div>

      <footer className="flex shrink-0 items-center justify-between border-t border-line px-5 py-3">
        <div className="relative">
          <button type="button" aria-label="Drawing template" aria-expanded={openMenu === 'template'} onClick={() => setOpenMenu((current) => current === 'template' ? null : 'template')} className={`${PANEL_INPUT} flex min-w-[6.25rem] items-center justify-between gap-3`}>Template<ChevronDown size={20} /></button>
          {openMenu === 'template' ? <div role="menu" aria-label="Drawing template menu" className="absolute bottom-[calc(100%+0.35rem)] left-0 z-30 w-56 rounded-panel border border-line bg-surface-2 p-1 shadow-overlay">
            <button type="button" role="menuitem" onClick={() => applyTemplate()} className="flex h-(--ui-input) w-full items-center gap-2 rounded-control px-2 text-left text-ui-control hover:bg-surface-3"><Check size={20} />Default</button>
            {matchingTemplates.map((template) => <div key={template.id} role="none" className="flex items-center"><button type="button" role="menuitem" onClick={() => applyTemplate(template)} className="flex h-(--ui-input) min-w-0 flex-1 items-center rounded-control px-2 text-left text-ui-control hover:bg-surface-3">{template.name}</button><button type="button" aria-label={`Delete ${template.name} template`} onClick={() => onDeleteTemplate(template.id)} className="grid size-(--ui-icon) place-items-center rounded-control text-muted hover:bg-loss/10 hover:text-loss-bright"><Trash2 size={20} /></button></div>)}
            {templateError ? <p role="alert" className="px-2 py-1.5 text-ui-meta text-loss-bright">{templateError}</p> : null}
          </div> : null}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={cancel} className="secondary-button">Cancel</button>
          <button type="button" onClick={onClose} disabled={!validCoordinates(draft)} className="primary-button disabled:opacity-40">Ok</button>
        </div>
      </footer>
    </section>
  )
}
