import { z } from 'zod'
import { DetectorFeed } from '../replay/pause-history'
import type { ReplaySession } from '../api/types'
import type { Assignment } from './records'

const range = z.object({ from: z.number().int(), to: z.number().int() })
const symbols = z.array(z.object({ symbol: z.string(), ranges: z.record(z.string(), range) }))
export type FeedRanges = Map<string, Record<string, z.infer<typeof range>>>
export async function feedRanges(): Promise<FeedRanges> {
  const res = await fetch('/api/v1/symbols', { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw Error('Cannot read symbol coverage.')
  return new Map(symbols.parse(await res.json()).map(s => [s.symbol, s.ranges]))
}

export type SessionBounds = Pick<ReplaySession, 'id' | 'symbol' | 'startTs' | 'cursorTs' | 'sealed' | 'kind' | 'status'>
export function reviewFeed(ranges: FeedRanges, session: SessionBounds, symbol: string, pin?: Assignment) {
  const { startTs, cursorTs } = session
  if (session.sealed || session.kind !== 'replay' || session.status === 'active' ||
      !Number.isSafeInteger(startTs) || !Number.isSafeInteger(cursorTs) || startTs <= 0 || cursorTs < startTs || cursorTs > 0xffffffff) {
    throw Error('Invalid review scope.')
  }
  const native = ranges.get(symbol)
  const tf = native?.['5s'] ? '5s' : '1m'
  const coverage = native?.[tf]
  if (!coverage) throw Error('Native history unavailable.')
  if (pin && (pin.sessionId !== session.id || pin.startTs !== startTs || pin.feed !== tf || symbol !== session.symbol)) {
    throw Error('No matching pinned history.')
  }
  const step = tf === '5s' ? 5 : 60
  const coarse = step === 60 && (cursorTs % 60 !== 0 || !!ranges.get(session.symbol)?.['5s'])
  const through = coarse ? Math.floor(cursorTs / 60) * 60 - 60 : cursorTs
  const feed = new DetectorFeed(symbol, step)
  const verify = async () => {
    if (!pin) return
    const res = await fetch('/api/v1/data-version?' + new URLSearchParams({ symbol, tf }), { signal: AbortSignal.timeout(15000) })
    if (!res.ok || (await res.json()).tag !== pin.dataset) throw Error('Dataset no longer matches pin.')
  }
  return { step, feed, through, coverage, verify }
}
