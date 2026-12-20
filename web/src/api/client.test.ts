import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchChartBarsAt, fetchEconWeek, runIndicator } from './client'
const indicatorMocks = vi.hoisted(() => ({
  run: vi.fn(),
}))

vi.mock('../replay/local-indicator-engine', () => ({
  runLocalIndicator: indicatorMocks.run,
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  indicatorMocks.run.mockReset()
})

describe('API client transient recovery', () => {
  it('retries an idempotent GET after one transient network failure', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const assertion = expect(fetchChartBarsAt('NQ', '1m', 120, 240, 0, 120)).resolves.toEqual([])
    await vi.runAllTimersAsync()

    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a non-transient client response', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValue(new Response('invalid timeframe', { status: 400, statusText: 'Bad Request' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchChartBarsAt('NQ', '1m', 120, 240, 0, 120)).rejects.toThrow('400 Bad Request')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps calendar week selection separate from the spoiler cursor', async () => {
    const payload = {
      weekStart: 1_786_334_400,
      weekEnd: 1_786_939_200,
      timeZone: 'America/New_York',
      cursorTs: 1_786_377_600,
      events: [{
        id: 'us-cpi', ts: 1_786_723_800, country: 'US', currency: 'USD', title: 'CPI m/m',
        importance: 'high', forecast: '0.2%', previous: '0.3%', released: false,
      }, {
        id: 'uk-holiday', ts: 1_786_724_000, country: 'UK', currency: 'GBP', title: 'Bank Holiday',
        importance: 'none', released: false,
      }],
    }
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(payload), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const week = await fetchEconWeek({
      at: payload.weekEnd,
      cursorTs: payload.cursorTs,
      timeZone: payload.timeZone,
      minImportance: 'high',
      countries: ['US', 'EU'],
    })

    const requested = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost')
    expect(requested.searchParams.get('at')).toBe(String(payload.weekEnd))
    expect(requested.searchParams.get('cursorTs')).toBe(String(payload.cursorTs))
    expect(requested.searchParams.get('tz')).toBe(payload.timeZone)
    expect(requested.searchParams.getAll('country')).toEqual(['US', 'EU'])
    expect(Object.hasOwn(week.events[0], 'actual')).toBe(false)
    expect(week.events[1].importance).toBe('none')
  })

  it('rejects an actual value attached to an unreleased calendar event', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      weekStart: 1_786_334_400,
      weekEnd: 1_786_939_200,
      timeZone: 'America/New_York',
      cursorTs: 1_786_377_600,
      events: [{
        id: 'future-cpi', ts: 1_786_723_800, country: 'US', title: 'CPI m/m',
        importance: 'high', released: false, actual: '0.4%',
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchEconWeek({
      at: 1_786_334_400,
      cursorTs: 1_786_377_600,
      timeZone: 'America/New_York',
    })).rejects.toThrow()
  })

  it.each(['ema', 'rsi'])('rejects removed case-sensitive study %s before loading history', async (script) => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(runIndicator('NQ', '1m', script, 600, {})).rejects.toThrow(`Unknown local indicator: ${script}`)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(indicatorMocks.run).not.toHaveBeenCalled()
  })

  it.each(['1m', '1d'] as const)('coalesces identical chart reads without mixing daily context on %s', async (tf) => {
    const symbol = {
      symbol: 'NQ', name: 'Nasdaq', kind: 'future', tickSize: 0.25, pointValue: 20,
      currency: 'USD', priceDecimals: 2, sessionTz: 'America/New_York', rollRule: '',
      commissionPerSide: 0, defaultSlippageTicks: 0, ranges: {},
    }
    const at = 86400
    const bars = [{ time: at, openTicks: 400, highTicks: 404, lowTicks: 396, closeTicks: 402, volume: 10 }]
    const daily = [{ ...bars[0], time: 0, highTicks: 500 }]
    const future = { ...bars[0], time: at + 60 }
    const requests: URL[] = []
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/symbols') return Response.json([symbol])
      requests.push(url)
      return Response.json(url.searchParams.get('before') === '1500' ? [...bars, future] : [...daily, ...bars, future])
    })
    vi.stubGlobal('fetch', fetchMock)

    const signal = new AbortController().signal
    const scripts = ['EMA', 'RSI', 'DC_ADR']
    await Promise.all(scripts.map(script => runIndicator('NQ', tf, script, at, {}, signal, 'rth')))
    expect(requests.map(({ searchParams: q }) => [q.get('tf'), q.get('before'), q.get('session'), q.get('to')])).toEqual([
      [tf, '1500', 'rth', String(at)], ['1d', '12', 'eth', String(at)],
    ])
    for (const script of scripts) {
      expect(indicatorMocks.run).toHaveBeenCalledWith({ script, context: {
        symbol: 'NQ', timeframe: tf, inputs: {}, tickSize: 0.25, bars, dailyBars: script === 'DC_ADR' ? daily : [],
        supplemental: expect.objectContaining({ cursorTs: at, session: 'rth' }),
      } }, signal)
    }
  })

  it('does not start local calculation after the caller has aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(runIndicator('NQ', '1m', 'EMA', 900, {}, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(indicatorMocks.run).not.toHaveBeenCalled()
  })
})
