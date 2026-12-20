import { useEffect, useState } from 'react'
import { fetchChartBarsAt } from '../../api/client'
import type { ChartBarTicks } from '../../api/types'
import { useReplaySelector } from '../../replay/use-replay'

interface Props { at: number; symbol: string; image?: string }

export function TimelinePreview({ at, symbol, image }: Props) {
  const symbols = useReplaySelector(s => s.symbols)
  const market = symbols.find(s => s.symbol === symbol)
  const feed = market?.ranges['5s'] ? '5s' : '1m'
  const [bars, setBars] = useState<ChartBarTicks[]>()
  const [failed, setFailed] = useState('')
  useEffect(() => {
    if (!market || (image && image !== failed)) return
    const request = new AbortController()
    // Scrubbing never calls seek. Bound both the server query and the reply to
    // the selected base bar, not a full minute still forming on a 5s tape.
    const timer = setTimeout(() => {
      void fetchChartBarsAt(symbol, feed, at, 48, 0, at, request.signal).then(rows => {
        if (!request.signal.aborted) setBars(rows.filter(b => b.time <= at))
      }, () => { if (!request.signal.aborted) setBars([]) })
    }, 120)
    return () => { clearTimeout(timer); request.abort() }
  }, [at, symbol, market, feed, image, failed])
  if (image && image !== failed) return <img className="rt-shot" alt="Recorded event frame" src={image} onError={() => setFailed(image)} />
  if (!market || bars?.length === 0) return <p role="status">Historical preview unavailable at this time.</p>
  if (!bars) return <p role="status">Loading candle preview…</p>
  const last = bars[bars.length - 1]
  const low = Math.min(...bars.map(b => b.lowTicks)), high = Math.max(...bars.map(b => b.highTicks))
  const y = (p: number) => 8 + (high - p) * 110 / Math.max(high - low, 1)
  return <figure>
    {image && <p role="alert">Frame unavailable. Showing market history instead.</p>}
    <svg viewBox="0 0 400 126" role="img" aria-label="Base candles through selected time">
      {bars.map((b, i) => {
        const x = 394 - (bars.length - 1 - i) * 8
        return <g key={b.time} className={b.closeTicks >= b.openTicks ? 'text-profit-bright' : 'text-loss-bright'}>
          <line stroke="currentColor" x1={x} x2={x} y1={y(b.highTicks)} y2={y(b.lowTicks)} />
          <rect fill="currentColor" x={x - 2.5} width={5} y={y(Math.max(b.openTicks, b.closeTicks))} height={Math.max(1, Math.abs(y(b.openTicks) - y(b.closeTicks)))} />
        </g>
      })}
    </svg>
    <figcaption>{feed} · {new Date(last.time * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC · {last.closeTicks} ticks</figcaption>
  </figure>
}
