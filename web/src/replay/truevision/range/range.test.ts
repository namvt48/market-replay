import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ChartBarTicks, IndicatorInputValue, Timeframe } from '../../../api/types'
import { studies } from './index'
import { paintRangeOverlay } from './paint'
import { camera } from './fixtures/trace.mjs'
import { cases, market, baseRows, days, digestSeries } from './fixtures/market-cases.mjs'
import expected from './fixtures/draw-oracles.json'

const tickSize = 0.25
function ticks([time, open, high, low, close, volume]: number[]): ChartBarTicks {
  return { time, openTicks: open / tickSize, highTicks: high / tickSize, lowTicks: low / tickSize, closeTicks: close / tickSize, volume }
}
// Uncaptured fields are deliberately unusable: NWOG needs only the prior close and the new open.
const dailyBars = days.map(({ t, eth }) => ({ time: t, openTicks: eth.o / tickSize, closeTicks: eth.c === null ? NaN : eth.c / tickSize, highTicks: NaN, lowTicks: NaN, volume: NaN }))
function run(id: string, rows: number[][], inputs: Record<string,IndicatorInputValue> = {}, timeframe:Timeframe='1m', supplemental = {}) {
  const study = studies.find(s=>s.id===id)!
  return study.run({ bars: rows.map(ticks), tickSize, dailyBars, inputs, timeframe, symbol:'cme|NQ', supplemental })
}
function state(id:string,rows:number[][]) {
  return z.object({state:z.object({marks:z.array(z.object({i:z.number()}).passthrough())})}).parse(run(id,rows).draws[0].style.tvRange).state
}

describe('pinned TrueVision NQ source: exact projected strokes, box geometry, labels and fill styles',()=>{
  for (const [ix,[id,set,prefixes,opts,narrow]] of cases.entries()) {
    it(`${id} ${set}, ${prefixes.length} prefix(es), ${JSON.stringify(opts ?? {})}`,()=>{
      const rows = set === 'base' ? baseRows : market.bar
      const traces = prefixes.map((n:number)=>{
        const prefix = rows.slice(0,n), cam = camera(prefix,narrow)
        const result = run(id,prefix,opts)
        if (result.draws[0]?.style.tvRange) paintRangeOverlay(cam,result.draws[0].style.tvRange)
        return cam.summarize()
      })
      expect(traces.at(-1)).toEqual(expected[ix].final)
      expect(digestSeries(traces)).toBe(expected[ix].digest)
    })
  }
})

describe('replay confirmation and distinct feeds',()=>{
  it('uses only the latest midnight open for a saved zero-day CB MOR preset',()=>{
    const rows = ['2026-12-02T05:00Z','2026-12-03T05:00Z'].map((iso,i)=>[Date.parse(iso)/1000,100+i,102,99,101,5])
    const latest = {t:rows[1][0]*1000,base:101}
    const payload = (days:number)=>run('IXR_CBMOR',rows,{days}).draws[0].style.tvRange
    expect(payload(0)).toMatchObject({state:[latest]})
    expect(payload(2)).toMatchObject({state:[{t:rows[0][0]*1000,base:100},latest]})
  })
  it('DTT backs the glyph to the pivot but cannot know it before the second right-hand candle',()=>{
    expect(state('TV_DTT',baseRows.slice(0,11)).marks).toEqual([])
    expect(state('TV_DTT',baseRows.slice(0,12)).marks[0]).toMatchObject({i:9,side:1})
    expect(run('TV_DTT',baseRows,{},'5m').draws[0].label).toBe('DTT: on 1-minute charts only')
  })
  it('GBT never uses the final candle even as a swing-confirming right neighbour',()=>{
    expect(state('IXR_GBT',market.bar.slice(0,8)).marks.some(m=>m.i===6)).toBe(false)
    expect(state('IXR_GBT',market.bar.slice(0,9)).marks.find(m=>m.i===6)).toMatchObject({hits:[7]})
  })
  it('GB and SD Range use the actual 09:00 exit minute, never the next minute of an uncut supplemental array',()=>{
    const all=baseRows.map(ticks), last=all.at(-1)!, before=last.time-60
    for (const id of ['IXR_GBR69','IXR_SDR69']) {
      const fiveMin=baseRows.filter((_,i)=>i%5===0)
      const calculate=(cursorTs:number)=>run(id,fiveMin.filter(r=>r[0]<=cursorTs),{},'5m',{minuteBars:all,cursorTs})
      expect(calculate(before).draws[0].style.tvRange).toMatchObject({state:{bEnd:null}})
      expect(calculate(last.time).draws[0].style.tvRange).toMatchObject({state:{rh:27333,rl:27051.25,bEnd:last.time*1000,bOpen:27056.25}})
      expect(run(id,fiveMin,{},'5m').draws[0].label).toContain('1-minute')
    }
  })
  it('NWOG omits the new week until the ETH day is released by replay2.js',()=>{
    const mondayOpen=1795993200, cutoff=mondayOpen+23*3600
    const schema=z.object({state:z.array(z.object({t0:z.number(),btm:z.number(),top:z.number()}))})
    const read=(cursorTs:number)=>schema.parse(run('IXR_NWOG',[[cursorTs,26825,26825,26825,26825,1]],{},'1m',{cursorTs}).draws[0].style.tvRange).state
    expect(read(cutoff-60)[0].t0).toBeLessThan(mondayOpen)
    expect(read(cutoff)[0]).toMatchObject({t0:mondayOpen,btm:26756.25,top:26824.75})
  })
})
