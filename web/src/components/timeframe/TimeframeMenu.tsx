import { ChevronDown, Star } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { Timeframe } from '../../api/types'
import { useDismissableLayer } from '../../hooks/use-dismissable-layer'
import { sortTimeframes } from '../../replay/timeframe'
import { INTERVAL_GROUPS, intervalLabel, timeframePreferenceStore, visiblePins } from '../../replay/timeframe-preferences'
import { useTimeframePreferences } from './use-timeframe-preferences'
import './interval-menu.css'

interface TimeframeMenuProps {
  active: Timeframe
  onSelect: (timeframe: Timeframe) => void
  hasSecondsData?: boolean
}

function IntervalPanel({ active, onSelect, hasSecondsData = false, trigger, onDismiss }: TimeframeMenuProps & {
  trigger: RefObject<HTMLButtonElement | null>
  onDismiss: (returnFocus: boolean) => void
}) {
  const prefs = useTimeframePreferences()
  const { starredTimeframes, customTimeframes } = prefs
  const pins = visiblePins(prefs, true)
  const menu = useRef<HTMLDivElement>(null)
  const anchors = useMemo(() => [trigger], [trigger])
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  useDismissableLayer({ open: true, layerRef: menu, additionalRefs: anchors, onDismiss: reason => onDismiss(reason === 'escape') })
  useLayoutEffect(() => {
    const node = menu.current
    const anchor = trigger.current
    if (!node || !anchor) return
    const position = () => {
      const rect = anchor.getBoundingClientRect()
      node.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - node.offsetWidth - 6)) + 'px'
      const top = rect.bottom + node.offsetHeight + 8 > window.innerHeight && rect.top >= node.offsetHeight + 8 ? rect.top - node.offsetHeight - 4 : rect.bottom + 4
      node.style.top = Math.max(4, Math.min(top, window.innerHeight - node.offsetHeight - 4)) + 'px'
    }
    position()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position)
    observer?.observe(node)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [trigger])
  useLayoutEffect(() => {
    const current = menu.current?.querySelector<HTMLButtonElement>('[aria-current="true"]:enabled')
    ;(current ?? menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled,[role="menuitemradio"]:enabled'))?.focus({ preventScroll: true })
  }, [])
  const choose = (value: Timeframe) => { onSelect(value); onDismiss(true) }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = timeframePreferenceStore.applyInterval(draft, hasSecondsData)
    if (result.ok) choose(result.value)
    else setError(result.error)
  }
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled,[role="menuitemradio"]:enabled'))
    if (!items.length) return
    event.preventDefault()
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
    items[(current + delta + items.length) % items.length].focus()
  }
  const extra = useMemo(() => [...new Set([...customTimeframes, ...starredTimeframes, active])], [customTimeframes, starredTimeframes, active])
  const rect = trigger.current!.getBoundingClientRect()
  return createPortal(
    <div ref={menu} role="menu" aria-label="Timeframes" className="tv-interval-menu" onKeyDown={moveFocus} style={{ left: rect.left, top: rect.bottom + 4 }}>
      {INTERVAL_GROUPS.map(({ title, unit, values }) => {
        const list = sortTimeframes([...new Set<Timeframe>([...values, ...extra.filter(value => value.endsWith(unit))])])
        const disabled = unit === 's' && !hasSecondsData
        return <div key={unit} role="group" data-unit={title} aria-label={title} className="tv-interval-row">
          <span className="tv-interval-label">{title}</span>
          <div className="tv-interval-values">{list.map(value => {
            const starred = pins.includes(value)
            return <span className="tv-interval-chip" key={value}>
              <button type="button" role="menuitem" disabled={disabled} aria-label={value} aria-current={active === value ? true : undefined} onClick={() => choose(value)}>{value === '1d' ? <span className="daily-unit">D</span> : intervalLabel(value)}</button>
              <button type="button" className="tv-interval-star" disabled={disabled} aria-label={`${starred ? 'Unstar' : 'Star'} ${value}`} aria-pressed={starred} title="Favourite" onClick={() => timeframePreferenceStore.toggleStar(value)}><Star size={14} aria-hidden="true" fill={starred ? 'currentColor' : 'none'} /></button>
            </span>
          })}</div>
        </div>
      })}
      {(['Weeks', 'Months'] as const).map(title => {
        const unit = title === 'Weeks' ? 'w' : 'M'
        const menu = sortTimeframes([...new Set<Timeframe>([`1${unit}`, ...extra.filter(value => value.endsWith(unit))])])
        return <div key={title} className="tv-interval-row" role="group" aria-label={title}>
          <span className="tv-interval-label">{title}</span>
          <div className="tv-interval-values">{menu.map(value => <span className="tv-interval-chip" key={value}>
            <button type="button" role="menuitemradio" aria-checked={active === value} aria-current={active === value || undefined} onClick={() => choose(value)}>{intervalLabel(value)}</button>
            <button type="button" className="tv-interval-star" aria-label={(pins.includes(value) ? 'Unstar ' : 'Star ') + value} aria-pressed={pins.includes(value)} onClick={() => timeframePreferenceStore.toggleStar(value)}><Star size={14} aria-hidden="true" fill={pins.includes(value) ? 'currentColor' : 'none'} /></button>
          </span>)}</div>
        </div>
      })}
      <form className="tv-interval-row" onSubmit={submit}>
        <label className="tv-interval-label" htmlFor="tv-custom-interval">Custom</label>
        <input id="tv-custom-interval" placeholder="e.g. 7m, 2h, 3d, 30s" autoComplete="off" value={draft} onChange={event => { setDraft(event.target.value); setError('') }} aria-invalid={!!error} />
        <button className="tv-interval-apply" type="submit">Apply</button>
      </form>
      {error && <p role="alert" className="tv-interval-error">{error}</p>}
      <p className="tv-interval-note">Minutes through months use 1-minute history. {hasSecondsData ? 'Seconds use recorded 5-second bars.' : 'Seconds require 5-second history for this symbol.'}</p>
    </div>, document.body,
  )
}

export function TimeframeMenu(props: TimeframeMenuProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const dismiss = (returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) trigger.current?.focus()
  }
  return <>
    <button ref={trigger} type="button" aria-label="Timeframe menu" title="All intervals and bar types" aria-expanded={open} aria-haspopup="menu" className="tv-interval-trigger" onClick={() => setOpen(!open)} onKeyDown={event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true) }
    }}>
      <span className="current-interval">{intervalLabel(props.active)}</span><ChevronDown size={13} aria-hidden="true" />
    </button>
    {open && <IntervalPanel {...props} trigger={trigger} onDismiss={dismiss} />}
  </>
}
