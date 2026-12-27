import { expect, it, vi } from 'vitest'
import type { TVContext } from '../contract'
import { studies } from '../options'
import { archiveFor, nyEpoch } from '../options/archive'
import { trtradeOptions } from './options'
import { readArchive } from './read'

vi.mock('./read', () => ({ readArchive: vi.fn() }))
const date = '2026-12-24', t = nyEpoch(date, '13:14')
const bar = (time: number, closeTicks = 100000) => ({time, openTicks:closeTicks, closeTicks, highTicks:closeTicks, lowTicks:closeTicks, volume:1})
const px = (time: number, close = 625) => [time, close, close, close, close, 5, 'ov']
const gex = { ticker:'QQQ', date, slices:[['13:14', {'625.0':[120,1,2,300], '626.0':[-20,1,2,-50]}], ['13:15', {'627.0':[500,2,1,400]}]] }
function ctx(at: number, symbol = 'NQ', bars = [bar(t)]): TVContext {
  return {symbol, bars, tickSize:.25, timeframe:'1m', dailyBars:[], inputs:{}, supplemental:{cursorTs:at, marketSource:'trtrade'}}
}
function source(rows: Record<string, unknown[]>) {
  vi.mocked(readArchive).mockImplementation(async (symbol, kind, day) => (rows[`${symbol}:${kind}:${day}`] ?? []).map(data => ({observed:t + 86400, data})))
}
async function run(id: string, context: TVContext) {
  const data = await trtradeOptions(id, context)
  return studies.find(s => s.id === id)!.run({...context, supplemental:{...context.supplemental,...data}})
}

it('projects only paired, released QQQ spots and retains the four real exposure columns', async () => {
  source({[`NQ:gex:${date}`]:[gex, gex], [`QQQ:drift:${date}`]:[{rows:[],px:[px(t),px(t+60,626)]}]})
  for (const id of ['TV_GEXHEAT','TV_GREEKS','TV_PXGAMMA','TV_GEXLV']) {
    const result = await run(id, ctx(t+114,'NQ',[bar(t),bar(t+60,120000)]))
    expect(result.draws[0]?.style.tvOptions).toMatchObject({ticker:'QQQ',ratio:40,slices:[[t,gex.slices[0][1]]],spot:[[t,625]]})
    expect(await trtradeOptions(id,ctx(t+54))).toBeUndefined()
    expect(await trtradeOptions(id,ctx(t+115,'NQ',[bar(t-60)]))).toBeUndefined()
  }
  source({[`NQ:gex:${date}`]:[gex], [`QQQ:dark:${date}`]:[{rows:[],px:[px(t-60),px(t+60)]}]})
  expect(await trtradeOptions('TV_GEXLV',ctx(t+55))).toBeUndefined()
  expect((await run('TV_GEXLV',ctx(t+115,'NQ',[bar(t),bar(t+60)]))).draws[0]?.style.tvOptions)
    .toMatchObject({slices:[[t+60,gex.slices[1][1]]],spot:[[t+60,625]]})
})

it('uses native QQQ closes and never borrows QQQ for ES; Net GEX needs no projection or premium', async () => {
  source({[`QQQ:gex:${date}`]:[gex], [`ES:gex:${date}`]:[{...gex,ticker:'SPY'}]})
  const q = await run('TV_GEXLV', ctx(t+55,'QQQ',[bar(t,2500)]))
  expect(q.draws[0]?.style.tvOptions).toMatchObject({ratio:1,spot:[[t,625]]})
  const es = ctx(t+55,'ES')
  expect(await trtradeOptions('TV_GREEKS',es)).toBeUndefined()
  const net = await run('TV_NETGEX',{...es,inputs:{dexScale:1}})
  expect(net.plots.map(p => [p.time,p.key,p.value])).toEqual([[t,'gex',.1],[t,'dex',.25]])
  expect(await trtradeOptions('TV_NETGEX',ctx(t+54,'ES'))).toBeUndefined()
  for (const id of ['TV_UWFLOW','TV_DARKPOOL','TV_SMILE']) expect(await trtradeOptions(id,es)).toBeUndefined()
  const gap = await run('TV_NETGEX',ctx(t+175,'ES',[bar(t),bar(t+60),bar(t+120)]))
  expect(gap.plots.filter(p=>p.key==='gex').map(p=>[p.time,p.value])).toEqual([[t,.1],[t+60,.5]])
})

it('releases the actual 13:14 smile only at its closed minute, without inventing an open comparison', async () => {
  const smile = {ticker:'QQQ',date,ts:'13:14',spot:625,exps:[{exp:date,dte:0,pts:[[624,20],[625,21],[626,22]]}]}
  source({[`QQQ:smile:${date}`]:[smile]})
  for (const id of ['TV_SMILE','TV_SMILEBOX']) {
    const result = await run(id,ctx(t+55))
    expect(result.draws[0]?.style.tvOptions).toMatchObject({smile,ohlc:[[t,0,0,0,25000]]})
    expect(result.legend).toContain('13:14 NY')
    expect(result.legend).not.toContain('09:31')
    for (const at of [t+54,t+60,t+300]) expect(await trtradeOptions(id,ctx(at))).toBeUndefined()
  }
})

it('gates qo1 by the NY stamp, generated_at and spot_ts, including subsecond publication and a stale trading date', async () => {
  const quote = {ticker:'QQQ',spot:625,spot_ts:'2026-12-24T13:14:58-05:00',generated_at:'2026-12-24T18:14:56.500Z',
    qo1:`tr1|QQQ|${date}|13:14|625|0DTE|cw=626`}
  const levels = (row: unknown) => source({[`NQ:levels:${date}`]:[row]})
  levels(quote)
  expect(await trtradeOptions('TV_LEVELS',ctx(t+57))).toBeUndefined()
  expect((await run('TV_LEVELS',ctx(t+58))).draws[0]?.style.tvOptions).toMatchObject({ratio:40,quote:{qo1:quote.qo1}})
  levels({...quote,generated_at:'2026-12-24T18:14:58.000001Z'})
  expect(await trtradeOptions('TV_LEVELS',ctx(t+58))).toBeUndefined()
  expect((await run('TV_LEVELS',ctx(t+59))).draws).toHaveLength(1)
  levels({...quote,generated_at:'2026-12-25T21:00:07.300174+00:00'})
  expect(await trtradeOptions('TV_LEVELS',ctx(t+59))).toBeUndefined()
  levels({...quote,spot_ts:'2026-12-26T09:22:53.088Z'})
  expect(await trtradeOptions('TV_LEVELS',ctx(t+59))).toBeUndefined()
})

it('deduplicates rolling signed minute observations and preserves net USD signs, gaps and day resets', async () => {
  const previous = '2026-12-23', p = nyEpoch(previous,'13:14')
  const row = [t,2e6,-1e6,300,4,5,6,7,8,9], later = [t+120,-1e6,1e6,-30,0,0,1,2,3,4]
  source({[`QQQ:drift:${previous}`]:[{rows:[[p,1e6,2e6,100,0,0,0,0,0,0]],px:[]}],
    [`QQQ:drift:${date}`]:[{rows:[row],px:[]},{rows:[row,later],px:[]}]})
  const context = ctx(t+175,'NQ',[bar(p),bar(t),bar(t+60),bar(t+120)])
  const flow = await run('TV_UWFLOW',context), drift = await run('TV_UWDRIFT',context)
  expect(flow.plots.filter(p=>p.key==='net').map(p=>[p.time,p.value])).toEqual([[t,3],[t+120,-2]])
  expect(drift.plots.filter(p=>p.key==='net').map(p=>[p.time,p.value])).toEqual([[t,3],[t+60,3],[t+120,1]])
  const data = await trtradeOptions('TV_UWDRIFT',context)
  expect(archiveFor(data?.options,'NQ')?.days.map(d=>d.signed)).toEqual([[[p,1e6,2e6,100]],[[t,2e6,-1e6,300],[t+120,-1e6,1e6,-30]]])
  expect(await trtradeOptions('TV_UWFLOW',ctx(t+54))).toBeUndefined()
  for (const id of ['TV_PREMFLOW','TV_NETDRIFT','TV_PREMSTRIKE']) expect(await trtradeOptions(id,context)).toBeUndefined()
})

it('clips dark prints by event seconds and requires both closed prices only for projected prints', async () => {
  const one = [t+5,625,10000,6250000,1,1,null,null,null,50,0]
  const flagged = [...one.slice(0,10),1], future = [t+58,...one.slice(1)], unpaired = [t+61,...one.slice(1)]
  source({[`QQQ:dark:${date}`]:[{rows:[one,one,flagged],px:[px(t)]},{rows:[one,future,unpaired],px:[px(t)]}]})
  const prints = async (c:TVContext) => archiveFor((await trtradeOptions('TV_DARKPOOL',c))?.options,c.symbol)?.days[0]?.darkpool?.prints
  expect(await prints(ctx(t+4,'QQQ'))).toBeUndefined()
  expect(await prints(ctx(t+5,'QQQ'))).toEqual([one,one])
  expect(await prints(ctx(t+54))).toBeUndefined()
  expect(await prints(ctx(t+55))).toEqual([one,one])
  expect(await prints(ctx(t+115,'NQ',[bar(t),bar(t+60)]))).toEqual([one,one,future])
})

it('selects one UW day revision, including its price and all parts, when advancing and rewinding', async () => {
  const one = [t+5,625,800,500000,1,1,null,null,null,6092345,0]
  const corrected = [...one.slice(0,9),6091545,0], second = [t+6,...one.slice(1)]
  const rows = [
    {observed:t+56,data:{rows:[one,one],px:[px(t)]}},
    {observed:t+58,data:{rows:[corrected],px:[px(t,626)]}},
    {observed:t+58,data:{rows:[second],px:[px(t,626)]}},
  ]
  vi.mocked(readArchive).mockImplementation(async (_,kind,d) => kind==='dark' && d===date ? rows : [])
  const read = async (s:number) => archiveFor((await trtradeOptions('TV_DARKPOOL',ctx(t+s)))?.options,'NQ')?.days[0]?.darkpool
  expect(await read(57)).toMatchObject({prints:[one,one],px:[px(t).slice(0,5)]})
  expect(await read(58)).toMatchObject({prints:[corrected,second],px:[px(t,626).slice(0,5)]})
  expect(await read(55)).toMatchObject({prints:[one,one],px:[px(t).slice(0,5)]})
})

it('prefers a WS slice over a later backfill and projects ES using only simultaneous SPY spot', async () => {
  const ws = {...gex,ticker:'SPY',slices:gex.slices.slice(0,1)}
  const daily = {...ws, resolution:15, slices:[['13:14',{'625':[999]}],gex.slices[1]],spot:[['13:14',500]]}
  source({[`ES:gex:${date}`]:[ws,daily],[`ES:spot:${date}`]:[{ticker:'SPY',date,spot:[['13:15',510]]}]})
  const c = ctx(t+115,'ES',[bar(t),bar(t+60,102000)])
  expect((await run('TV_GEXLV',c)).draws[0].style.tvOptions).toMatchObject({ticker:'SPY',ratio:50,
    slices:[[t,gex.slices[0][1]],[t+60,gex.slices[1][1]]],spot:[[t,500],[t+60,510]]})
  expect((await run('TV_GEXLV',ctx(t+55,'ES'))).draws[0].style.tvOptions).toMatchObject({spot:[[t,500]]})
  expect(await trtradeOptions('TV_GEXLV',ctx(t+54,'ES'))).toBeUndefined()
  source({[`ES:gex:${date}`]:[ws],[`QQQ:drift:${date}`]:[{px:[px(t)]}]})
  expect(await trtradeOptions('TV_GEXHEAT',ctx(t+55,'ES'))).toBeUndefined()
})

it('never replaces a previously observed surface with a later correction on rewind', async () => {
  const rows = [{observed:t+56,data:gex},{observed:t+58,data:{...gex,slices:[['13:14',{'625':[987]}]]}}]
  vi.mocked(readArchive).mockResolvedValue(rows)
  const net = async (at:number) => (await run('TV_NETGEX',ctx(at))).plots.find(p=>p.key==='gex')?.value
  expect(await net(t+58)).toBe(.987)
  expect(await net(t+57)).toBe(.1)
  expect(await net(t+54)).toBeUndefined()
})

it('releases off-grid intraday IV walls by the returned minute, never the query time or a later revision', async () => {
  const iv = {ticker:'QQQ',date,ts:'13:14',spot:625,exps:[{exp:date,dte:0,atm:21,walls:{1:626,2:627,'-1':624,'-2':623}}]}
  vi.mocked(readArchive).mockResolvedValue([{observed:t+55,data:iv},{observed:t+120,data:{...iv,spot:630}}])
  const live = (at:number) => ({...ctx(at),inputs:{mode:'live'}})
  expect((await run('TV_IVWALL',live(t+120))).draws[0].style.tvOptions).toMatchObject({iv:{spot:630}})
  expect((await run('TV_IVWALL',live(t+55))).draws[0].style.tvOptions).toMatchObject({iv,ohlc:[[t,0,0,0,25000]]})
  for (const at of [t+54,t-240,t+300]) expect(await trtradeOptions('TV_IVWALL',live(at))).toBeUndefined()
  expect(await trtradeOptions('TV_ATRAIN',ctx(t+55))).toBeUndefined()
  const prior = '2026-12-23', close = nyEpoch(prior,'16:00')
  source({[`QQQ:ivwalls:${prior}`]:[{...iv,date:prior,ts:'16:00'}]})
  for (const id of ['TV_ATRAIN','TV_IVWALL']) {
    const eod = {...ctx(t+55), supplemental:{cursorTs:t+55,minuteBars:[bar(close)]}}
    expect((await run(id,eod)).draws[0].style.tvOptions).toMatchObject({closes:{[prior]:{ts:'16:00'}},ohlc:[[close,0,0,0,25000]]})
    expect(await trtradeOptions(id,ctx(t+55))).toBeUndefined()
  }
})

it('merges cumulative premium by minute without doubling, filling gaps or leaking a future strike board', async () => {
  const tape = [['13:14',625,12e6,7e6],[t+60,627,21e6,11e6]]
  const first = {ticker:'QQQ',date,tape:tape.slice(0,1),profile:{spot:625},premium:{rows:[[625,1e6,2e6]]}}
  const later = {...first,tape,profile:{spot:627},premium:{rows:[[630,2e6,3e6]]}}
  const rows = [{observed:t+58,data:first},{observed:t+117,data:later},
    {observed:t+86400,data:{...later,tape:[['13:14',625,99e6,7e6],['13:17',625,105e6,25e6]]}}]
  vi.mocked(readArchive).mockResolvedValue(rows)
  const c = ctx(t+235,'NQ',[bar(t),bar(t+60),bar(t+120),bar(t+180)])
  const net = async (id:string) => (await run(id,c)).plots.filter(p=>p.key==='net').map(p=>[p.time,p.value])
  expect(await net('TV_NETDRIFT')).toEqual([[t,5],[t+60,10],[t+180,80]])
  expect(await net('TV_PREMFLOW')).toEqual([[t+60,5]])
  expect((await run('TV_PREMSTRIKE',c)).draws[0].style.tvOptions).toMatchObject({pack:{premium:later.premium}})
  expect((await run('TV_PREMSTRIKE',ctx(t+58))).draws[0].style.tvOptions).toMatchObject({ratio:40,pack:{premium:first.premium}})
  expect(await trtradeOptions('TV_PREMSTRIKE',ctx(t+57))).toBeUndefined()
  expect(await trtradeOptions('TV_PREMFLOW',ctx(t+54))).toBeUndefined()
  vi.mocked(readArchive).mockResolvedValue(rows.slice(-1))
  expect(await trtradeOptions('TV_PREMSTRIKE',c)).toBeUndefined()
})
