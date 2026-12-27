import { useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { ChartTooltip, type TooltipData, type TooltipState } from './AnalyticsFloatingTooltip'

/** Plot rectangle as fractions (0-1) of the container. */
export interface PlotFractions { left: number; right: number; top: number; bottom: number }

interface InspectorProps {
  count?: number
  children: ReactNode
  className: string
  plot: PlotFractions
  inspect: (xRatio: number, yRatio: number) => TooltipData
  onLeave?: () => void
  measureRef: Ref<HTMLDivElement>
}

export function ChartInspector({ children, className, inspect, plot, onLeave, measureRef, count }: InspectorProps) {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const [crosshairX, setCrosshairX] = useState<number | null>(null)
  const range = 1 - plot.left - plot.right

  function clear() {
    setTooltip(null)
    setCrosshairX(null)
    onLeave?.()
  }

  function showAt(element: HTMLDivElement, x: number, y: number) {
    const bounds = element.getBoundingClientRect()
    const fx = bounds.width ? (x - bounds.left) / bounds.width : .5
    const fy = bounds.height ? (y - bounds.top) / bounds.height : .5
    if (fx < plot.left || fx > 1 - plot.right || fy < plot.top || fy > 1 - plot.bottom) {
      clear()
      return
    }
    const xRatio = (fx - plot.left) / Math.max(1e-6, range)
    const yRatio = (fy - plot.top) / Math.max(1e-6, 1 - plot.top - plot.bottom)
    setCrosshairX(fx)
    setTooltip({ ...inspect(xRatio, yRatio), x, y })
  }

  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      clear()
      return
    }
    if (!count || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const bounds = event.currentTarget.getBoundingClientRect()
    const current = crosshairX === null ? -1 : Math.floor((crosshairX - plot.left) * count / range)
    const step = event.key === 'ArrowRight' ? 1 : -1
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : Math.max(0, Math.min(count - 1, current + step))
    showAt(event.currentTarget, bounds.left + bounds.width * (plot.left + range * (index + 0.5) / count), bounds.top + bounds.height / 2)
  }

  return (
    <div ref={measureRef} className={`relative ${className}`} tabIndex={count ? 0 : undefined}
      onKeyDown={move} onBlur={clear} onPointerLeave={clear} onPointerCancel={clear}
      onPointerMove={event => showAt(event.currentTarget, event.clientX, event.clientY)}
      onPointerDown={event => showAt(event.currentTarget, event.clientX, event.clientY)}>
      {children}
      {crosshairX !== null && <span aria-hidden="true" className="pointer-events-none absolute z-10 border-l border-dashed border-muted/45"
        style={{ left: `${crosshairX * 100}%`, top: `${plot.top * 100}%`, bottom: `${plot.bottom * 100}%` }} />}
      {tooltip && <ChartTooltip tooltip={tooltip} />}
    </div>
  )
}
