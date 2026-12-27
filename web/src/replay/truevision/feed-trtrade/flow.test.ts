import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TVContext } from '../contract'
import { studies } from '../flow'
import { trtradeFlow } from './flow'

const archive = vi.hoisted(() => ({ readArchive: vi.fn() }))
vi.mock('./read', () => archive)

const start = Date.parse('2026-12-24T09:30:00-05:00') / 1000
const bar = (time: number) => ({ time, openTicks: 400, highTicks: 401, lowTicks: 399, closeTicks: 400, volume: 10 })
const snapshot = (data: unknown[], n = 0) => ({ observed: start + 86400 + n, data })
function context(at: number, times = [start], extra = {}): TVContext {
  return { symbol: 'NQ', timeframe: '1m', tickSize: .25, bars: times.map(bar), dailyBars: [], inputs: {},
    supplemental: { cursorTs: at, session: 'eth', marketSource: 'trtrade', ...extra } }
}
async function run(id: string, ctx: TVContext) {
  const data = await trtradeFlow(id, ctx)
  return studies.find(s => s.id === id)!.run({ ...ctx, supplemental: { ...ctx.supplemental, ...data } })
}
beforeEach(() => { archive.readArchive.mockReset() })

describe('trtrade · market events', () => {
  it('counts identical fills within a buffer, merges rolling overlap and rewinds at fractional timestamps', async () => {
    const buy = [start + 2.125, 100, 4, 1], sell = [start + 1, 100, 3, 0]
    const last = [start + 59.999, 100, 1, 0]
    const raw = [snapshot([buy, sell, buy]), snapshot([sell, buy, last], 1), snapshot([buy, buy, buy], 2)]
    archive.readArchive.mockResolvedValue(raw)
    const ctx = context(start + 59)
    expect(await trtradeFlow('TV_TAPE', ctx)).toMatchObject({ flowMinute: start, prints: [sell, buy, buy, buy, last] })
    expect((await run('TV_TAPE', ctx)).plots[0].value).toBe(5 / 60)
    const instant = await run('DC_SOTI', context(start + 2.125))
    expect(instant.plots[0].value).toBe(15)
    const stats = await run('DC_MSTAT', context(start + 2.124))
    expect(stats.draws[0].style.tvFlow).toMatchObject({ prepared: { nd: 1, pct: 3 } })
    expect(await trtradeFlow('TV_TAPE', context(start + .99))).toBeUndefined()
    expect(raw[0].data).toEqual([buy, sell, buy])
  })

  it('keeps fill order at equal timestamps, uses only reconciled minutes for delta wicks and COT', async () => {
    const minute = (t: number) => [[t, 100, 1, 1], [t, 100.25, 5, 1], [t, 99.75, 3, 0], [t + 59.8, 100, 1, 0]]
    const good = minute(start), partial = minute(start + 60).slice(0, 3)
    // Nhiều payload liên tiếp có thể cắt giữa một phút M1, không được loại phút đúng.
    archive.readArchive.mockResolvedValue([snapshot(good.slice(0,3)),snapshot([good[3], ...partial])])
    const ctx = { ...context(start + 115, [start, start + 60], {
      flowMinute: start + 60, deltaByTime: { [start]: 2, [start + 60]: 2 },
    }), inputs: { cot: true } }
    expect((await run('DC_CDCANDLE', ctx)).draws[0].style.tvFlow).toMatchObject({
      result: [{ o: 0, h: 6, l: 0, c: 2 }, { o: 2, h: 4, l: 2, c: 4 }],
    })
    expect((await run('DC_STATS', ctx)).draws[0].style.tvFlow).toMatchObject({
      prepared: [{ c: { cHi: 1, cLo: -4 } }, { c: { cHi: null, cLo: null } }],
    })
    const wrong = context(start + 55, [start], { flowMinute: start, deltaByTime: { [start]: -2 } })
    expect(await trtradeFlow('DC_CDCANDLE', wrong)).toBeUndefined()
    const early = context(start + 54, [start], { flowMinute: start, deltaByTime: { [start]: 2 } })
    expect(await trtradeFlow('DC_CDCANDLE', early)).toBeUndefined()
    const badPrice = { ...ctx, bars: [{ ...bar(start), highTicks: 402 }, bar(start + 60)] }
    expect(await trtradeFlow('DC_STATS', badPrice)).toBeUndefined()
  })

  it('cuts finalized groups by event time, not by slippage, and skips missing chart minutes and premarket in RTH', async () => {
    const group = (at: number) => [at, 100, 90, 0, 42, 2, 100.25, 99.75]
    const first = group(start + 1.25), later = group(start + 120.1)
    archive.readArchive.mockResolvedValue([snapshot([later, group(start - 1), group(start + 60), first]), snapshot([first], 1)])
    const ctx = context(start + 120.1, [start - 60, start, start + 120], { session: 'rth' })
    for (const id of ['TV_BIG', 'TV_BIG2', 'TV_BIG3']) {
      expect((await run(id, ctx)).draws[0].style.tvFlow).toMatchObject({ feed: { big: [first, later] } })
    }
    expect(await trtradeFlow('TV_BIG', context(start + 1.25))).toMatchObject({ big: [first] })
    expect(await trtradeFlow('TV_BIG', context(start + 1.249))).toBeUndefined()
  })

  it('resets sparse groups on session change and never replays a maintenance or weekend snapshot', async () => {
    const pause = Date.parse('2026-12-23T17:00:00-05:00') / 1000
    const reopen = Date.parse('2026-12-23T18:00:00-05:00') / 1000
    const saturday = Date.parse('2026-12-26T02:30:00-05:00') / 1000
    const order = (time: number) => [time, 100, 80, 1, 12, 0, 100, 100]
    archive.readArchive.mockResolvedValue([snapshot([order(pause - 60), order(pause)])])
    expect(await trtradeFlow('TV_BIG3', context(pause, [pause]))).toBeUndefined()
    expect(await trtradeFlow('TV_BIG3', context(reopen, [pause - 60, reopen]))).toBeUndefined()
    archive.readArchive.mockResolvedValue([snapshot([order(saturday)])])
    expect(await trtradeFlow('TV_BIG3', context(saturday, [saturday]))).toBeUndefined()
  })
  it('reads at most the two calendar dates of one ETH session across NY midnight', async () => {
    const midnight = Date.parse('2026-12-24T00:00:00-05:00') / 1000
    const before = [midnight - 1, 100, 1, 0], after = [midnight + 5, 100, 1, 1]
    archive.readArchive.mockImplementation(async (_symbol: string, _kind: string, date: string) =>
      [snapshot(date === '2026-12-23' ? [before] : [after])])
    const ctx = context(midnight + 5, [midnight - 20 * 86400, midnight - 60, midnight])
    expect(await trtradeFlow('DC_MSTAT', { ...ctx, symbol: 'ES' })).toMatchObject({ prints: [before, after] })
    expect(archive.readArchive.mock.calls).toEqual([['ES', 'ticks', '2026-12-23'], ['ES', 'ticks', '2026-12-24']])
  })

  it('preserves both sides of the order book, clips wall inputs and never carries depth across a gap or session', async () => {
    const depth = (at: number) => [at, [[100, 2], [99.75, 7]], [[100.25, 6], [100.5, 15]]]
    const first = depth(start + 3), later = depth(start + 5)
    archive.readArchive.mockResolvedValue([snapshot([first]), snapshot([later, first], 1)])
    expect((await run('TV_HEATMAP', context(start + 3))).draws[0].style.tvFlow).toMatchObject({ feed: { heat: [first] } })
    expect(await trtradeFlow('TV_HEATMAP', context(start + 60, [start, start + 60]))).toBeUndefined()
    const reopen = Date.parse('2026-12-24T18:00:00-05:00') / 1000
    expect(await trtradeFlow('TV_HEATMAP', context(reopen, [start, reopen]))).toBeUndefined()
    expect(await trtradeFlow('TV_HEATMAP', context(start + 60))).toBeUndefined()
  })

  it('rejects bad sides, malformed groups and crossed books before dispatch', async () => {
    for (const [id, row] of [['TV_TAPE', [start, 100, 1, -1]], ['TV_BIG', [start, 100, 1, 1]],
      ['TV_HEATMAP', [start, [[100, 5]], [[100, 9]]]]] as const) {
      archive.readArchive.mockResolvedValue([snapshot([row])])
      await expect(trtradeFlow(id, context(start + 59))).rejects.toThrow('Invalid trtrade')
    }
  })
})
