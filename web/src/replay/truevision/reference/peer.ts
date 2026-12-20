import spans from './es-spans.json'
import type { ChartBarTicks } from '../../../api/types'

// Source: levels-profiles-inputs/peer-vix.json.gz, cme|ES on the cme|NQ replay.
export function feedStatus(id: string, symbol: string, tf: string, at: number) {
  if (id !== 'TV_SSMT' || symbol !== 'NQ' || tf !== '1m') return
  const minute = Math.floor(at / 60) * 60, closed = Math.floor((at - 55) / 60) * 60
  if (spans.some(([first, last]) => closed >= first && minute <= last)) return 'ready' as const
}

export function feedExample(id: string, symbol: string, tf: string) {
  const at = spans[spans.length - 1][1] + 55
  return feedStatus(id, symbol, tf, at) ? at : undefined
}

let cache: Promise<ChartBarTicks[]> | undefined
export async function loadFeed(id: string, symbol: string, tf: string, at: number, from: number) {
  if (!feedStatus(id, symbol, tf, at)) return
  cache ??= import('./es-1m.json').then(({default:rows}) => rows.map(([time,o,h,l,c,volume]) => ({time, openTicks:o*4, highTicks:h*4, lowTicks:l*4, closeTicks:c*4, volume})))
  const bars = await cache, closed = Math.floor((at - 55) / 60) * 60
  // Native SSMT carries the last preceding peer bar across an exchange gap.
  const lower = (time: number) => { let i=0,j=bars.length; while(i<j){const m=(i+j)>>>1; if(bars[m].time<time)i=m+1;else j=m} return i }
  return { peerBars: bars.slice(Math.max(0,lower(from)-1),lower(closed+1)), feedNote:'ES · TrueVision recorded closed minutes' }
}
