import { afterEach, expect, it, vi } from 'vitest'
import { trueVisionDescriptors } from '../registry'
import { runCaptured } from '../run-captured'
import type { TVContext } from '../contract'
import { readArchive } from './read'
import { archiveHint } from './coverage'

const start = Date.parse('2026-12-24T10:00:00-05:00') / 1000
const bar = (time: number) => ({ time, openTicks: 800, closeTicks: 800, highTicks: 801, lowTicks: 799, volume: 30 })
function context(at: number): TVContext {
  return { symbol: 'NQ', timeframe: '1m', tickSize: .25, inputs: {}, bars: [bar(at - at % 60)], dailyBars: [],
    supplemental: { marketSource: 'trtrade', cursorTs: at, session: 'eth' } }
}
const run = (id: string, ctx: TVContext) => runCaptured(trueVisionDescriptors.find(s => s.id === id)!, ctx)
afterEach(() => vi.unstubAllGlobals())

it('does not import a recorded pack into an uncovered trtrade session', async () => {
  const ctx = context(Date.parse('2026-12-02T10:10:55-05:00') / 1000)
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
  const result = await run('TV_BIG', ctx)
  expect(result.draws).toEqual([])
  expect(result.legend).toContain('No feed')
})

it('uses VPS grouped trades on Unified and never imports the embedded recording on a missing block', async () => {
  const t = Date.parse('2026-12-02T10:10:55-05:00') / 1000
  const input = context(t)
  const unified = { ...input, supplemental: { ...input.supplemental, marketSource: 'unified' } }
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url)
    return new Response(null, { status: 404 })
  })
  await expect(run('TV_BIG', unified)).rejects.toThrow('VPS')
  expect(requests.some(url => url.startsWith('/api/v1/reference/'))).toBe(true)
})

it('runs the worker path with only released trtrade prints and hides them on rewind', async () => {
  const observed = start + 86400
  const orders = [[start + 4, 200, 90, 1, 2, 0, 200, 200], [start + 59.2, 200, 65, 0, 3, 0, 200, 200]]
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('kind=big&day=2026-12-24')
    ? Response.json([{ observed, data: orders }]) : new Response(null, { status: 404 }))
  const result = await run('TV_BIG2', context(start + 59))
  expect(result.draws[0]?.style.tvFlow).toMatchObject({ feed: { big: orders } })
  expect(result.legend).toContain('trtrade')
  expect((await run('TV_BIG2', context(start + 3))).draws).toEqual([])
})

it('retains sparse grouped orders in the same ETH session but not a previous or future session', () => {
  const event = Date.parse('2026-12-23T23:59:58-05:00') / 1000
  const coverage: Parameters<typeof archiveHint>[3] = [['NQ', 'big', '2026-12-23', event, event]]
  expect(archiveHint('TV_BIG', 'NQ', event + 600, coverage)).toContain('grouped trades')
  expect(archiveHint('TV_BIG', 'NQ', event - 1, coverage)).toBeUndefined()
  expect(archiveHint('TV_BIG', 'NQ', event + 86400, coverage)).toBeUndefined()
})
it('projects archived groups onto intraday bars with real minute odds, skipping missing chart and source minutes', async () => {
  const t = Date.parse('2026-12-23T10:00:00-05:00') / 1000
  const order = (stamp: number) => [stamp, 200, 90, 1, 2, 0, 200, 200]
  const orders = [t + 1, t + 61, t + 301, t + 600.5, t + 602].map(order)
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('kind=big&day=2026-12-23')
    ? Response.json([{ observed: t + 86400, data: orders }]) : new Response(null, { status: 404 }))
  const ctx = context(t + 601)
  const minuteBars = [bar(t), bar(t + 300), bar(t + 600)]
  const input: TVContext = { ...ctx, timeframe: '5m', bars: [bar(t), bar(t + 600)],
    supplemental: { ...ctx.supplemental, marketSource: 'unified', minuteBars } }
  for (const id of ['TV_BIG', 'TV_BIG2', 'TV_BIG3']) {
    const result = await run(id, input)
    expect(result.legend).toContain('trtrade')
    expect(result.draws[0].style.tvFlow).toMatchObject({ seconds: 300, feed: { big: [orders[0], orders[3]],
      ...(id === 'TV_BIG' && { ohlc: [[t, 200, 200.25, 199.75, 200, 30], [t + 600, 200, 200.25, 199.75, 200, 30]] }) } })
  }
  expect((await run('TV_BIG', { ...input, timeframe: '1d' })).legend).toContain('No feed')
  expect((await run('TV_BIG', { ...input, supplemental: { ...input.supplemental, minuteBars: [] } })).legend).toContain('No feed')
})
it('shares pending reads, but does not pin transient failures or invalid envelopes', async () => {
  const get = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(Response.json([{ data: [] }]))
    .mockResolvedValueOnce(Response.json([{ observed: start, data: [[start, 100, 1, 0]] }]))
  vi.stubGlobal('fetch', get)
  const load = () => readArchive('NQ', 'ticks', '2026-12-20')
  await expect(Promise.all([load(), load()])).rejects.toThrow('503')
  await expect(load()).rejects.toThrow('Invalid trtrade snapshot')
  expect((await load())[0].data).toEqual([[start, 100, 1, 0]])
  expect(get).toHaveBeenCalledTimes(3)
})

it('loads every indexed part once, merges overlapping prints and preserves same-stamp multiplicity on rewind', async () => {
  const observed = start+86400, tick = [start+3,200,1,0], last = [start+9,200,2,1]
  const get = vi.fn(async (url:string) => {
    if (url === '/api/v1/trtrade') return Response.json([['NQ','ticks','2026-12-24',start+3,start+9,3]])
    if (url.endsWith('&part=2')) return Response.json([{observed,data:[last]}])
    if (url.endsWith('&part=1')) return Response.json([{observed,data:[tick,tick]}])
    return Response.json([{observed,data:[tick]}])
  })
  vi.stubGlobal('fetch', get)
  // Worker mới: cache index bất biến của phiên 404 ở trên không áp dụng.
  vi.resetModules()
  const { trtradeFlow } = await import('./flow')
  expect(await trtradeFlow('TV_TAPE',context(start+59))).toMatchObject({prints:[tick,tick,last]})
  expect(await trtradeFlow('TV_TAPE',context(start+4))).toMatchObject({prints:[tick,tick]})
  expect(get).toHaveBeenCalledTimes(4)
})

it('rejects a missing shard instead of caching a truncated day, then retries the whole partition', async () => {
  const row = {observed:start,data:[[start,200,1,1]]}
  let missing = true
  vi.stubGlobal('fetch', async (url:string) => {
    if (url === '/api/v1/trtrade') return Response.json([['NQ','ticks','2026-12-24',start,start+1,2]])
    if (!url.endsWith('&part=1')) return Response.json([row])
    return missing ? new Response(null,{status:404}) : Response.json([{...row,data:[[start+1,200,2,1]]}])
  })
  // Index của ngày hai phần này phải thuộc worker riêng, không dùng cache của ca trên.
  vi.resetModules()
  const reader = await import('./read')
  await expect(reader.readArchive('NQ','ticks','2026-12-24')).rejects.toThrow('Missing indexed')
  missing = false
  expect(await reader.readArchive('NQ','ticks','2026-12-24')).toEqual([row,{...row,data:[[start+1,200,2,1]]}])
})
