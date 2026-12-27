import { expect, it, vi } from 'vitest'
import type { TVContext } from '../contract'
import { trtradeConfluence } from './confluence'
import { readArchive } from './read'

vi.mock('./read', () => ({ readArchive: vi.fn() }))
const t = Date.parse('2026-12-24T10:00:00-05:00') / 1000
const bar = (time: number, closeTicks: number) => ({ time, closeTicks, openTicks: closeTicks, lowTicks: closeTicks, highTicks: closeTicks, volume: 10 })
const chart: TVContext = { symbol: 'NQ', tickSize: .25, timeframe: '1m', bars: [bar(t, 800), bar(t + 60, 840)], dailyBars: [], inputs: {},
  supplemental: { cursorTs: t + 119, marketSource: 'trtrade', big: [[t + 59.99, 200, 50, 1], [t + 61, 210, 50, 1]] } }

it('scores each Big3 order only against the previous matching closed NQ/QQQ minute; Plan uses its own close', async () => {
  const surface = { ticker: 'QQQ', date: '2026-12-24', slices: [['10:00', { '100.0': [10,0,0,1] }], ['10:01', { '101.0': [50,0,0,1] }]] }
  const prices = { rows: [], px: [t, t + 60].map(time => [time, 100, 100, 100, 100, 0, 'rth']) }
  vi.mocked(readArchive).mockImplementation(async (_, kind) => kind === 'dark' ? [] : [{ observed: t + 86400, data: kind === 'gex' ? surface : prices }])
  const big = await trtradeConfluence('TV_BIG3', chart)
  expect(big.supplemental?.eventLevels).toEqual(new Map([[t + 60, [[200, 'QQQ GAMMA C']]]]))
  const hour = await trtradeConfluence('TV_BIG3', { ...chart, timeframe: '1h', bars: [bar(t, 840)],
    supplemental: { ...chart.supplemental, minuteBars: chart.bars } })
  expect(hour.supplemental?.eventLevels).toEqual(new Map([[t + 60, [[200, 'QQQ GAMMA C']]]]))
  expect(await trtradeConfluence('TV_OFPLAN', chart)).toBe(chart)
  const plan = await trtradeConfluence('TV_OFPLAN', { ...chart, inputs: { historicalGex: true } })
  expect(plan.supplemental?.historicalGex).toEqual({ list: [{ p: 212, name: 'GAMMA C', pts: 1 }], ratio: 2.1 })
  const rewind = await trtradeConfluence('TV_OFPLAN', { ...chart, inputs: { historicalGex: true }, supplemental: { cursorTs: t + 114 } })
  expect(rewind.supplemental?.historicalGex).toMatchObject({ list: [{ p: 200 }], ratio: 2 })
  const gap = await trtradeConfluence('TV_BIG3', { ...chart, bars: [bar(t + 60, 840)] })
  expect(gap.supplemental?.eventLevels).toBeUndefined()
})
