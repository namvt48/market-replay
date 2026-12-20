import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { DrawingBorderStyle } from '../../replay/drawing-appearance'
import { HexColorField } from '../ui/HexColorField'

interface DrawingPropertyPopoverProps {
  anchorRef: RefObject<HTMLElement | null>
  ariaLabel: string
  children: ReactNode
  className?: string
  positionKey: string
}

interface DrawingColorPaletteProps {
  anchorRef: RefObject<HTMLElement | null>
  ariaLabel: string
  color: string
  opacity: number
  opacityLabel: string
  positionKey: string
  onColor: (color: string) => void
  onOpacity: (opacity: number) => void
  children?: ReactNode
}

interface PopoverPosition {
  left: number
  top: number
  maxHeight: number
}

const DRAWING_COLOR_ROWS = [
  ['#f2f3f5', '#dedfe3', '#c5c7cc', '#a9abb1', '#85878d', '#6b6d73', '#515359', '#393b40', '#232529', '#090a0c'],
  ['#f23645', '#ff9800', '#ffca28', '#4caf50', '#26a69a', '#26c6da', '#2962ff', '#7e57c2', '#ab47bc', '#ec407a'],
  ['#ffb3b8', '#ffe0b2', '#fff9c4', '#c8e6c9', '#b2dfdb', '#b2ebf2', '#bbdefb', '#c5cae9', '#e1bee7', '#f8bbd0'],
  ['#ef9a9a', '#ffcc80', '#fff59d', '#a5d6a7', '#80cbc4', '#80deea', '#90caf9', '#9fa8da', '#ce93d8', '#f48fb1'],
  ['#e57373', '#ffb74d', '#ffee58', '#81c784', '#4db6ac', '#4dd0e1', '#64b5f6', '#7986cb', '#ba68c8', '#f06292'],
  ['#ef5350', '#ffa726', '#ffeb3b', '#66bb6a', '#26a69a', '#26c6da', '#42a5f5', '#5c6bc0', '#ab47bc', '#ec407a'],
  ['#c62828', '#ef6c00', '#ffb300', '#2e7d32', '#00796b', '#00838f', '#1565c0', '#303f9f', '#7b1fa2', '#c2185b'],
  ['#9f1d20', '#e65100', '#f57c00', '#00695c', '#00695c', '#006064', '#0d47a1', '#1a237e', '#4a148c', '#880e4f'],
] as const

export function DrawingPropertyPopover({ anchorRef, ariaLabel, children, className = '', positionKey }: DrawingPropertyPopoverProps): ReactElement | null {
  const popoverRef = useRef<HTMLDivElement>(null)
  const [popoverPosition, setPopoverPosition] = useState<PopoverPosition | null>(null)

  useLayoutEffect(() => {
    const updatePosition = (): void => {
      const anchor = anchorRef.current
      const popover = popoverRef.current
      if (!anchor || !popover) return
      const viewportPadding = 8
      const gap = 6
      const anchorRect = anchor.getBoundingClientRect()
      const popoverRect = popover.getBoundingClientRect()
      const boundedHeight = Math.min(popoverRect.height, window.innerHeight - viewportPadding * 2)
      const roomBelow = window.innerHeight - viewportPadding - anchorRect.bottom - gap
      const roomAbove = anchorRect.top - viewportPadding - gap
      const openAbove = popoverRect.height > roomBelow && roomAbove > roomBelow
      const idealTop = openAbove ? anchorRect.top - gap - boundedHeight : anchorRect.bottom + gap
      setPopoverPosition({
        left: Math.max(viewportPadding, Math.min(anchorRect.left, window.innerWidth - popoverRect.width - viewportPadding)),
        top: Math.max(viewportPadding, Math.min(idealTop, window.innerHeight - boundedHeight - viewportPadding)),
        maxHeight: Math.max(0, window.innerHeight - viewportPadding * 2),
      })
    }

    updatePosition()
    const popover = popoverRef.current
    const anchor = anchorRef.current
    const dismissOutside = (event: Event) => {
      if (!anchor || !(event.target instanceof Node) || anchor.contains(event.target) || popover?.contains(event.target)) return
      if (anchor.getAttribute('aria-expanded') === 'true') anchor.click()
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('focusin', dismissOutside, true)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition)
    if (popoverRef.current) observer?.observe(popoverRef.current)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('focusin', dismissOutside, true)
      observer?.disconnect()
    }
  }, [anchorRef, positionKey])

  const positioned = popoverPosition !== null
  useLayoutEffect(() => {
    const popover = popoverRef.current
    const anchor = anchorRef.current
    if (!positioned || !popover || !anchor) return
    if (document.activeElement === anchor) popover.querySelector<HTMLElement>('button[tabindex="0"], input')?.focus()
    return () => {
      if (popover.contains(document.activeElement)) anchor.focus({ preventScroll: true })
    }
  }, [anchorRef, positioned])

  if (typeof document === 'undefined') return null
  return createPortal(
    <div
      ref={popoverRef}
      data-drawing-popover=""
      onKeyDown={event => {
        if (event.key === 'Escape') anchorRef.current?.focus({ preventScroll: true })
      }}
      role="dialog"
      aria-label={ariaLabel}
      aria-modal="false"
      style={{ left: popoverPosition?.left ?? 0, top: popoverPosition?.top ?? 0, maxHeight: popoverPosition?.maxHeight, visibility: popoverPosition ? 'visible' : 'hidden' }}
      className={`fixed z-[110] overflow-y-auto rounded-panel border border-line-strong bg-surface-1 text-ink shadow-overlay [scrollbar-width:thin] ${className}`}
    >
      {children}
    </div>,
    document.body,
  )
}

const drawingColors = DRAWING_COLOR_ROWS.flat()

interface ColorControlsProps extends Pick<DrawingColorPaletteProps, 'color' | 'opacity' | 'opacityLabel' | 'onColor' | 'onOpacity'> {
  menuTarget?: string
  colors?: readonly string[]
}

export function DrawingColorControls({ color, opacity, opacityLabel, onColor, onOpacity, menuTarget, colors = drawingColors }: ColorControlsProps): ReactElement {
  const selected = colors.indexOf(color.toLowerCase())
  const [focused, setFocused] = useState(Math.max(0, selected))
  return <>
    <div className="grid grid-cols-10 gap-1" onKeyDown={event => {
      const offsets: Record<string, number> = { ArrowUp: -10, ArrowDown: 10, ArrowLeft: -1, ArrowRight: 1 }
      if (!Object.hasOwn(offsets, event.key) && event.key !== 'Home' && event.key !== 'End') return
      event.preventDefault()
      event.stopPropagation()
      const buttons = event.currentTarget.querySelectorAll('button')
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : Math.min(buttons.length - 1, Math.max(0, focused + offsets[event.key]))
      buttons[next]?.focus()
    }}>
      {colors.map((value, index) => <button key={index} type="button" tabIndex={focused === index ? 0 : -1} onFocus={() => setFocused(index)}
        role={menuTarget ? 'menuitemradio' : undefined} aria-checked={menuTarget ? selected === index : undefined}
        aria-pressed={menuTarget ? undefined : selected === index} aria-label={'Set ' + (menuTarget ?? 'color') + ' ' + value}
        title={value} onClick={() => onColor(value)} className="drawing-swatch" style={{ backgroundColor: value }} />)}
    </div>
    {!menuTarget && <div className="mt-3"><HexColorField label="Custom color" value={color} onChange={onColor} /></div>}
    <div className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-ui-table text-muted">
      <span>Opacity</span>
      <input aria-label={opacityLabel} type="range" min="0" max="100" value={Math.round(opacity * 100)}
        onChange={(event) => onOpacity(Number(event.target.value) / 100)} className="h-5 min-w-0 flex-1 accent-active" />
      <output className="w-12 text-right font-mono text-ui-table text-ink">{Math.round(opacity * 100)}%</output>
    </div>
  </>
}

interface LineControlsProps {
  width: number
  style: DrawingBorderStyle
  onWidth: (width: number) => void
  onStyle: (style: DrawingBorderStyle) => void
  label?: string
}

export function LineControls({ width, style, onWidth, onStyle, label = 'line' }: LineControlsProps): ReactElement {
  return <div className="mt-3 space-y-2 border-t border-line pt-3 text-ui-table text-muted">
    <div>Thickness</div>
    <div className="drawing-line-options">
      {[1, 2, 3, 4].map(value => <button key={value} type="button" aria-label={value + 'px'} aria-pressed={width === value}
        onClick={() => onWidth(value)}><span className="w-5 bg-current" style={{ height: value }} />{value}px</button>)}
    </div>
    <div>Line style</div>
    <div className="drawing-line-options">
      {(['solid', 'dashed', 'dotted'] as const).map(value => <button key={value} type="button" aria-label={value + ' ' + label}
        aria-pressed={style === value} onClick={() => onStyle(value)} className="capitalize">
        <span className="w-4 border-t-2 border-current" style={{ borderTopStyle: value }} />{value}
      </button>)}
    </div>
  </div>
}

export function DrawingColorPalette({ anchorRef, ariaLabel, color, opacity, opacityLabel, positionKey, onColor, onOpacity, children }: DrawingColorPaletteProps): ReactElement {
  return (
    <DrawingPropertyPopover anchorRef={anchorRef} ariaLabel={ariaLabel} positionKey={positionKey} className="w-[19rem] max-w-[calc(100vw-1rem)] p-3">
      <DrawingColorControls color={color} opacity={opacity} opacityLabel={opacityLabel} onColor={onColor} onOpacity={onOpacity} />
      {children}
    </DrawingPropertyPopover>
  )
}
