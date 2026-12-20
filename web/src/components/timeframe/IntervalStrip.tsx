import { useRef } from 'react'
import { useAppearance } from '../../store/appearance'
import type { Timeframe } from '../../api/types'
import { sortTimeframes } from '../../replay/timeframe'
import { intervalLabel, timeframePreferenceStore, visiblePins } from '../../replay/timeframe-preferences'
import { useTimeframePreferences } from './use-timeframe-preferences'
import { TimeframeMenu } from './TimeframeMenu'

interface Props {
  active: Timeframe
  onSelect: (value: Timeframe) => void
  hasSecondsData: boolean
}

export function IntervalStrip({ active, onSelect, hasSecondsData }: Props) {
  const { timeframeStyle } = useAppearance()
  const preferences = useTimeframePreferences()
  const pinned = visiblePins(preferences, hasSecondsData)
  const values = pinned.includes(active) ? pinned : [...pinned, active]
  const ordered = preferences.manualOrder ? values : sortTimeframes(values)
  const drag = useRef<Timeframe | null>(null)
  return <nav data-format={timeframeStyle} className="interval-strip" aria-label="Chart timeframe">
    <div className="interval-scroll">
      {ordered.map(value => {
        const starred = pinned.includes(value)
        const index = pinned.indexOf(value)
        return <button type="button" key={value} className="tv-interval-trigger"
          ref={node => {
            if (!node || value !== active) return
            const strip = node.parentElement!
            const offset = node.getBoundingClientRect().left - strip.getBoundingClientRect().left
            if (offset < 0) strip.scrollLeft += offset
            else if (offset + node.offsetWidth > strip.clientWidth) strip.scrollLeft += offset + node.offsetWidth - strip.clientWidth
          }}
          aria-label={value} aria-pressed={active === value} draggable={starred}
          title={intervalLabel(value) + (starred ? ' · Drag or Alt + arrows to reorder · Double-click to unpin' : ' · Double-click to pin')}
          onClick={() => onSelect(value)} onDoubleClick={() => timeframePreferenceStore.toggleStar(value)}
          onDragStart={event => { drag.current = value; event.dataTransfer.setData('text/plain', value); event.dataTransfer.effectAllowed = 'move' }}
          onDragOver={event => { if (starred && drag.current) event.preventDefault() }}
          onDrop={event => {
            if (!starred || !drag.current) return
            event.preventDefault()
            timeframePreferenceStore.movePin(drag.current, value)
            drag.current = null
          }}
          onDragEnd={() => { drag.current = null }}
          onKeyDown={event => {
            if (!starred || !event.altKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return
            event.preventDefault()
            const target = pinned[index + (event.key === 'ArrowLeft' ? -1 : 1)]
            if (target) timeframePreferenceStore.movePin(value, target)
          }}>{intervalLabel(value).slice(0,-1)}<span>{intervalLabel(value).slice(-1)}</span></button>
      })}
    </div>
    <TimeframeMenu active={active} onSelect={onSelect} hasSecondsData={hasSecondsData} />
  </nav>
}
