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

  it('extends chart studies from the replay buffer without exposing future highs or double-counting volume after rewind', async () => {
    // Registry và các trang replay của client thuộc từng module, tách khỏi NQ chỉ có M1 ở trên.
    vi.resetModules()
    const { fetchBarsAt, runIndicator } = await import('./client')
    const meta = { symbol: 'NQ', name: 'Nasdaq', kind: 'future', tickSize: 0.25, pointValue: 20,
      currency: 'USD', priceDecimals: 2, sessionTz: 'America/New_York', rollRule: '',
      commissionPerSide: 0, defaultSlippageTicks: 0, ranges: { '5s': { from: 300, to: 420 }, '1m': { from: 0, to: 420 } } }
    const frame = new ArrayBuffer(24 + 4 * 24)
    new Uint8Array(frame).set(new TextEncoder().encode('RBR1'))
    new Uint32Array(frame, 4).set([1, 4, 1, 4, 0, 300, 305, 310, 315,
      100, 101, 102, 103, 100, 101, 102, 999, 100, 101, 102, 103, 100, 101, 102, 999, 1, 2, 3, 4])
    const reads: URL[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/symbols')) return Response.json([meta])
      if (url.pathname.endsWith('/bars/at')) return new Response(frame)
      reads.push(url)
      const to = Number(url.searchParams.get('to'))
      const tf = url.searchParams.get('tf')
      const prefix = { time: 0, openTicks: 50, highTicks: 80, lowTicks: 40, closeTicks: 60, volume: 10 }
      if (tf === '5s') return Response.json([300, 305, 310, 315].filter(t => t <= to).map((time, i) => ({
        time, openTicks: 100 + i, highTicks: 100 + i, lowTicks: 100 + i, closeTicks: 100 + i, volume: 1 + i,
      })))
      return Response.json([prefix])
    })
    await fetchBarsAt('NQ', '5s', 300, 3000, 10000)
    for (const at of [300, 305, 310, 300]) await runIndicator('NQ', '15m', 'EMA', at, {})
    expect(indicatorMocks.run.mock.calls.map(([packet]) => packet.context.bars.at(-1))).toEqual(
      [[100, 11], [101, 13], [102, 16], [100, 11]].map(([highTicks, volume]) => ({
        time: 0, openTicks: 50, highTicks, lowTicks: 40, closeTicks: highTicks, volume,
      })))
    expect(reads.map(url => url.searchParams.get('tf'))).toEqual(['15m'])
  })

  it('shares one raw day across M1 and RTH panes and clips both the display and study history after a rewind', async () => {
    // Registry riêng cho NQ lịch sử có cả M1 lẫn 5s.
    vi.resetModules()
    const { fetchBarsAt, runIndicator } = await import('./client')
    const start = Date.parse('2026-03-09T13:30:00Z') / 1000
    const meta = { symbol: 'NQ', name: 'Nasdaq', kind: 'future', tickSize: 0.25, pointValue: 20,
      currency: 'USD', priceDecimals: 2, sessionTz: 'America/New_York', rollRule: '',
      commissionPerSide: 0, defaultSlippageTicks: 0, ranges: { '5s': { from: start, to: start + 235 }, '1m': { from: start, to: start + 180 } } }
    const bars = [101, 102, 103, 999].map((price, index) => ({ time: start + index * 60,
      openTicks: price, highTicks: price, lowTicks: price, closeTicks: price, volume: 10 }))
    const reads: URL[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/symbols')) return Response.json([meta])
      const to = Number(url.searchParams.get('to'))
      const rows = bars.filter(bar => bar.time <= to)
      if (url.pathname.endsWith('/chart-bars/at')) {
        reads.push(url)
        return Response.json([{ ...bars[0], highTicks: rows.at(-1)!.highTicks, closeTicks: rows.at(-1)!.closeTicks, volume: 10 * rows.length }])
      }
      const raw = url.pathname.endsWith('/bars')
      if (raw) reads.push(url)
      const sample = raw ? rows : bars
      const frame = new ArrayBuffer(24 + 24 * sample.length)
      new Uint8Array(frame).set(new TextEncoder().encode('RBR1'))
      const body = new Uint32Array(frame, 4)
      body.set([1, sample.length, 1, 4, 0])
      for (const [i, key] of (['time', 'openTicks', 'highTicks', 'lowTicks', 'closeTicks', 'volume'] as const).entries()) {
        body.set(sample.map(b => b[key]), 5 + i * sample.length)
      }
      return new Response(frame)
    })
    await fetchBarsAt('NQ', '5s', start, 3000, 10000)
    for (const n of [0, 1, 2, 0]) {
      const at = start + n * 60 + 55
      await Promise.all([runIndicator('NQ', '1m', 'IXR_GBR69', at, {}), runIndicator('NQ', '1h', 'EMA', at, {}, undefined, 'rth')])
      const packets = indicatorMocks.run.mock.calls.slice(-2).map(([p]) => p.context)
      const minutes = packets.find(p => p.timeframe === '1m')
      expect(minutes.supplemental.minuteBars).toEqual(bars.slice(0, n + 1))
      expect(packets.find(p => p.timeframe === '1h').bars).toEqual([{ ...bars[0], highTicks: 101 + n, closeTicks: 101 + n, volume: 10 * (n + 1) }])
    }
    expect(reads.filter(url => url.pathname.endsWith('/bars'))).toHaveLength(1)
    expect(reads.filter(url => url.pathname.endsWith('/chart-bars/at'))).toHaveLength(2)
  })

  it('keeps the 5s auxiliary SSMT tail local across consecutive ticks without exposing an unreleased peer print', async () => {
    // Registry được cache theo module; ca này cài hai nguồn 5s.
    vi.resetModules()
    const { fetchBarsAt, runIndicator } = await import('./client')
    const symbols = ['NQ', 'ES'].map(symbol => ({ symbol, name: symbol, kind: 'future', tickSize: 0.25, pointValue: 20,
      currency: 'USD', priceDecimals: 2, sessionTz: 'America/New_York', rollRule: '',
      commissionPerSide: 0, defaultSlippageTicks: 0, ranges: { '5s': { from: 300, to: 420 }, '1m': { from: 0, to: 420 } } }))
    const reads: URL[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      const tf = url.searchParams.get('tf')
      if (url.pathname.endsWith('/symbols')) return Response.json(symbols)
      if (tf === '5s' && url.searchParams.get('symbol') === 'ES') reads.push(url)
      if (url.pathname.endsWith('/chart-bars/at')) {
        if (tf !== '5s') return Response.json([])
        return Response.json([300, 305, 310, 315].map((time, i) => ({
          time, openTicks: 100 + i, highTicks: 100 + i, lowTicks: 100 + i, closeTicks: 100 + i, volume: 1 + i,
        })))
      }
      const frame = new ArrayBuffer(24 + (tf === '5s' ? 96 : 0))
      new Uint8Array(frame).set(new TextEncoder().encode('RBR1'))
      const body = new Uint32Array(frame, 4)
      body.set([1, tf === '5s' ? 4 : 0, 1, 4, 0])
      if (tf === '5s') body.set([300, 305, 310, 315, 100, 101, 102, 103, 100, 101, 102, 999, 100, 101, 102, 103, 100, 101, 102, 999, 1, 2, 3, 4], 5)
      return new Response(frame)
    })
    await fetchBarsAt('NQ', '5s', 300, 3000, 10000)
    for (const at of [300, 305, 310, 300]) await runIndicator('NQ', '15m', 'TV_SSMT', at, {})
    expect(indicatorMocks.run.mock.calls.map(([packet]) => packet.context.supplemental.peerBars.at(-1).highTicks)).toEqual([100, 101, 102, 100])
    expect(reads).toHaveLength(1)
  })

  it('shares an in-flight chart read between independently cancellable panes without dropping the surviving one', async () => {
    const left = new AbortController(), right = new AbortController()
    const signals: AbortSignal[] = []
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/symbols')) return Response.json([{ symbol: 'NQ', name: 'Nasdaq', kind: 'future', tickSize: 0.25,
        pointValue: 20, currency: 'USD', priceDecimals: 2, sessionTz: 'America/New_York', rollRule: '',
        commissionPerSide: 0, defaultSlippageTicks: 0, ranges: {} }])
      signals.push(init!.signal!)
      await gate
      return Response.json([{ time: 900, openTicks: 400, highTicks: 410, lowTicks: 398, closeTicks: 402, volume: 40 }])
    })
    const a = runIndicator('NQ', '5m', 'EMA', 900, {}, left.signal)
    const b = runIndicator('NQ', '5m', 'RSI', 900, {}, right.signal)
    await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0))
    const aborted = expect(a).rejects.toMatchObject({ name: 'AbortError' })
    left.abort()
    release()
    await Promise.all([aborted, b])
    expect(signals.map(s => s.aborted)).toEqual([false])
    expect(indicatorMocks.run.mock.calls.map(([packet]) => packet.script)).toEqual(['RSI'])
  })

  it('does not start local calculation after the caller has aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(runIndicator('NQ', '1m', 'EMA', 900, {}, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(indicatorMocks.run).not.toHaveBeenCalled()
  })
})
