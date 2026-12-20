import { GripVertical, Settings2 } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { parseDrawingToolbarPosition, type DrawingToolbarPosition as Point } from '../../replay/drawing-toolbar-position'
import { controllerBounds, placeController, type Bounds } from './controller-placement'
import { preferenceStorage } from '../../store/preference-sync'
import { useStation } from '../../store/workstation'
import { useReplayPopup } from './useReplayPopup'
import './replay-controller.css'
import { uiText } from '../../locale/text'

const positionKey = 'market-replay:controller-position:v1'
const modes = ['minimal', 'standard', 'advanced'] as const
const directions: Partial<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
}

interface Drag { id: number; origin: Point; pointer: Point; desired: Point }

function useBounds(floating: boolean) {
  const stage = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const [bounds, setBounds] = useState<Bounds | null>(null)

  useLayoutEffect(() => {
    const surface = bar.current
    const host = stage.current?.parentElement
    if (!surface || !host || !floating) return
    const station = host.closest('.station') ?? document.querySelector('.station')
    const panes = stage.current?.previousElementSibling
    if (!panes) return
    let chart: HTMLElement | null | undefined
    const measure = () => {
      // Measure in chart-column coordinates, including linked windows. An open
      // ticket, position or working order can span the full plot at any price.
      const raw = chart?.dataset.currentCandleX
      const x = chart && raw ? chart.getBoundingClientRect().left - host.getBoundingClientRect().left + Number(raw) : NaN
      const next = chart && station?.getAttribute('data-risk') !== 'true'
        ? controllerBounds(host.clientWidth, host.clientHeight, surface.offsetWidth, surface.offsetHeight, x) : null
      setBounds(prev => prev?.left === next?.left && prev?.right === next?.right && prev?.y === next?.y && prev?.x === next?.x ? prev : next)
    }
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    size?.observe(host)
    size?.observe(surface)
    const risk = new MutationObserver(measure)
    if (station) risk.observe(station, { attributes: true, attributeFilter: ['data-risk'] })
    const candle = new MutationObserver(measure)
    const connect = () => {
      const charts = panes.querySelectorAll<HTMLElement>('[data-chart-host]')
      const next = charts.length === 1 ? charts[0] : null
      if (chart === next) return
      candle.disconnect()
      if (chart) size?.unobserve(chart)
      chart = next
      if (chart) {
        candle.observe(chart, { attributes: true, attributeFilter: ['data-current-candle-x'] })
        size?.observe(chart)
      }
      measure()
    }
    connect()
    const layout = new MutationObserver(records => {
      if (records.some(r => !chart?.contains(r.target))) connect()
    })
    layout.observe(panes, { childList: true, subtree: true })
    return () => { size?.disconnect(); risk.disconnect(); candle.disconnect(); layout.disconnect() }
  }, [floating])

  return { stage, bar, bounds: floating ? bounds : null }
}

function usePlacement(floating: boolean) {
  const { stage, bar, bounds } = useBounds(floating)
  const drag = useRef<Drag | null>(null)
  const [saved, save] = useState(() => parseDrawingToolbarPosition(preferenceStorage.getItem(positionKey)))
  const position = bounds && placeController(saved, bounds)
  const transform = position && bounds ? translate(position, bounds) : undefined
  useLayoutEffect(() => {
    if (!bounds) drag.current = null
    else if (drag.current && bar.current) bar.current.style.transform = translate(placeController(drag.current.desired, bounds), bounds)
  }, [bounds, bar])
  function commit(point: Point | null) {
    save(point)
    if (point) preferenceStorage.setItem(positionKey, JSON.stringify(point))
    else preferenceStorage.removeItem(positionKey)
  }
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!position || event.button !== 0 || event.isPrimary === false) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, origin: position, desired: position, pointer: { x: event.clientX, y: event.clientY } }
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!bounds || !active || active.id !== event.pointerId || !bar.current) return
    active.desired = { x: active.origin.x + event.clientX - active.pointer.x, y: active.origin.y + event.clientY - active.pointer.y }
    const next = placeController(active.desired, bounds)
    bar.current.style.transform = translate(next, bounds)
    return next
  }
  function end(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    const next = event.type === 'pointerup' ? move(event) : null
    drag.current = null
    if (next && (active.pointer.x !== event.clientX || active.pointer.y !== event.clientY)) commit(next)
    else if (bar.current) bar.current.style.transform = transform ?? ''
  }
  function nudge(event: KeyboardEvent<HTMLButtonElement>) {
    if (!bounds || !position) return
    if (event.key === 'Escape' && drag.current) {
      drag.current = null
      if (bar.current) bar.current.style.transform = translate(position, bounds)
      event.preventDefault()
      return
    }
    const delta = directions[event.key]
    if (event.ctrlKey || event.altKey || event.metaKey || (!delta && event.key !== 'Home')) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 10 : 1
    commit(delta ? placeController({ x: position.x + step * delta.x, y: position.y + step * delta.y }, bounds, delta.x) : null)
  }
  return { stage, bar, movable: !!position, transform,
    reset: () => commit(null), grip: { onPointerDown: start, onPointerMove: move, onPointerUp: end,
      onPointerCancel: end, onLostPointerCapture: end, onKeyDown: nudge } }
}

// The zero-height stage sits below the chart, even in a linked window.
function translate(point: Point, bounds: Bounds) {
  return `translate3d(${point.x}px, ${point.y - bounds.y - 36}px, 0)`
}

interface ControllerProps {
  children: ReactNode
  options: ReactNode
  notice: ReactNode
  attentive: boolean
}

export function ReplayController({ children, options, notice, attentive }: ControllerProps) {
  const { controller, floating, update } = useStation()
  const { stage, bar, movable, transform, reset, grip } = usePlacement(floating)
  const menu = useReplayPopup()
  const help = useId()
  return <div className="replay-stage" ref={stage} data-floating={movable}>
    <footer ref={bar} id="replay-controls" aria-label="Replay controls" className="replay-console"
      data-mode={controller} data-floating={movable} data-attentive={attentive} style={{ transform }}>
      <div className="rc-row">
        {floating && <button type="button" className="tool-button rc-grip" disabled={!movable} data-replay-grip="" aria-label="Move replay controller"
          aria-describedby={help} aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home"
          title={movable ? 'Drag to move · Arrow keys · Shift for larger steps · Home to reset' : 'Docked to keep the chart and orders clear'}
          onDoubleClick={reset} {...grip}>
          <GripVertical aria-hidden="true" /><span className="sr-only" id={help}>Use arrows to move. Hold Shift for larger steps. Home resets the position.</span>
        </button>}
        {children}
        <div ref={menu.layer} className="relative shrink-0">
          <button type="button" className="tool-button rc-options" aria-label="Replay controller options" title="Replay controller options"
            ref={menu.trigger} aria-expanded={menu.open} aria-haspopup="dialog" onClick={menu.toggle}><Settings2 /></button>
          {menu.open && <div className="rc-popup rc-preferences" ref={menu.panel} role="dialog" aria-label="Replay controller options">
            <div role="group" aria-label="Controller mode" className="rc-modes">
              {modes.map(mode => <button key={mode} type="button" aria-pressed={controller === mode}
                onClick={() => { menu.close(); update({ controller: mode }) }}>{uiText(mode[0].toUpperCase() + mode.slice(1))}</button>)}
            </div>
            <div className="rc-placement">
              <button type="button" onClick={() => { menu.close(); update({ floating: !floating }) }}>
                {floating ? 'Dock replay controls' : 'Float replay controls'}
              </button>
              {movable && <button type="button" onClick={() => { menu.close(); reset() }}>Reset position</button>}
            </div>
            {floating && !movable && <p className="px-2 text-ui-meta text-muted">Docked to keep the chart and orders clear.</p>}
            {options}
          </div>}
        </div>
      </div>
      {notice}
    </footer>
  </div>
}
