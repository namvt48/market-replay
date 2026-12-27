import { useEffect, useState } from 'react'
import type { ChartBarTicks } from '../../api/types'
import { formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { inspectionWindow, type Stage } from '../../review/jump-to-trade'
import type { ReviewTrade } from '../../review/types'
import { useUiStore } from '../../store/ui-store'

export async function captureInspection(): Promise<string> {
  const source = document.querySelector<SVGSVGElement>('section[data-inspection-chart] svg')
  if (!source) throw new Error('Wait for the inspection window to load.')
  const clone = source.cloneNode(true) as SVGSVGElement
  clone.setAttribute('width', '1260')
  clone.setAttribute('height', '288')
  const groups = source.querySelectorAll('g')
  clone.querySelectorAll('g').forEach((g, i) => g.setAttribute('color', getComputedStyle(groups[i]).color))
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone))
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 1260
  canvas.height = 288
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Image capture unavailable')
  ctx.fillStyle = getComputedStyle(source.closest('section')!).backgroundColor
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0)
  return canvas.toDataURL('image/png')
}

interface Props { trade: ReviewTrade; timezone: ChartTimezone }

export function InspectionChart({ trade, timezone }: Props) {
  const [stage, setStage] = useState<Stage>('Exit')
  return <InspectionWindow key={trade.id + ':' + stage} trade={trade} stage={stage} setStage={setStage} timezone={timezone} />
}

// A newly selected stage must never paint or capture the previous window.
function InspectionWindow({ trade, stage, setStage, timezone }: Props & { stage: Stage; setStage: (next: Stage) => void }) {
  const [bars, setBars] = useState<ChartBarTicks[] | null>(null)
  const [error, setError] = useState('')
  const blind = useUiStore((s) => s.blindReplay)
  useEffect(() => {
    const controller = new AbortController()
    void inspectionWindow(trade, stage, controller.signal).then((data) => {
      if (!controller.signal.aborted) setBars(data)
    }, () => {
      if (!controller.signal.aborted) setError('History unavailable for this instrument.')
    })
    return () => controller.abort()
  }, [stage, trade])
  return <section data-inspection-chart className="shrink-0 border-b border-line bg-chart px-4 pb-2" aria-label="Read-only chart">
    <div className="mb-2 flex flex-wrap items-center gap-1 border-b border-line text-ui-table">
      {(['Before', 'Entry', 'Midpoint', 'Exit'] as const).map((key) => <button type="button" key={key} onClick={() => setStage(key)} aria-pressed={stage === key} className="min-h-(--ui-row) border-b-2 border-transparent px-2 font-medium text-muted hover:text-ink aria-pressed:border-active-bright aria-pressed:text-active-bright">{key}</button>)}
      <span className="ml-auto py-1 text-ui-meta text-muted">Read only · ticks{bars?.length ? ' · ' + formatChartTime(bars[bars.length - 1].time, timezone, !blind, true) : ''}</span>
    </div>
    {bars?.length ? <Candles bars={bars} trade={trade} stage={stage} /> : <p className="grid min-h-20 place-items-center px-3 text-ui-body text-muted" role={error ? 'alert' : 'status'}>{error || (bars ? 'No history through this point.' : 'Loading chart…')}</p>}
  </section>
}

function Candles({ bars, trade, stage }: { bars: ChartBarTicks[]; trade: ReviewTrade; stage: Stage }) {
  const levels = [stage !== 'Before' ? trade.entryPriceTicks : null, stage === 'Exit' ? trade.exitPriceTicks : null]
  // Executions outside this window must not flatten the visible candles.
  let min = bars[0].lowTicks
  let max = bars[0].highTicks
  for (const bar of bars) {
    min = Math.min(min, bar.lowTicks)
    max = Math.max(max, bar.highTicks)
  }
  const y = (price: number) => min === max ? 72 : 10 + (max - price) * 122 / (max - min)
  const label = (price: number) => price > max ? 12 : price < min ? 132 : y(price)
  const plotWidth = stage === 'Before' ? 630 : 490
  const step = plotWidth / bars.length
  return <svg role="img" aria-label={trade.symbol + ' · ' + stage + ' · Execution window'} className="mx-auto w-full max-w-[min(100%,105dvh)]" viewBox="0 0 630 144">
    <g className="text-line" stroke="currentColor" strokeDasharray="3 4"><path d={`M0 36H${plotWidth} M0 72H${plotWidth} M0 108H${plotWidth}`} /></g>
    {bars.map((bar, i) => {
      const x = (i + 0.5) * step
      return <g key={bar.time} stroke="currentColor" className={bar.closeTicks >= bar.openTicks ? 'text-profit-bright' : 'text-loss-bright'}>
        <path d={'M' + x + ',' + y(bar.highTicks) + ' V' + y(bar.lowTicks)} />
        <path strokeLinecap="square" strokeWidth={Math.min(6, step * 0.56)} d={'M' + x + ',' + y(bar.openTicks) + ' V' + y(bar.closeTicks)} />
      </g>
    })}
    {levels.map((price, i) => price !== null && <g key={i} className={i ? 'text-ink' : 'text-active-bright'}>
      {price >= min && price <= max && <path stroke="currentColor" strokeDasharray="4 3" d={'M0,' + y(price) + ' H' + plotWidth} />}
      <text x="624" textAnchor="end" y={i && levels[0] !== null && Math.abs(label(price) - label(levels[0])) < 16
        ? label(levels[0]) + (label(levels[0]) > 74 ? -14 : 22) : label(price) + 4} fill="currentColor" fontSize="11" fontFamily="monospace">
        {price > max ? '↑ ' : price < min ? '↓ ' : ''}{i ? 'Exit ' : 'Entry '}{price}
      </text>
    </g>)}
  </svg>
}
