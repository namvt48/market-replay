import { describe, expect, it } from 'vitest'
import { tickMinutes, top10 } from './ticks.mjs'

const start = Date.UTC(2025, 4, 12, 14, 30)
const minute = start / 1000
const trade = (offset, price, size, side) => ({ ts: new Date(start + offset), price, size, side })

function book(offset = 0) {
  const row = { ts: new Date(start + offset), contract: 'NQM25' }
  for (let n = 1; n <= 10; n++) {
    row[`bid_px_${n}`] = 20_000 - n / 4
    row[`ask_px_${n}`] = 20_000 + n / 2
    row[`bid_sz_${n}`] = BigInt(n)
    row[`ask_sz_${n}`] = 2 * n
  }
  return row
}

describe('TradingKB NQ trades', () => {
  it('preserves print order, both sides at one price and the gap between observed minutes', () => {
    const rows = Object.freeze([
      trade(7, 100.5, 2n, 1),
      trade(7, 100, 3, -1),
      trade(7, 100, 3, -1),
      trade(8, 101, 4, 1n),
      trade(59_999, 100.5, 1, -1n),
      trade(120_000, 99.75, 5, -1),
    ].map(Object.freeze))
    expect(tickMinutes(rows, 1)).toEqual([
      { time: minute, openTicks: 402, highTicks: 404, lowTicks: 400, closeTicks: 402,
        volume: 13, delta: -1, levels: [[100, 6, 0], [100.5, 1, 2], [101, 0, 4]] },
      { time: minute + 120, openTicks: 399, highTicks: 399, lowTicks: 399, closeTicks: 399,
        volume: 5, delta: -5, levels: [[99.75, 5, 0]] },
    ])
  })

  it('uses the explicit side convention and preserves same-millisecond sequence order', () => {
    const rows = [
      { ...trade(59_999, 100.25, 7, -1), sequence: 22n },
      { ...trade(59_999, 100, 3, 1), sequence: 23n },
      { ...trade(60_000, 101, 4, -1), sequence: 24n },
    ]
    expect(tickMinutes(rows, -1)).toMatchObject([
      { time: minute, openTicks: 401, closeTicks: 400, volume: 10, delta: 4, levels: [[100, 3, 0], [100.25, 0, 7]] },
      { time: minute + 60, volume: 4, delta: 4 },
    ])
    expect(() => tickMinutes([rows[1], rows[0]], -1)).toThrow(/sequence/)
    expect(() => tickMinutes([rows[0], trade(60_000, 101, 4, -1)], -1)).toThrow(/sequence/)
  })

  it('rejects unknown sides even if a quote seems to identify the aggressor', () => {
    const row = { ...trade(0, 100, 1, 0), bid: 99.75, ask: 100 }
    for (const side of [0, null, '1', true, 2, undefined]) {
      expect(() => tickMinutes([{ ...row, side }], 1)).toThrow(/side/)
    }
    for (const buySide of [0, undefined, '1']) expect(() => tickMinutes([row], buySide)).toThrow(/buySide/)
  })

  it('rejects inexact inputs, overflow, reversed time and mixed contracts', () => {
    const row = trade(42, 101, 1, 1)
    for (const price of [0, NaN, 100.01, '101']) expect(() => tickMinutes([{ ...row, price }], 1)).toThrow(/price/)
    for (const size of [0, -1, 0.5, null, '2', 2n ** 53n]) expect(() => tickMinutes([{ ...row, size }], 1)).toThrow(/size/)
    expect(() => tickMinutes([row, { ...row, size: Number.MAX_SAFE_INTEGER }], 1)).toThrow(/volume/)
    expect(() => tickMinutes([row, trade(41, 101, 1, 1)], 1)).toThrow(/ts/)
    expect(() => tickMinutes([{ ...row, ts: new Date(NaN) }], 1)).toThrow(/ts/)
    expect(() => tickMinutes([{ ...row, contract: 'NQM25' }, { ...row, contract: 'NQU25' }], 1)).toThrow(/contract/)
  })
})

describe('TradingKB NQ top 10', () => {
  it('emits only observed snapshots, with best-first quoted prices and exact resting sizes', () => {
    const rows = Object.freeze([Object.freeze(book()), Object.freeze(book(3000))])
    const heat = top10(rows)
    expect(heat.map(([time]) => time)).toEqual([minute, minute + 3])
    expect(heat[0][1]).toEqual([
      [19999.75, 1], [19999.5, 2], [19999.25, 3], [19999, 4], [19998.75, 5],
      [19998.5, 6], [19998.25, 7], [19998, 8], [19997.75, 9], [19997.5, 10],
    ])
    expect(heat[1][2]).toEqual([
      [20000.5, 2], [20001, 4], [20001.5, 6], [20002, 8], [20002.5, 10],
      [20003, 12], [20003.5, 14], [20004, 16], [20004.5, 18], [20005, 20],
    ])
  })

  it('does not repair incomplete, crossed, locked, unordered or duplicate levels', () => {
    for (const invalid of [
      { bid_px_10: null }, { ask_sz_9: undefined }, { bid_sz_1: 0 }, { ask_sz_3: 3.1 },
      { ask_px_10: 20005.01 }, { bid_px_1: 20000.5 }, { ask_px_1: 19999.5 },
      { bid_px_2: 19999.75 }, { ask_px_4: 20001.25 },
    ]) expect(() => top10([{ ...book(), ...invalid }])).toThrow()
  })

  it('rejects non-NQ or mixed contracts and ambiguous snapshot times', () => {
    for (const contract of [undefined, 'MNQM25', 'NQU25']) {
      expect(() => top10([book(), { ...book(1000), contract }])).toThrow(/contract/)
    }
    for (const offset of [-1000, 0, 500]) expect(() => top10([book(), book(offset)])).toThrow(/ts/)
  })
})
