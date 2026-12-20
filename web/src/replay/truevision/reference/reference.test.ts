import { describe, expect, it } from 'vitest'
import { feedCutoff } from '../feed-clock'
import { feedStatus, loadFeed } from './peer'
import { referenceDays, referenceWeeks } from './daily'

const last = 1796224200

describe('captured reference clock and auxiliary series', () => {
  it('only expands a minute-only NQTV master cursor, never a fine master or another instrument', () => {
    expect(feedCutoff('NQTV',last,false)).toBe(last+59)
    expect(feedCutoff('NQTV',last+10,true)).toBe(last+10)
    expect(feedCutoff('NQ',last,false)).toBe(last)
  })
  it('slices real ES at the last closed minute across advance and rewind, rejects gaps and wrong symbols', async () => {
    const get = (at:number) => loadFeed('TV_SSMT','NQ','1m',at,last-60)
    expect((await get(last+55))?.peerBars.at(-1)).toMatchObject({time:last,closeTicks:29685,volume:3710})
    expect((await get(last+54))?.peerBars.at(-1)?.time).toBe(last-60)
    expect(await get(last+60)).toBeUndefined()
    expect(feedStatus('TV_SSMT','NQ','1m',1796135700)).toBeUndefined()
    expect(feedStatus('TV_SSMT','MNQ','1m',last+55)).toBeUndefined()
  })
  it('admits a captured session only after close, takes it over a duplicate, preserves later local sessions', () => {
    const t=1796079600,close=t+23*3600,other={time:t,openTicks:0,highTicks:0,lowTicks:0,closeTicks:0,volume:0}
    expect(referenceDays([other],close-1).at(-1)?.time).toBeLessThan(t)
    expect(referenceDays([other],close).at(-1)).toMatchObject({time:t,closeTicks:110180,volume:690688})
    const next={...other,time:t+86400}
    expect(referenceDays([other,next],close+86400).at(-1)).toBe(next)
  })
  it('adds settled native weeks without replacing a forming week, including after rewind', () => {
    const current={time:1795993200,openTicks:107299,highTicks:110453,lowTicks:107073,closeTicks:109629,volume:1680287}
    const t=1795388400,close=t+119*3600
    expect(referenceWeeks([],close-1).at(-1)?.time).toBeLessThan(t)
    expect(referenceWeeks([],close).at(-1)).toMatchObject({time:t,closeTicks:107025})
    const result=referenceWeeks([current],last)
    expect(result.map(w=>w.time)).toEqual([1793919600,1794178800,1794783600,t,current.time])
    expect(result.at(-1)).toBe(current)
    expect(referenceWeeks([current],close-1).at(-1)?.time).toBeLessThan(t)
    // Wednesday's vendor packet also contains an active weekly snapshot with a later high. It is
    // not a verified weekly close and must not be admitted even as the cursor advances to Friday.
    expect(referenceWeeks([],current.time+119*3600).at(-1)?.time).toBe(t)
  })
})
