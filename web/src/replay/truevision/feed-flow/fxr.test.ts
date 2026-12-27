import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TVContext } from '../contract'
import { trueVisionDescriptors } from '../registry'
import { runCaptured } from '../run-captured'

const midnight = Date.parse('2026-02-02T00:00:00Z') / 1000
const bar = (time: number) => ({ time, openTicks: 400, lowTicks: 400, highTicks: 401, closeTicks: 401, volume: 10 })
const row = (t: number) => [t, [[400, 1, 2], [401, 2, 5]]]
function context(symbol: string, at = midnight + 55, bars = [bar(midnight)]): TVContext {
  return { symbol, timeframe: '1m', tickSize: .25, bars, dailyBars: [], inputs: {},
    supplemental: { cursorTs: at, localFootprint: true, session: 'eth' } }
}
const run = (id: string, ctx: TVContext) => runCaptured(trueVisionDescriptors.find(d => d.id === id)!, ctx)
afterEach(() => { vi.unstubAllGlobals() })

describe('FXReplay · local M1', () => {
  it('uses Unified instead of the embedded NQ recording on an overlapping day', async () => {
    const t = Date.parse('2026-12-02T10:10:00-05:00') / 1000
    vi.stubGlobal('fetch', async () => Response.json([row(t)]))
    const ctx = context('NQ', t + 55, [bar(t)])
    const result = await run('TV_DELTA', { ...ctx, supplemental: { ...ctx.supplemental, marketSource: 'unified' } })
    expect(result.legend).toContain('Unified')
    expect(result.plots.filter(p => p.key === 'Δ').map(p => p.value)).toEqual([4])
  })
  it('attributes validated trtrade order flow to its own provider', async () => {
    vi.stubGlobal('fetch', async () => Response.json([row(midnight)]))
    const ctx = context('MES')
    const delta = await run('TV_DELTA', { ...ctx, supplemental: { ...ctx.supplemental, marketSource: 'trtrade' } })
    expect(delta.legend).toContain('trtrade')
    expect(delta.plots.filter(p => p.key === 'Δ').map(p => p.value)).toEqual([4])
  })
  it('overlaps adjacent UTC reads for Unified and joins the verified delta across midnight', async () => {
    const start = midnight + 60
    const bars = [bar(midnight - 60), bar(midnight), bar(start)]
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const fetchDay = vi.fn(async (path: string) => {
      if (path.endsWith('2026-02-01')) return Response.json([row(midnight - 60)])
      await blocked
      return Response.json([row(midnight), row(start)])
    })
    vi.stubGlobal('fetch', fetchDay)
    const ctx = context('M2K', start + 55, bars)
    const delta = run('TV_DELTA', { ...ctx, supplemental: { ...ctx.supplemental, marketSource: 'unified' } })
    try { expect(fetchDay).toHaveBeenCalledTimes(2) } finally { release() }
    expect((await delta).plots.filter(p => p.key === 'Δ').map(p => [p.time, p.value])).toEqual([
      [midnight - 60, 4], [midnight, 4], [start, 4],
    ])
  })

  it('shares UTC days, projects only closed minutes and recomputes on rewind', async () => {
    const fetchDay = vi.fn(async (path: string) => Response.json(path.endsWith('2026-02-01')
      ? [row(midnight - 60)] : [row(midnight), [midnight + 60, [[400, 9, 0], [401, 1, 0]]]]))
    vi.stubGlobal('fetch', fetchDay)
    const bars = [bar(midnight - 60), bar(midnight), bar(midnight + 60)]
    const at = (offset: number) => context('ES', midnight + offset, bars.filter(b => b.time <= midnight + offset))
    const [delta, cvd] = await Promise.all([run('TV_DELTA', at(55)), run('TV_CVD', at(55))])
    expect(delta.legend).toContain('FXReplay')
    expect(delta.plots.filter(p => p.key === 'Δ').map(p => p.value)).toEqual([4, 4])
    expect(cvd.plots.map(p => p.value)).toEqual([4, 8])
    expect((await run('TV_CVD', at(115))).plots.map(p => p.value)).toEqual([4, 8, -2])
    expect((await run('TV_CVD', at(54))).plots.map(p => p.value)).toEqual([4])
    expect(fetchDay.mock.calls.map(([path]) => path).sort()).toEqual([
      '/api/v1/flow?symbol=ES&day=2026-02-01', '/api/v1/flow?symbol=ES&day=2026-02-02'])
  })
  it('sums verified closed minutes by chart timestamp for H1, M15 and M5; rewinds the developing bucket', async () => {
    const start = Date.parse('2026-02-03T09:30:00-05:00') / 1000
    const minutes = Array.from({length: 61}, (_, i) => bar(start + i * 60))
    const get = vi.fn(async () => Response.json([...minutes.slice(0, 60).map(b => row(b.time)),
      [minutes[60].time, [[400, 6, 0], [401, 4, 0]]]]))
    vi.stubGlobal('fetch', get)
    for (const [tf, size] of [['1h', 60], ['15m', 15], ['5m', 5]] as const) {
      const charts = [{ ...bar(start), volume: size * 10 }, bar(start + size * 60)]
      const ctx = context('NQ', start + size * 60 + 55, charts)
      const input = { ...ctx, timeframe: tf, supplemental: { ...ctx.supplemental, session: 'rth', marketSource: 'unified', minuteBars: minutes } }
      const stats = await run('DC_STATS', { ...input, inputs: { ratio: true, cot: true } })
      expect(stats.draws[0].style.tvFlow).toMatchObject({ options: { delta: true }, list: [
        { timestamp: start * 1000, volume: size * 10, delta: size * 4 }, { delta: size === 60 ? -10 : 4 }],
        prepared: [{ q: { hi: .4, lo: 2 } }, { q: { hi: size === 60 ? 0 : .4 } }] })
      expect(stats.legend).toContain('COT unavailable')
      expect(stats.legend).toContain('Unified')
      const rewind = await run('TV_DELTA', { ...input, supplemental: { ...input.supplemental, cursorTs: start + size * 60 + 54 } })
      expect(rewind.plots.filter(p => p.key === 'Δ').map(p => [p.time, p.value])).toEqual([[start, size * 4]])
    }
    expect(get).toHaveBeenCalledTimes(1)
  })
  it('does not bridge missing M1, a missing whole chart bar or a mismatched ladder, even if total volume matches', async () => {
    const start = Date.parse('2026-02-04T10:00:00-05:00') / 1000
    const minutes = Array.from({length: 15}, (_, i) => bar(start + i * 60))
    vi.stubGlobal('fetch', async () => Response.json(minutes.map((b, i) => i === 7 ? [b.time, [[400, 5, 5]]] : row(b.time))))
    const charts = [0, 300, 600].map(t => ({ ...bar(start + t), volume: 50 }))
    const frame = (bars = charts, minuteBars = minutes, at = start + 895): TVContext => ({
      ...context('NQ', at, bars), timeframe: '5m', supplemental: { cursorTs: at, localFootprint: true, marketSource: 'unified', minuteBars },
    })
    const cvd = async (c: TVContext) => (await run('TV_CVD', c)).plots.map(p => [p.time, p.value])
    expect(await cvd(frame())).toEqual([[start + 600, 20]])
    expect(await cvd(frame([charts[0], charts[2]]))).toEqual([[start + 600, 20]])
    expect(await cvd(frame(charts.slice(0, 2), minutes, start + 595))).toEqual([])
    expect(await cvd(frame([{ ...charts[2], volume: 40 }], minutes.filter((_, i) => i !== 12)))).toEqual([])
    for (const bad of [{ volume: 49 }, { lowTicks: 399 }, { highTicks: 402 }, { closeTicks: 400 }, { openTicks: 401 }]) {
      expect(await cvd(frame([{ ...charts[2], ...bad }]))).toEqual([])
    }
    expect((await run('TV_DELTA', frame([charts[0]]))).legend).toContain('No feed')
  })
  it('keeps only RTH minutes across the shortened closing H1 and accepts an in-progress H1 at the next open', async () => {
    const prior = Date.parse('2026-02-05T15:30:00-05:00') / 1000
    const next = Date.parse('2026-02-06T09:30:00-05:00') / 1000
    const closed = Array.from({ length: 30 }, (_, i) => bar(prior + i * 60))
    const current = [bar(next), bar(next + 60)]
    const minuteBars = [...closed, bar(prior + 1800), bar(next - 60), ...current]
    vi.stubGlobal('fetch', async (url: string) => Response.json((url.endsWith('2026-02-05') ? closed : current).map(b => row(b.time))))
    const ctx: TVContext = { ...context('NQ'), timeframe: '1h', bars: [{ ...bar(prior), volume: 300 }, { ...bar(next), volume: 20 }],
      supplemental: { localFootprint: true, session: 'rth', marketSource: 'unified', minuteBars, cursorTs: next + 120 } }
    expect((await run('TV_BIDASK', ctx)).plots.map(p => p.value)).toEqual([210, 14, -90, -6])
    const gap = { ...ctx, supplemental: { ...ctx.supplemental, minuteBars: minuteBars.slice(0, -1) } }
    expect((await run('TV_BIDASK', gap)).plots).toEqual([])
  })
  it('uses tick units for Max Levels, VP and Plan; respects opt-out', async () => {
    const fetchDay = vi.fn(async () => Response.json([row(midnight)]))
    vi.stubGlobal('fetch', fetchDay)
    const ctx = context('NQ')
    for (const id of ['TV_PROFILE', 'TV_OFPLAN']) {
      expect((await run(id, { ...ctx, inputs: { useFootprint: false } })).legend ?? '').not.toContain('FXReplay')
    }
    expect(fetchDay).not.toHaveBeenCalled()
    const max = await run('TV_MAXLV', ctx)
    expect(max.draws[0]?.style?.tvFlow).toMatchObject({ prepared: [{ p: 100.25, v: 7 }] })
    const vp = await run('TV_PROFILE', ctx)
    expect(vp.legend).toContain('bid/ask footprint')
    expect(vp.legend).toContain('FXReplay')
    expect((await run('TV_OFPLAN', ctx)).legend).toContain('FXReplay')
    expect(fetchDay).toHaveBeenCalledTimes(1)
  })
  it('publishes settled Plan profiles only for fully matched sessions and bounds the history window', async () => {
    const start = Date.parse('2026-02-08T23:00:00Z') / 1000
    const session = Array.from({ length: 1380 }, (_, i) => bar(start + i * 60))
    const current = start + 86400
    const bars = [bar(start - 10 * 86400), ...session, bar(current)]
    const fetchDay = vi.fn(async (path: string) => {
      const day = Date.parse(path.split('day=')[1] + 'T00:00:00Z') / 1000
      return Response.json(bars.filter(b => b.time >= day && b.time < day + 86400).map(b => row(b.time)))
    })
    vi.stubGlobal('fetch', fetchDay)
    const ctx = context('NQ', current + 55, bars)
    const levels = async (c: TVContext) => {
      const result = await run('TV_PLAN', c)
      const plan = result.draws[0].style.tvLevels as { data: { levels: { name: string; p: number }[] } }
      return plan.data.levels.filter(l => l.name.includes('POC')).map(l => [l.name, l.p])
    }
    expect(await levels(ctx)).toEqual(expect.arrayContaining([['ETH POC today', 100], ['W POC wk 02-09', 100]]))
    expect(await levels({ ...ctx, bars: bars.with(1, { ...session[0], volume: 9 }) })).toEqual([])
    expect(await levels({ ...ctx, inputs: { useFootprint: false } })).toEqual([])
    expect(fetchDay).toHaveBeenCalledTimes(2)
  })
  it('rejects a ladder whose inside ticks do not include the open or close', async () => {
    vi.stubGlobal('fetch', async () => Response.json([[midnight, [[400, 2, 0], [405, 0, 8]]]]))
    const ctx = context('YM', midnight + 55, [{ ...bar(midnight), highTicks: 405 }])
    expect((await run('TV_DELTA', ctx)).plots).toEqual([])
  })
  it('leaves the default app, NQTV, recordings, tape, and frames without M1 history alone', async () => {
    const fetchDay = vi.fn()
    vi.stubGlobal('fetch', fetchDay)
    const ctx = context('YM')
    expect((await run('TV_DELTA', { ...ctx, supplemental: { cursorTs: midnight + 55 } })).plots).toEqual([])
    await run('TV_DELTA', { ...ctx, timeframe: '5m' })
    await run('TV_DELTA', context('NQTV'))
    await run('TV_BIG', ctx)
    const pin = Date.parse('2026-12-02T15:10:00Z') / 1000
    expect((await run('TV_DELTA', context('NQ', pin + 55, [bar(pin)]))).legend).toContain('TrueVision NQ')
    expect(fetchDay).not.toHaveBeenCalled()
  })
  it('never bridges missing minutes or uses a mismatched ladder as bar delta', async () => {
    vi.stubGlobal('fetch', async () => Response.json([row(midnight), row(midnight + 120)]))
    const ctx = context('MNQ', midnight + 175, [bar(midnight), bar(midnight + 60), bar(midnight + 120)])
    const cvd = await run('TV_CVD', ctx)
    expect(cvd.plots.map(p => p.value)).toEqual([4])
    expect(cvd.legend).toContain('partial')
    const missingBar = context('MNQ', midnight + 175, [bar(midnight), bar(midnight + 120)])
    expect((await run('TV_CVD', missingBar)).plots.map(p => p.value)).toEqual([4])
    for (const bad of [{ volume: 9 }, { lowTicks: 399 }, { highTicks: 402 }]) {
      const r = await run('TV_DELTA', context('MNQ', midnight + 55, [{ ...bar(midnight), ...bad }]))
      expect(r.plots).toEqual([])
      expect(r.legend).toContain('No feed')
    }
  })
  it('negative-caches an absent day without manufacturing zeros', async () => {
    const fetchDay = vi.fn(async () => new Response(null, { status: 404 }))
    vi.stubGlobal('fetch', fetchDay)
    for (const id of ['TV_DELTA', 'TV_CVD']) expect((await run(id, context('MES'))).plots).toEqual([])
    expect(fetchDay).toHaveBeenCalledTimes(1)
  })
  it('rejects invalid days rather than caching corrupt rows', async () => {
    for (const data of [[row(midnight - 60)], [row(midnight), row(midnight)], [row(midnight + 1)],
      [[midnight, [[400, -1, 1]]]], [[midnight, [[400, 1, 2], [400, 2, 5]]]], [[midnight, [[400, 1.5, 8.5]]]]]) {
      vi.stubGlobal('fetch', async () => Response.json(data))
      await expect(run('TV_DELTA', context('RTY'))).rejects.toThrow('Invalid FXReplay')
    }
  })
})
