import { recorder, type FilmRequest } from './film-data'
import { feedRanges, reviewFeed } from './review-feed'

export async function buildFilm({ session, pin, symbol, event }: FilmRequest) {
  const { step, feed, through, verify } = reviewFeed(await feedRanges(), session, symbol, pin)
  const decision = event.kind === 'decision'
  const fills = decision ? [] : event.fills
  const minutes = decision ? 0 : event.afterMinutes
  const at = decision ? event.bar.ts : fills[0].entryTs
  const end = decision ? event.bar.ts : fills.at(-1)!.exitTs
  if (at % step || end > through || end < at || (decision ? event.at < at || event.at > session.cursorTs : at < session.startTs)) {
    throw Error('Event outside confirmed replay history.')
  }
  const to = Math.min(through, end + minutes * 60)
  const film = recorder(step, fills, minutes)
  // Include the preceding session when entry follows a weekend or a holiday.
  const lookback = Math.min(19999, Math.floor(4 * 86400 / step))
  const first = Math.max(step, at - lookback * step)
  for (let start = first; start <= to; start += 20000 * step) {
    const page = await feed.read(start, Math.min(to, start + 19999 * step))
    const offset = start === first ? Math.max(0, page.findIndexAtOrAfter(at) - 60) : 0
    for (let i = offset; i < page.count; i++) film.push(page.at(i)!)
  }
  await verify()
  const result = film.finish()
  if (decision) {
    const b = result.scenes[0].bars.at(-1)!, original = event.bar
    if (b.ts !== at || b.openTicks !== original.openTicks || b.lowTicks !== original.lowTicks ||
        b.highTicks !== original.highTicks || b.closeTicks !== original.closeTicks) throw Error('History differs from saved decision.')
  }
  return result
}

self.onmessage = async ({ data }: MessageEvent<FilmRequest>) => {
  try { self.postMessage({ value: await buildFilm(data) }) }
  catch (error) { self.postMessage({ error: String(error) }) }
}
