import { describe, expect, it } from 'vitest'
import { optionMinutes } from './options.mjs'

const expiration = new Date('2026-03-02')
const ts = new Date('2026-03-02T15:00:00Z')
const next = new Date('2026-03-02T15:05:00Z')
const strikes = [485, 490, 495, 500, 505, 510, 515]
function quote(strike, right = strike < 500 ? 'P' : 'C') {
  return { root: 'QQQ', expiration, ts, strike, right, bid: 2, ask: 2, underlying_price: 500,
    iv: right === 'P' ? .25 : .125, iv_error: -1, gamma: right === 'C' ? .05 : .025 }
}
const smile = strikes.map(k => quote(k))
const chain = [...smile, quote(500, 'P')]
function interest(right, open_interest, published_ts = ts) {
  return { root: 'QQQ', date: expiration, expiration, right, strike: 500, open_interest, published_ts }
}
const call = interest('C', 100n), put = interest('P', 300n)

describe('TradingKB QQQ 0DTE', () => {
  it('orders exact slots and OTM strikes, choosing the call at ATM and scaling IV once', () => {
    const shuffled = [...chain.map(q => ({ ...q, ts: next })), ...chain].reverse()
    const result = optionMinutes(Object.freeze(shuffled.map(Object.freeze)), [])
    expect(result.map(s => s.time)).toEqual([ts.getTime() / 1000, next.getTime() / 1000])
    expect(result[0]).toMatchObject({ spot: 500, gamma: [], pts: [
      [485, 25], [490, 25], [495, 25], [500, 12.5], [505, 12.5], [510, 12.5], [515, 12.5],
    ] })
  })

  it('does not fill a missing smile wing with an ITM, distant, stale or unreliable quote', () => {
    const bad = [
      { root: 'SPY' }, { right: 'P' }, { right: 'X' }, { strike: 515.01 }, { strike: 510 },
      { expiration: new Date('2026-03-03') }, { ts: new Date('2026-03-02T15:01:00Z') },
      { ts: next }, { bid: 0 }, { bid: 3 }, { ask: Infinity }, { iv: 0 }, { iv: Infinity },
      { iv_error: -1.01 }, { iv_error: null }, { underlying_price: null },
    ]
    expect(optionMinutes([...smile.slice(0, -1), ...bad.map(x => ({ ...quote(515), ...x }))], [])).toEqual([])
    expect(optionMinutes([501, 502, 503, 504, 505, 506, 507].map(k => quote(k)), [])).toEqual([])
  })

  it('requires the same NY trading date and honors the daylight-saving open', () => {
    const day = new Date('2026-03-09')
    const rows = ['2026-03-09T13:25Z', '2026-03-09T13:30Z', '2026-03-09T13:30:00.001Z',
      '2026-03-09T20:05Z', '2026-03-10T13:30Z'].flatMap(t => smile.map(q => ({ ...q, expiration: day, ts: new Date(t) })))
    expect(optionMinutes(rows, []).map(s => s.time)).toEqual([1773063000])
  })

  it('joins each leg as of the snapshot, without double counting or disclosing a revision early', () => {
    const rows = [...chain, ...chain.map(q => ({ ...q, ts: next })), quote(500)]
    const oi = [interest('P', 0n, new Date(ts.getTime() + 1)), put, call, { ...call }]
    const snapshots = optionMinutes(rows, oi)
    expect(snapshots[0].gamma).toEqual([[500, -.625, 1.25, 1.875]])
    expect(snapshots[1].gamma).toEqual([[500, 1.25, 1.25, 0]])
    expect(optionMinutes(rows.reverse(), oi.reverse())).toEqual(snapshots)
  })

  it('does not interpret incomplete, invalid or ambiguous OI as zero or impair the smile', () => {
    const previous = new Date('2026-02-27')
    const invalid = [
      [], [put], [put, interest('C', 123), call], [put, interest('C', 100n, next)],
      ...[{ root: 'SPY' }, { date: previous }, { expiration: previous }, { strike: 505 },
        { open_interest: null }, { open_interest: -1n }, { open_interest: 1.1 },
        { open_interest: 9007199254740993n }, { published_ts: new Date(NaN) }].map(x => [put, { ...call, ...x }]),
    ]
    for (const oi of invalid) expect(optionMinutes(chain, oi).map(s => s.gamma)).toEqual([[]])
    expect(optionMinutes(smile, [call, put]).map(s => s.gamma)).toEqual([[]])
  })

  it('includes released strikes outside quotes, preserving zeros, conflicts and per-leg publication times', () => {
    const rows = [...chain, ...chain.map(q => ({ ...q, ts: next }))]
    const oi = [call, put, interest('C', 0n, next), interest('P', 12n, next), interest('P', 9n, next),
      { ...put, strike: 600 }, { ...call, strike: 390, open_interest: 0n },
      { ...put, strike: 390, published_ts: next }, { ...call, strike: 700, published_ts: next }]
    const [first, second] = optionMinutes(rows, oi)
    expect(first.extra.oi).toEqual([[390, 0, null], [500, 100, 300], [600, null, 300]])
    expect(second.extra.oi).toEqual([[390, 0, 300], [500, 0, null], [600, null, 300], [700, 100, null]])
    expect(second.extra.greeks).toEqual([])
    expect(optionMinutes(smile, [call, put])[0].extra).toMatchObject({ oi: [[500, 100, 300]], greeks: [] })
  })

  it('uses the ATM smile point or interpolates OTM IV at spot and projects log walls without OI', () => {
    const [exact] = optionMinutes(chain)
    expect(exact.extra.iv[0]).toBe(12.5)
    const shifted = [486, 490, 495, 500, 505, 510, 515].map(k => ({ ...quote(k, k < 501 ? 'P' : 'C'), underlying_price: 501 }))
    const { iv } = optionMinutes(shifted)[0].extra
    expect(iv[0]).toBeCloseTo(22.5, 10)
    const width = .225 * Math.sqrt(6 / (365 * 24))
    for (const [index, z] of [1, -1, 2, -2].entries()) expect(Math.log(iv[index + 1] / 501)).toBeCloseTo(z * width, 12)
  })

  it('uses actual minutes to 16:00 NY across DST and expires only the model fields at close', () => {
    const day = new Date('2026-03-09')
    const rows = ['2026-03-09T19:55Z', '2026-03-09T20:00Z'].flatMap(t => chain.map(q => ({ ...q, expiration: day, ts: new Date(t) })))
    const [last, close] = optionMinutes(rows, [call, put].map(q => ({ ...q, expiration: day, date: day, published_ts: new Date('2026-03-09T10:30Z') })))
    expect(Math.log(last.extra.iv[1] / 500)).toBeCloseTo(.125 * Math.sqrt(5 / 525600), 12)
    expect(close.extra).toEqual({ oi: [[500, 100, 300]], iv: null, greeks: [] })
    expect(close.gamma).toEqual([[500, -.625, 1.25, 1.875]])
    expect(close.pts).toEqual(last.pts)
  })

  it('prices long-leg delta, +1 IV point vanna and hourly charm independently of vendor Greeks', () => {
    // Đối chiếu bằng sai phân trung tâm của delta (bước IV 10⁻⁶ và thời gian 0,001 phút).
    const rows = [quote(486), ...chain.slice(1)].map(q => ({ ...q, underlying_price: 501, gamma: null, vanna: 42, charm: null }))
    const [sample] = optionMinutes(rows, [call, put])
    expect(sample.gamma).toEqual([])
    const [[k, vex, cex, dex]] = sample.extra.greeks
    expect(k).toBe(500)
    expect(vex).toBeCloseTo(-.149829769245, 9)
    expect(cex).toBeCloseTo(.228038579524, 9)
    expect(dex).toBeCloseTo(-2.036707020136, 9)
  })

  it('retains small positive delta outside the smile and does not derive the chain from gamma', () => {
    // d1 = −5; tích phân chuẩn từ 5 đến vô cực nhân danh nghĩa 5 triệu USD.
    const width = .35 * Math.sqrt(6 / (365 * 24))
    const strike = 500 * Math.exp((5 + width / 2) * width)
    const distant = ['C', 'P'].map(side => ({ ...quote(strike, side), iv: .35, gamma: 0 }))
    const [slot] = optionMinutes([...chain, ...distant], [{ ...call, strike }, { ...put, strike, open_interest: 0n }])
    expect(slot.pts.at(-1)[0]).toBe(515)
    expect(slot.gamma).toEqual([])
    expect(slot.extra.greeks[0][3]).toBeCloseTo(.000001433257859396, 15)
  })

  it('uses zero OI as published, but never substitutes it for an unknown leg or conflicting IV', () => {
    const rows = chain.map(q => ({ ...q, ts: next }))
    const oi = [call, put, interest('P', 0n, next)]
    const [[, vex, cex, dex]] = optionMinutes(rows, oi)[0].extra.greeks
    expect(vex).toBeCloseTo(.0002592006, 10)
    expect(cex).toBeCloseTo(-.00027380345, 10)
    expect(dex).toBeCloseTo(2.50324001033, 9)
    expect(optionMinutes(rows, [call])[0].extra.greeks).toEqual([])
    expect(optionMinutes([...rows, { ...rows.at(-1), iv: .26 }], oi)[0].extra.greeks).toEqual([])
  })

  it('isolates missing or conflicting gamma from IV, and rejects an ambiguous smile', () => {
    for (const gamma of [null, -1, Infinity, NaN]) {
      const rows = chain.map(q => q.right === 'C' ? { ...q, gamma } : q)
      expect(optionMinutes(rows, [call, put]).map(s => s.gamma)).toEqual([[]])
    }
    const duplicate = { ...quote(500), gamma: .04 }
    expect(optionMinutes([...chain, duplicate], [call, put]).map(s => s.gamma)).toEqual([[]])
    for (const conflict of [{ iv: .13 }, { underlying_price: 500.25 }]) {
      expect(optionMinutes([...chain, { ...quote(500), ...conflict }], [call, put])).toEqual([])
    }
  })
})
