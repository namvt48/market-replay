import { useId, type ReactElement } from 'react'
import type { DrawingAppearance, DrawingAppearancePatch, DrawingVisibilityUnit } from '../../replay/drawing-appearance'

interface DrawingPropertyPanelProps {
  drawing: DrawingAppearance
  onChange: (patch: DrawingAppearancePatch) => void
}

const VISIBILITY_ROWS: readonly { unit: DrawingVisibilityUnit; label: string; domainMax: number }[] = [
  { unit: 'seconds', label: 'Seconds', domainMax: 59 },
  { unit: 'minutes', label: 'Minutes', domainMax: 59 },
  { unit: 'hours', label: 'Hours', domainMax: 24 },
  { unit: 'days', label: 'Days', domainMax: 366 },
  { unit: 'weeks', label: 'Weeks', domainMax: 52 },
  { unit: 'months', label: 'Months', domainMax: 12 },
]

const PANEL_INPUT = 'field-input disabled:cursor-not-allowed disabled:text-dim'

export function DrawingCoordinatesPanel({ drawing, onChange }: DrawingPropertyPanelProps): ReactElement {
  const fieldId = useId()
  const coordinates = drawing.coordinates ?? []
  return (
    <div className="space-y-3">
      {coordinates.map((coordinate, index) => {
        const priceError = !Number.isFinite(coordinate.price)
        const barError = !Number.isSafeInteger(coordinate.bar) || coordinate.bar < 0 ||
          (drawing.lastBarIndex !== undefined && coordinate.bar > drawing.lastBarIndex)
        const change = (patch: Partial<typeof coordinate>) => onChange({
          coordinates: coordinates.map((item, n) => n === index ? { ...item, ...patch } : item),
        })
        return (
          <div key={index} className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-center gap-x-2 gap-y-1.5">
            <label htmlFor={`${fieldId}-price-${index}`} className="col-span-2 text-ui-control text-muted">#{index + 1} (price, bar)</label>
            <input
              id={`${fieldId}-price-${index}`}
              aria-label={`Point ${index + 1} price`}
              aria-invalid={priceError}
              type="number"
              step="any"
              value={priceError ? '' : coordinate.price}
              onChange={(event) => change({ price: event.currentTarget.valueAsNumber })}
              className={`${PANEL_INPUT} min-w-0 w-full px-2 font-mono tabular-nums aria-invalid:border-loss`}
            />
            <input
              aria-label={`Point ${index + 1} bar`}
              aria-invalid={barError}
              type="number"
              min="0"
              max={drawing.lastBarIndex}
              step="1"
              value={Number.isFinite(coordinate.bar) ? coordinate.bar : ''}
              onChange={(event) => change({ bar: event.currentTarget.valueAsNumber })}
              className={`${PANEL_INPUT} min-w-0 w-full px-2 font-mono tabular-nums aria-invalid:border-loss`}
            />
            {priceError || barError ? (
              <span role="alert" className="col-span-2 text-ui-meta text-loss-bright">
                {priceError ? 'Enter a price.' : 'Enter a whole bar number starting at 0.'}
                {barError && drawing.lastBarIndex !== undefined ? ` (0–${drawing.lastBarIndex})` : null}
              </span>
            ) : null}
          </div>
        )
      })}
      {coordinates.length === 0 ? <p className="text-ui-body text-muted">Coordinates become available after the drawing is placed.</p> : null}
    </div>
  )
}

export function DrawingVisibilityPanel({ drawing, onChange }: DrawingPropertyPanelProps): ReactElement {
  return (
    <div className="space-y-3">
      {VISIBILITY_ROWS.map(({ unit, label, domainMax }) => {
        const rule = drawing.visibility[unit]
        return (
          <div key={unit} className="grid grid-cols-[5.5rem_1fr_1fr] items-center gap-2 sm:grid-cols-[5.5rem_6.25rem_1fr_6.25rem]">
            <label className="flex cursor-pointer items-center gap-2 text-ui-control">
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(event) => onChange({ visibility: { ...drawing.visibility, [unit]: { ...rule, enabled: event.target.checked } } })}
                className="size-[18px] accent-active"
              />
              {label}
            </label>
            <input
              aria-label={`${label} minimum`}
              type="number"
              min="1"
              value={rule.min}
              onChange={(event) => onChange({ visibility: { ...drawing.visibility, [unit]: { ...rule, min: Math.max(1, Number(event.target.value)) } } })}
              className={`${PANEL_INPUT} min-w-0 font-mono`}
            />
            <div className="drawing-visibility-range hidden sm:block">
              <span className="drawing-visibility-range__track" />
              <input
                aria-label={`${label} minimum range`}
                type="range"
                min="1"
                max={Math.max(domainMax, rule.max)}
                value={rule.min}
                onChange={(event) => onChange({ visibility: { ...drawing.visibility, [unit]: { ...rule, min: Math.min(Number(event.target.value), rule.max) } } })}
              />
              <input
                aria-label={`${label} maximum range`}
                type="range"
                min="1"
                max={Math.max(domainMax, rule.max)}
                value={rule.max}
                onChange={(event) => onChange({ visibility: { ...drawing.visibility, [unit]: { ...rule, max: Math.max(Number(event.target.value), rule.min) } } })}
              />
            </div>
            <input
              aria-label={`${label} maximum`}
              type="number"
              min={rule.min}
              value={rule.max}
              onChange={(event) => onChange({ visibility: { ...drawing.visibility, [unit]: { ...rule, max: Math.max(rule.min, Number(event.target.value)) } } })}
              className={`${PANEL_INPUT} min-w-0 font-mono`}
            />
          </div>
        )
      })}
    </div>
  )
}
