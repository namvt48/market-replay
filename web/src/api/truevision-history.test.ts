import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChartBarTicks, SymbolMeta } from './types'
import type { LocalIndicatorRun } from '../replay/local-indicator-engine'

const ts = (iso: string) => Date.parse(iso) / 1000
const monday = ts('2026-03-09T13:30:00Z') // First RTH open after NY spring-forward.
const open = ts('2026-03-08T22:00:00Z') // Sunday 18:00 EDT.
const bar = (time: number, price: number, volume = 1): ChartBarTicks => ({ time, openTicks: price, highTicks: price, lowTicks: price, closeTicks: price, volume })
const symbol = (name: string, seconds: boolean): SymbolMeta => ({ symbol: name, name, kind: 'future', tickSize: .25,
  pointValue: 20, currency: 'USD', priceDecimals: 2, commissionPerSide: 0, sessionTz: 'America/New_York', rollRule: '', defaultSlippageTicks: 0,
  ranges: { '1m': { from: open - 20 * 86400, to: monday + 86400 }, ...(seconds ? { '5s': { from: open, to: monday + 86400 } } : {}) } })

function frame(rows: ChartBarTicks[]) {
  const b = new ArrayBuffer(24 + rows.length * 24), header = new DataView(b)
  new Uint8Array(b).set(new TextEncoder().encode('RBR1'))
  header.setUint16(4, 1, true); header.setUint32(8, rows.length, true)
  header.setInt32(12, 1, true); header.setInt32(16, 4, true)
  const columns = ['time', 'openTicks', 'highTicks', 'lowTicks', 'closeTicks', 'volume'] as const
  columns.forEach((key, c) => rows.forEach((row, i) => header.setInt32(24 + (rows.length * c + i) * 4, row[key], true)))
  return new Response(b)
}

type Packet = LocalIndicatorRun & {
  context: { supplemental: { minuteBars?: ChartBarTicks[] } }
}

async function harness(symbols: SymbolMeta[], reply: (q: URLSearchParams, raw: boolean) => ChartBarTicks[] | Response) {
  vi.resetModules()
  const packets: Packet[] = [], requests: URL[] = []
  class WorkerStub extends EventTarget {
    postMessage({ id, payload }: { id: number; payload: Packet }) {
      packets.push(structuredClone(payload))
      this.dispatchEvent(new MessageEvent('message', { data: { id, value: { draws: [], plots: [] } } }))
    }
  }
  vi.stubGlobal('Worker', WorkerStub)
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname.endsWith('/symbols')) return Response.json(symbols)
    requests.push(url)
    const raw = url.pathname === '/api/v1/bars', rows = reply(url.searchParams, raw)
    if (rows instanceof Response) return rows
    return raw ? frame(rows) : Response.json(rows)
  })
  // Each case represents a different installed symbol registry and worker;
  // both are module-scoped, so a static import could leak another case's feed.
  const { runIndicator } = await import('./client')
  return { runIndicator, packets, requests }
}

afterEach(() => vi.unstubAllGlobals())

describe('TrueVision replay history', () => {
  it('provides the previous ETH close for trtrade EOD walls on an RTH chart without the next close', async () => {
    const previous = bar(ts('2026-03-06T21:00:00Z'),123), future = bar(ts('2026-03-09T20:00:00Z'),999)
    const meta = {...symbol('NQ',false),marketSource:'trtrade'}
    const {runIndicator,packets} = await harness([meta],(_,raw)=>raw ? [previous,future] : [bar(monday,124)])
    await runIndicator('NQ','1m','TV_IVWALL',monday,{},undefined,'rth')
    expect(packets[0].context.supplemental.minuteBars).toEqual([previous])
  })
  it('releases trtrade M1 on a minute-only cursor, never early on a 5s master', async () => {
    const meta = { ...symbol('ES', false), localFootprint: true, marketSource: 'trtrade' }
    const { runIndicator, packets } = await harness([meta], () => [bar(monday, 100)])
    await runIndicator('ES', '1m', 'TV_DELTA', monday, {})
    expect(packets[0].context.supplemental).toMatchObject({ marketSource: 'trtrade', cursorTs: monday + 59 })
    await runIndicator('ES', '1m', 'TV_DELTA', monday + 30, {}, undefined, 'eth', true)
    expect(packets[1].context.supplemental).toMatchObject({ cursorTs: monday + 30 })
  })
  it('carries the Unified source to the worker on a fine replay clock', async () => {
    const meta = { ...symbol('NQ', true), localFootprint: true, marketSource: 'unified' }
    const { runIndicator, packets } = await harness([meta], () => [bar(monday, 100)])
    await runIndicator('NQ', '1m', 'TV_DELTA', monday + 54, {}, undefined, 'eth', true)
    expect(packets[0].context.supplemental).toMatchObject({ localFootprint: true, marketSource: 'unified', cursorTs: monday + 54 })
  })
  it('loads closed M1 warm-up for intraday flow only, without appending an unmatched 5s tail', async () => {
    const meta = { ...symbol('NQ', true), localFootprint: true, marketSource: 'unified' }
    const minutes = [bar(open, 99), bar(monday - 60, 101), bar(monday, 102)]
    const { runIndicator, packets, requests } = await harness([meta], (q, raw) => {
      const from = Number(q.get('from')), to = Number(q.get('to'))
      if (raw) return minutes.filter(b => b.time >= from && b.time <= to)
      if (q.get('tf') === '5s') return [bar(monday, 999)]
      return [bar(monday - 1800, 101)]
    })
    await runIndicator('NQ', '1h', 'DC_STATS', monday + 54, {}, undefined, 'eth', true)
    expect(packets[0].context.supplemental).toMatchObject({ localFootprint: true, minuteBars: minutes.slice(0, 2) })
    expect(packets[0].context.bars).toEqual([bar(monday - 1800, 101)])
    expect(requests.some(u => u.searchParams.get('tf') === '5s')).toBe(false)
    await runIndicator('NQ', '5m', 'TV_DELTA', monday + 55, {}, undefined, 'eth', true)
    expect(packets[1].context.supplemental.minuteBars).toEqual(minutes)
    await runIndicator('NQ', '15m', 'TV_BIG', monday + 55, {})
    expect(packets[2].context.supplemental.minuteBars).toEqual(minutes)
    await runIndicator('NQ', '1h', 'DC_STATS', monday + 55, { useFootprint: false })
    expect(packets[3].context.supplemental.minuteBars).toBeUndefined()
    await runIndicator('NQ', '1d', 'TV_DELTA', monday + 55, {})
    expect(packets[4].context.supplemental.minuteBars).toBeUndefined()
  })
  it('passes only the footprint capability to the worker, not a day of rows', async () => {
    const meta = { ...symbol('ES', true), localFootprint: true }
    const { runIndicator, packets, requests } = await harness([meta], () => [bar(monday, 100)])
    await runIndicator('ES', '1m', 'TV_DELTA', monday + 55, {})
    expect(packets[0].context.supplemental).toMatchObject({ localFootprint: true, cursorTs: monday + 55 })
    expect(requests.map(u => u.pathname)).toEqual(['/api/v1/chart-bars/at'])
  })
  it('batches closed days, keeps the moving minute separate and cuts history at the cursor on rewind', async () => {
    const day = 86400
    const dayStart = Math.floor(monday / day) * day
    const weekStart = Math.floor(monday / (7 * day)) * 7 * day
    const previous = bar(weekStart - 60, 100)
    const closed = [bar(weekStart, 101), bar(dayStart - 60, 102)]
    const today = [bar(dayStart, 103), bar(monday - 60, 104), bar(monday, 105)]
    const rows = [previous, ...closed, ...today]
    const { runIndicator, packets, requests } = await harness([symbol('NQ', false)], (q, raw) => {
      if (!raw) throw new Error('Expected raw ETH minutes')
      const from = Number(q.get('from')), to = Number(q.get('to'))
      expect(to - from).toBeLessThan(7 * day)
      return rows.filter(row => row.time >= from && row.time <= to)
    })
    const signal = new AbortController().signal
    await Promise.all(['IXR_CBMOR', 'IXR_GBR69'].map(id => runIndicator('NQ', '1m', id, monday, {}, signal)))
    for (const packet of packets) expect(packet.context.supplemental.minuteBars).toEqual(rows)
    const ranges = () => requests.map(({ searchParams: q }) => [Number(q.get('from')), Number(q.get('to'))])
    expect(ranges().filter(([start]) => start >= weekStart)).toEqual([[weekStart, dayStart - 1], [dayStart, monday]])
    const count = requests.length
    await runIndicator('NQ', '1m', 'IXR_GBR69', monday - 60, {}, signal)
    expect(ranges().slice(count)).toEqual([[dayStart, monday - 60]])
    expect(packets.at(-1)?.context.supplemental.minuteBars).toEqual(rows.slice(0, -1))
    await runIndicator('NQ', '1m', 'IXR_GBR69', weekStart, {}, signal)
    expect(packets.at(-1)?.context.supplemental.minuteBars).toEqual([previous, closed[0]])
    expect(ranges().at(-1)).toEqual([weekStart, weekStart])
  })
  it('does not reseed cumulative NQTV studies after 1500 bars or expose later bars on rewind', async () => {
    const rows = Array.from({ length: 1900 }, (_, i) => bar(open + i * 60, 11000 + i))
    const { runIndicator, packets } = await harness([symbol('NQTV', false)], (q, raw) => {
      const end = Number(q.get('to')), start = Number(q.get('from'))
      const range = rows.filter(b => b.time >= start && b.time <= end)
      return raw ? range : range.slice(-Number(q.get('before')))
    })
    for (const end of [1890, 1520]) {
      await runIndicator('NQTV', '1m', 'OBV', rows[end].time, {})
      expect(packets.at(-1)?.context.bars).toEqual(rows.slice(0, end + 1))
    }
  })

  it('shares multi-day minute pages and keeps only the visible 5s high/close on forward and backward seeks', async () => {
    const rawBars = Array.from({ length: 4000 }, (_, i) => bar(monday - (4000 - i) * 60, 100))
    const futureMinute = bar(monday, 999, 999), seconds = [bar(monday, 101, 2), bar(monday + 5, 105, 3), bar(monday + 10, 180, 4)]
    const { packets, requests, runIndicator } = await harness([symbol('NQ', true)], (q, raw) => {
      const end = Number(q.get('to')), from = Number(q.get('from'))
      if (raw) return [...rawBars.filter(b => b.time >= from && b.time <= end), futureMinute] // Simulate an over-returning server.
      if (q.get('tf') === '5s') return seconds
      throw new Error('Minute chart should share its ETH minute source')
    })
    const signal = new AbortController().signal
    await Promise.all(['IXR_CBMOR', 'TV_IB'].map(id => runIndicator('NQ', '1m', id, monday + 5, {}, signal)))
    expect(new Set(requests.map(String)).size).toBe(requests.length)
    const p = packets.find(pkt => pkt.script === 'IXR_CBMOR')!
    expect(p.context.supplemental.cursorTs).toBe(monday + 5)
    expect(p.context.supplemental.minuteBars).toHaveLength(4001)
    const forming = { ...bar(monday, 101, 5), highTicks: 105, closeTicks: 105 }
    expect(p.context.bars.at(-1)).toEqual(forming)
    expect(p.context.supplemental.minuteBars?.at(-1)).toEqual(forming)
    await runIndicator('NQ', '1m', 'IXR_CBMOR', monday, {})
    expect(packets.at(-1)?.context.supplemental.minuteBars?.at(-1)).toEqual(bar(monday, 101, 2))
  })

  it('uses the NY ETH open across DST; never sends an unreleased daily record or the current week’s final OHLC', async () => {
    const prior = bar(ts('2026-03-05T23:00:00Z'), 98, 10), developing = bar(open, 110, 200)
    const { runIndicator, packets, requests } = await harness([symbol('NQ', true)], (q, raw) => {
      if (raw) return []
      if (q.get('tf') === '5s') return [bar(monday, 115, 2), bar(monday + 5, 155, 8)]
      if (q.get('tf') === '1d') return [prior, developing]
      if (q.get('tf') === '1w') return [developing]
      return []
    })
    await runIndicator('NQ', '1d', 'TV_IRWP', monday, {})
    const p = packets[0]
    expect(p.context.dailyBars).toEqual([prior])
    const expected = { ...developing, highTicks: 115, closeTicks: 115, volume: 202 }
    expect(p.context.bars).toEqual([prior, expected])
    expect(p.context.supplemental.weeklyBars).toEqual([expected])
    expect(p.context.supplemental.weeklySource).toBe('causal')
    expect(requests.filter(u => ['1w', '1d'].includes(u.searchParams.get('tf')!)).every(u => Number(u.searchParams.get('to')) < monday)).toBe(true)
    await runIndicator('NQ', '1d', 'IXR_NWOG', open + 23 * 3600, {})
    expect(packets.at(-1)?.context.dailyBars).toEqual([prior, developing])
  })

  it('pairs MNQ with ES minutes, withholding an unclosed minute-only peer print and excluding overnight 5s bars from RTH', async () => {
    const { runIndicator, packets, requests } = await harness([symbol('MNQ', true), symbol('ES', false)], (q, raw) => {
      const bars = [bar(monday - 120, 24), bar(monday - 60, 27), bar(monday, 999)]
      if (raw) return bars.filter(b => b.time >= Number(q.get('from')) && b.time <= Number(q.get('to')))
      if (q.get('tf') === '5s') return [bar(monday - 5, 777), bar(monday, 101)]
      return [bar(monday - 3 * 86400, 99)]
    })
    await runIndicator('MNQ', '15m', 'TV_SSMT', monday, {}, undefined, 'rth')
    expect(packets[0].context.supplemental.peerBars).toEqual([bar(monday - 120, 24), bar(monday - 60, 27)])
    expect(packets[0].context.bars.at(-1)).toEqual(bar(monday, 101))
    expect(requests.filter(u => u.searchParams.get('symbol') === 'ES').every(u => u.pathname === '/api/v1/bars')).toBe(true)
    await runIndicator('ES', '15m', 'TV_SSMT', monday, {}, undefined, 'rth', true)
    expect(packets[1].context.supplemental.peerBars).toBeUndefined() // NQ is not installed; never substitute MNQ.
  })

  it('retains previous RTH minute detail for the VWAP legend on a pre-open 15m chart', async () => {
    const previousCash = ts('2026-03-06T20:59:00Z'), beforeOpen = monday - 60
    const minutes = [bar(previousCash, 99), bar(beforeOpen, 110), bar(monday, 900)]
    const { runIndicator, packets } = await harness([symbol('NQ', false)], (q, raw) => raw
      ? minutes.filter(b => b.time >= Number(q.get('from')) && b.time <= Number(q.get('to')))
      : [bar(previousCash - 14 * 60, 90, 50)])
    await runIndicator('NQ', '15m', 'TV_VWAP', beforeOpen, {}, undefined, 'rth')
    expect(packets[0].context.bars).toEqual([bar(previousCash - 14 * 60, 90, 50)])
    expect(packets[0].context.supplemental.minuteBars).toEqual(minutes.slice(0, 2))
  })

  it('keeps the primary chart when an advertised peer file is missing, but does not swallow a protocol error', async () => {
    let status = 404
    const { runIndicator, packets } = await harness([symbol('NQ', false), symbol('ES', false)], (q, raw) =>
      raw ? new Response('peer unavailable', { status }) : [bar(Number(q.get('at')), 55)])
    await runIndicator('NQ', '15m', 'TV_SSMT', monday, {})
    expect(packets[0].context.bars).toEqual([bar(monday, 55)])
    expect(packets[0].context.supplemental.peerBars).toEqual([])
    status = 400
    await expect(runIndicator('NQ', '15m', 'TV_SSMT', monday + 60, {})).rejects.toThrow('400')
  })

  it('preserves a full multi-page chart window on rewind without re-reading the closed pages', async () => {
    const base = Math.floor(monday / 76800) * 76800, end = base + 3000
    const rows = Array.from({ length: 3500 }, (_, i) => bar(end - (3499 - i) * 300, i))
    const { packets, requests, runIndicator } = await harness([symbol('NQ', false)], (q, raw) => {
      if (raw || q.get('tf') !== '5m') throw new Error('This chart-only study must not request raw or auxiliary data')
      const take = Number(q.get('before'))
      if (take > 2000) throw new Error('Display request exceeds server page limit')
      return rows.filter(b => b.time <= Number(q.get('to'))).slice(-take)
    })
    await runIndicator('NQ', '5m', 'IXR_TIMEWIN', end, {})
    const firstRequests = requests.length
    await runIndicator('NQ', '5m', 'IXR_TIMEWIN', end - 300, {})
    expect(packets[0].context.bars).toEqual(rows.slice(-2880))
    expect(packets[1].context.bars).toEqual(rows.slice(-2881, -1))
    expect(requests.slice(firstRequests).map(u => u.searchParams.get('to'))).toEqual([String(end - 300)])
  })
})
