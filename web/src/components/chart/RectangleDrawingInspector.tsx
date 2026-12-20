import { Bold, Check, ChevronDown, Italic, Pencil, Trash2, X } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement, type RefObject } from 'react'
import { DrawingColorPalette, LineControls } from './DrawingPropertyPopover'
import {
  type DrawingAppearance,
  type DrawingAppearancePatch,
  type DrawingBorderStyle,
  type DrawingHorizontalAlign,
  type DrawingVerticalAlign,
} from '../../replay/drawing-appearance'
import { defaultDrawingTemplateAppearance, type DrawingTemplate } from '../../replay/drawing-templates'
import { DrawingCoordinatesPanel, DrawingVisibilityPanel } from './DrawingPropertySharedPanels'
import { useDrawingCancel } from './useDrawingCancel'
import { validCoordinates } from '../../replay/drawing-coordinates'

interface RectangleDrawingInspectorProps {
  drawing: DrawingAppearance
  templates: DrawingTemplate[]
  templateError: string | null
  onChange: (patch: DrawingAppearancePatch) => void
  onDeleteTemplate: (id: string) => void
  onClose: () => void
}

type RectangleInspectorTab = 'style' | 'text' | 'coordinates' | 'visibility'
type RectangleMenu = 'border' | 'middle' | 'background' | 'textColor' | 'template' | null
type RectangleExtension = 'none' | 'left' | 'right' | 'both'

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
  label: string
  color: string
  lineStyle: DrawingBorderStyle
  lineWidth: number
  disabled?: boolean
  expanded: boolean
  onClick: () => void
}

const TABS: readonly { id: RectangleInspectorTab; label: string }[] = [
  { id: 'style', label: 'Style' },
  { id: 'text', label: 'Text' },
  { id: 'coordinates', label: 'Coordinates' },
  { id: 'visibility', label: 'Visibility' },
]

const PANEL_INPUT = 'field-input disabled:cursor-not-allowed disabled:text-dim'
const ICON_BUTTON = 'drawing-property-icon'
const CHECKBOX = 'size-4.5 shrink-0 accent-active disabled:cursor-not-allowed'

function parseHorizontalAlign(value: string): DrawingHorizontalAlign {
  if (value === 'left' || value === 'right') return value
  return 'center'
}

function parseVerticalAlign(value: string): DrawingVerticalAlign {
  if (value === 'top' || value === 'bottom') return value
  return 'inside'
}

function linePreview(style: DrawingBorderStyle, width = 1): ReactElement {
  return <span aria-hidden="true" className={`block w-8 border-current ${style === 'dashed' ? 'border-dashed' : style === 'dotted' ? 'border-dotted' : 'border-solid'}`} style={{ borderTopWidth: width }} />
}

function LineAppearanceButton({ buttonRef, label, color, lineStyle, lineWidth, disabled = false, expanded, onClick }: LineAppearanceButtonProps): ReactElement {
  return (
    <button ref={buttonRef} type="button" aria-label={label} aria-expanded={expanded} disabled={disabled} onClick={onClick} className="flex h-(--ui-input) w-[4.75rem] items-center gap-2 rounded-control border border-line-strong bg-surface-0 px-1 outline-none transition-[border-color,background-color] duration-100 hover:border-dim hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-active disabled:cursor-not-allowed disabled:opacity-45">
      <span aria-hidden="true" className="size-6 shrink-0 rounded-[3px] ring-1 ring-line-strong" style={{ backgroundColor: color }} />
      <span className="min-w-0" style={{ color }}>{linePreview(lineStyle, lineWidth)}</span>
    </button>
  )
}

function extensionValue(drawing: DrawingAppearance): RectangleExtension {
  if (drawing.extendLeft && drawing.extendRight) return 'both'
  if (drawing.extendLeft) return 'left'
  if (drawing.extendRight) return 'right'
  return 'none'
}

function extensionPatch(value: RectangleExtension): DrawingAppearancePatch {
  return {
    extendLeft: value === 'left' || value === 'both',
    extendRight: value === 'right' || value === 'both',
  }
}

export function RectangleDrawingInspector({ drawing, templates, templateError, onChange, onDeleteTemplate, onClose }: RectangleDrawingInspectorProps): ReactElement {
  const [draft, setDraft] = useState<DrawingAppearance>(drawing)
  const [activeTab, setActiveTab] = useState<RectangleInspectorTab>('style')
  const [openMenu, setOpenMenu] = useState<RectangleMenu>(null)
  const [dragging, setDragging] = useState<boolean>(false)
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const dragRef = useRef<InspectorDragState | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const borderAnchorRef = useRef<HTMLButtonElement>(null)
  const middleAnchorRef = useRef<HTMLButtonElement>(null)
  const backgroundAnchorRef = useRef<HTMLButtonElement>(null)
  const textColorAnchorRef = useRef<HTMLButtonElement>(null)
  const lastFillOpacity = useRef<number>(drawing.fillOpacity > 0 ? drawing.fillOpacity : 0.12)
  const tabsId = useId()
  const cancel = useDrawingCancel(drawing, draft, onChange, onClose)
  const matchingTemplates = templates.filter((template) => template.toolType === drawing.type)

  const updateDraft = (patch: DrawingAppearancePatch): void => {
    setDraft((current) => ({ ...current, ...patch }))
    if (!patch.coordinates || validCoordinates({ ...draft, coordinates: patch.coordinates })) onChange(patch)
  }

  const applyTemplate = (template?: DrawingTemplate): void => {
    const appearance = template?.appearance ?? defaultDrawingTemplateAppearance(drawing)
    setDraft((current) => ({ ...current, ...structuredClone(appearance) }))
    onChange(appearance)
    setOpenMenu(null)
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
    buttons[nextIndex]?.focus()
  }

  const closeOrDismiss = (): void => {
    if (openMenu) setOpenMenu(null)
    else cancel()
  }

  return (
    <section
      ref={dialogRef}
      data-drawing-inspector="" role="dialog"
      aria-modal="false"
      aria-label="Edit rectangle drawing"
      style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }}
      onKeyDown={(event) => { if (event.key === 'Escape') closeOrDismiss() }}
      className={`flex h-auto w-full max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-panel border border-line-strong bg-surface-1 text-ink shadow-overlay transition-[width] duration-100 motion-reduce:transition-none ${activeTab === 'visibility' ? 'sm:w-[28.5rem]' : 'sm:w-[26rem]'}`}
    >
      <header className="flex h-(--ui-panel) shrink-0 items-center justify-between px-5">
        <button type="button" aria-label="Move drawing properties" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag} onKeyDown={moveWithKeyboard} className={`flex h-full min-w-0 flex-1 touch-none items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-active ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}>
          <span className="truncate text-ui-section font-semibold leading-6 text-ink">Rectangle</span>
          <Pencil aria-hidden="true" size={20} strokeWidth={1.5} />
        </button>
        <button type="button" onClick={cancel} className="grid size-(--ui-icon) place-items-center rounded-control text-muted hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-active" aria-label="Close drawing properties"><X size={20} strokeWidth={1.35} /></button>
      </header>

      <div role="tablist" aria-label="Drawing property sections" onKeyDown={moveTabFocus} className="drawing-property-tabs">
        {TABS.map((tab) => <button key={tab.id} id={`${tabsId}-${tab.id}-tab`} type="button" role="tab" autoFocus={activeTab === tab.id} aria-selected={activeTab === tab.id} aria-controls={`${tabsId}-panel`} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => { setActiveTab(tab.id); setOpenMenu(null) }} className="drawing-property-tab">
          {tab.label}
        </button>)}
      </div>

      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${activeTab}-tab`} className="relative min-h-0 basis-[14.5rem] grow overflow-y-auto px-5 py-4 [scrollbar-width:thin]">
        {activeTab === 'style' ? (
          <div className="space-y-3.5">
            <div className="grid grid-cols-[6.5rem_1fr] items-center gap-4">
              <label htmlFor={`${tabsId}-extend`} className="text-ui-control">Extend</label>
              <select id={`${tabsId}-extend`} aria-label="Rectangle extension" value={extensionValue(draft)} onChange={(event) => updateDraft(extensionPatch(event.target.value as RectangleExtension))} className={`${PANEL_INPUT} w-[11.25rem]`}><option value="none">Don't extend</option><option value="left">Extend left</option><option value="right">Extend right</option><option value="both">Extend both</option></select>
            </div>

            <div className="grid grid-cols-[6.5rem_1fr] items-center gap-4">
              <span className="text-ui-control">Border</span>
              <div className="relative">
                <LineAppearanceButton buttonRef={borderAnchorRef} label="Border appearance" color={draft.strokeColor} lineStyle={draft.borderStyle} lineWidth={draft.lineWidth} expanded={openMenu === 'border'} onClick={() => setOpenMenu((current) => current === 'border' ? null : 'border')} />
                {openMenu === 'border' ? <DrawingColorPalette anchorRef={borderAnchorRef} color={draft.strokeColor} ariaLabel="Border color palette" opacity={draft.strokeOpacity} opacityLabel="Border opacity" positionKey={`${position.x}:${position.y}`} onColor={(strokeColor) => updateDraft({ strokeColor })} onOpacity={(strokeOpacity) => updateDraft({ strokeOpacity })}><LineControls width={draft.lineWidth} style={draft.borderStyle} onWidth={(lineWidth) => updateDraft({ lineWidth })} onStyle={(borderStyle) => updateDraft({ borderStyle })} /></DrawingColorPalette> : null}
              </div>
            </div>

            <div className="grid grid-cols-[6.5rem_1fr] items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-ui-control"><input type="checkbox" checked={draft.rectangleMiddleLine} onChange={(event) => updateDraft({ rectangleMiddleLine: event.target.checked })} className={CHECKBOX} />Middle line</label>
              <div className="relative">
                <LineAppearanceButton buttonRef={middleAnchorRef} label="Middle line appearance" color={draft.rectangleMiddleLineColor} lineStyle={draft.rectangleMiddleLineStyle} lineWidth={draft.rectangleMiddleLineWidth} disabled={!draft.rectangleMiddleLine} expanded={openMenu === 'middle'} onClick={() => setOpenMenu((current) => current === 'middle' ? null : 'middle')} />
                {openMenu === 'middle' ? <DrawingColorPalette anchorRef={middleAnchorRef} color={draft.rectangleMiddleLineColor} ariaLabel="Middle line color palette" opacity={draft.rectangleMiddleLineOpacity} opacityLabel="Middle line opacity" positionKey={`${position.x}:${position.y}`} onColor={(rectangleMiddleLineColor) => updateDraft({ rectangleMiddleLineColor })} onOpacity={(rectangleMiddleLineOpacity) => updateDraft({ rectangleMiddleLineOpacity })}><LineControls width={draft.rectangleMiddleLineWidth} style={draft.rectangleMiddleLineStyle} onWidth={(rectangleMiddleLineWidth) => updateDraft({ rectangleMiddleLineWidth })} onStyle={(rectangleMiddleLineStyle) => updateDraft({ rectangleMiddleLineStyle })} /></DrawingColorPalette> : null}
              </div>
            </div>

            <div className="grid grid-cols-[6.5rem_1fr] items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-ui-control"><input type="checkbox" checked={draft.fillOpacity > 0} onChange={(event) => updateDraft({ fillOpacity: event.target.checked ? lastFillOpacity.current : 0 })} className={CHECKBOX} />Background</label>
              <div className="relative">
                <button ref={backgroundAnchorRef} type="button" aria-label="Rectangle background appearance" aria-expanded={openMenu === 'background'} disabled={draft.fillOpacity === 0} onClick={() => setOpenMenu((current) => current === 'background' ? null : 'background')} className="relative grid size-(--ui-icon) place-items-center overflow-hidden rounded-control border border-line-strong outline-none focus-visible:ring-2 focus-visible:ring-active disabled:cursor-not-allowed disabled:opacity-45" style={{ backgroundImage: 'conic-gradient(#303030 25%, #202020 0 50%, #303030 0 75%, #202020 0)', backgroundSize: '8px 8px' }}><span aria-hidden="true" className="absolute inset-1 rounded-[2px]" style={{ backgroundColor: draft.fillColor, opacity: draft.fillOpacity }} /></button>
                {openMenu === 'background' ? <DrawingColorPalette anchorRef={backgroundAnchorRef} color={draft.fillColor} ariaLabel="Background color palette" opacity={draft.fillOpacity} opacityLabel="Background opacity" positionKey={`${position.x}:${position.y}`} onColor={(fillColor) => updateDraft({ fillColor })} onOpacity={(fillOpacity) => { lastFillOpacity.current = fillOpacity; updateDraft({ fillOpacity }) }} /> : null}
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'text' ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <div className="relative">
                <button ref={textColorAnchorRef} type="button" aria-label="Rectangle text color" aria-expanded={openMenu === 'textColor'} onClick={() => setOpenMenu((current) => current === 'textColor' ? null : 'textColor')} className={`${ICON_BUTTON} p-1`}><span className="size-6 rounded-[3px]" style={{ backgroundColor: draft.textColor }} /></button>
                {openMenu === 'textColor' ? <DrawingColorPalette anchorRef={textColorAnchorRef} color={draft.textColor} ariaLabel="Text color palette" opacity={draft.textOpacity} opacityLabel="Text opacity" positionKey={`${position.x}:${position.y}`} onColor={(textColor) => { updateDraft({ textColor }); setOpenMenu(null) }} onOpacity={(textOpacity) => updateDraft({ textOpacity })} /> : null}
              </div>
              <select aria-label="Rectangle font size" value={draft.fontSize} onChange={(event) => updateDraft({ fontSize: Number(event.target.value) })} className={`${PANEL_INPUT} w-[6.25rem]`}>{Array.from({ length: 24 }, (_, index) => index + 9).map((size) => <option key={size} value={size}>{size}</option>)}</select>
              <button type="button" aria-label="Bold rectangle text" aria-pressed={draft.bold} onClick={() => updateDraft({ bold: !draft.bold })} className={ICON_BUTTON}><Bold size={20} /></button>
              <button type="button" aria-label="Italic rectangle text" aria-pressed={draft.italic} onClick={() => updateDraft({ italic: !draft.italic })} className={ICON_BUTTON}><Italic size={20} /></button>
            </div>
            <textarea aria-label="Rectangle text" rows={4} value={draft.text} onChange={(event) => updateDraft({ text: event.target.value })} className="min-h-[6.25rem] w-full resize-none rounded-panel border border-line-strong bg-surface-0 px-2.5 py-2 text-ui-control text-ink outline-none placeholder:text-dim focus:border-active" placeholder="Add text" />
            <div className="grid grid-cols-[6.25rem_1fr] items-center gap-3.5">
              <span className="text-ui-control">Text alignment</span>
              <div className="grid grid-cols-[6.25rem_6.25rem] gap-2">
                <select aria-label="Rectangle vertical text alignment" value={draft.verticalAlign} onChange={(event) => updateDraft({ verticalAlign: parseVerticalAlign(event.target.value) })} className={PANEL_INPUT}><option value="top">Top</option><option value="inside">Inside</option><option value="bottom">Bottom</option></select>
                <select aria-label="Rectangle horizontal text alignment" value={draft.horizontalAlign} onChange={(event) => updateDraft({ horizontalAlign: parseHorizontalAlign(event.target.value) })} className={PANEL_INPUT}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select>
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'coordinates' ? <DrawingCoordinatesPanel drawing={draft} onChange={updateDraft} /> : null}
        {activeTab === 'visibility' ? <DrawingVisibilityPanel drawing={draft} onChange={updateDraft} /> : null}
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
        <div className="flex items-center gap-3"><button type="button" onClick={cancel} className="secondary-button">Cancel</button><button type="button" onClick={onClose} disabled={!validCoordinates(draft)} className="primary-button disabled:opacity-40">Ok</button></div>
      </footer>
    </section>
  )
}
