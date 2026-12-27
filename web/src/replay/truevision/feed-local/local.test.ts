import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest'
import {webcrypto, createHash} from 'node:crypto'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {compile} from './compile'
import {provider} from './provider'
import {validate, type Input} from './validate'
import {nyEpoch} from '../options/archive'
import {packet} from '../flow/packets'
import {studies as flowStudies} from '../flow'
import {withEstimates} from './confluence'
import {interestLevels} from '../options/estimated'
import {studies as optionsStudies} from '../options'

const date = '2026-12-04', minute = nyEpoch(date,'09:30')
const draft: Input = {version:1,kind:'prints',symbol:'NQ',dataSymbol:'NQ',from:minute,until:minute+300,
  sourceSha256:'0'.repeat(64),rows:[[minute+5,101,4,1],[minute+8.75,102,6,0],[minute+120,102,1,1]],availableAt:[minute+5,minute+12,minute+120]}
function hydrate(raw: Input) {
  const text = JSON.stringify(raw), digest = createHash('sha256').update(text).digest('hex'), read = vi.fn(async () => text)
  const entry = {header:validate(raw).header,read,digest}
  return {api:provider([entry]),read,entry}
}
beforeAll(() => vi.stubGlobal('crypto',webcrypto))
afterAll(() => vi.unstubAllGlobals())

describe('private local replay packs', () => {
  it('minimizes payout on released OI, including unquoted strikes, without zero-filling missing legs',()=>{
    expect(interestLevels([[95,10,1],[100,3,1],[105,1,11]])).toEqual({mp:100,oic:95,oip:105})
    expect(interestLevels([[95,10,0],[100,0,10]])).toEqual({mp:95,oic:95,oip:100})
    expect(interestLevels([[95,10,null],[100,0,10]])).toEqual({mp:null,oic:95,oip:100})
  })
  it('projects only closed ETF minutes, confines estimated levels to released slots and scores past groups as of the trade',async()=>{
    const t=nyEpoch('2026-03-02','10:00')
    const model={oi:[[99,1,11],[100,7,3],[101,10,1]],iv:[23,101,99,102,98],greeks:[[99,2,3,-4],[101,-1,0,7]]}
    const row=[t,[100,101,102,103,104],[[99,1,5],[101,7,1]],model]
    const raw:Input={...draft,kind:'options0dte',dataSymbol:'QQQ',from:t,until:t+300,rows:[row],availableAt:[t+55]}
    const {api}=hydrate(raw)
    const load=(id:string,d:number)=>api.loadFeed(id,'NQ','1m',t+d,t)
    expect(await load('TV_LEVELS',54)).toBeUndefined()
    expect(await load('TV_LEVELS',300)).toBeUndefined()
    expect(await load('TV_BIG3',115)).toBeUndefined()
    expect(await load('TV_UWDRIFT',115)).toBeUndefined()
    const bars=[0,60,120].map(d=>({time:t+d,openTicks:800,highTicks:810,lowTicks:780,closeTicks:d?808:800,volume:2}))
    const context={symbol:'NQ',timeframe:'1m' as const,tickSize:.25,bars,dailyBars:[],inputs:{},supplemental:{cursorTs:t+175,big:[[t+59,202,60,1],[t+75,202,60,1]]}}
    const c=await withEstimates('TV_BIG3',context,api)
    const byTime=c.supplemental!.eventLevels as Map<number,[number,string][]>
    expect([...byTime.keys()]).toEqual([t+60])
    expect(byTime.get(t+60)).toContainEqual([202,expect.stringContaining('CW')])
    expect((await withEstimates('TV_OFPLAN',context,api)).supplemental?.historicalGex).toBeUndefined()
    const plan=await withEstimates('TV_OFPLAN',{...context,inputs:{historicalGex:true}},api)
    expect(plan.supplemental?.historicalGex).toMatchObject({ratio:202/102,list:[{p:200,pts:1},{p:196,pts:1}]})
    for(const d of [115,114,55]) {
      const data=await load('TV_LEVELS',d)
      expect(data?.modelSpot).toBe(d===115?101:100)
      expect(data?.projectionMinute).toBe(d===115?t+60:t)
    }
    const run=async(id:string)=>optionsStudies.find(s=>s.id===id)!.run({...context,inputs:{mode:'live',dexScale:1},supplemental:{...await load(id,115),cursorTs:t+115}})
    expect((await run('TV_LEVELS')).draws[0].style.tvOptions).toMatchObject({ratio:2,quote:{spot:101,estimated:expect.arrayContaining([{key:'flip',k:101},{key:'mp',k:100}])}})
    expect((await run('TV_OPTLV')).draws[0].style.tvOptions).toMatchObject({pack:{levels:{call_wall:101,put_wall:99,flip:101}}})
    expect((await run('TV_IVWALL')).draws[0].style.tvOptions).toMatchObject({iv:{ts:'10:00',spot:100}})
    expect((await run('TV_GREEKS')).draws[0].style.tvOptions).toMatchObject({slices:[[t,{'99':[-4,2,3,-4,1,-5]}]]})
    expect((await run('TV_NETGEX')).plots.map(p=>p.value)).toEqual([.002,.003,.002,.003])
    for(const changed of [{iv:[23,99,101,98,102]},{oi:[[99,1,1]]},{greeks:[[99,null,0,7]]}])
      expect(()=>validate({...raw,rows:[[...row.slice(0,3),{...model,...changed}]]})).toThrow()
  })
  it('keeps menu reads cold, withholds an unobserved minute, and releases each trade only after publication', async () => {
    const {api,read} = hydrate(draft)
    for (const [id,symbol,tf,t] of [['TV_BIG','NQ','1m',minute+12],['TV_TAPE','MNQ','1m',minute+12],['TV_TAPE','NQ','5m',minute+12],['TV_TAPE','NQ','1m',minute+4],['TV_TAPE','NQ','1m',minute+80],['TV_TAPE','NQ','1m',minute+300]] as const) {
      expect(api.feedStatus(id,symbol,tf,t)).toBeUndefined()
      expect(await api.loadFeed(id,symbol,tf,t,minute)).toBeUndefined()
    }
    expect(api.feedExample('TV_TAPE','NQ','1m')).toBe(minute+5)
    expect(api.feedStatus('DC_SOTI','NQ','1m',minute+9)).toBe('partial')
    expect(read).not.toHaveBeenCalled()
    expect((await api.loadFeed('DC_SOTI','NQ','1m',minute+9,minute))?.prints).toEqual(draft.rows.slice(0,1))
    expect((await api.loadFeed('TV_TAPE','NQ','1m',minute+12,minute+6))?.prints).toEqual(draft.rows.slice(1,2))
    expect(await api.loadFeed('TV_TAPE','NQ','1m',minute+12,minute+11)).toBeUndefined()
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('uses the same closed 5s bucket for Tape and Delta, without advancing event-time packs', async () => {
    const rows = [[minute+51,100,2,0],[minute+59,100,5,1],[minute+59.999,100,1,1],[minute+60,101,10,1]]
    const raw: Input = {...draft,until:minute+120,rows,availableAt:rows.map(r=>r[0])}
    const tape = hydrate({...raw,kind:'prints5s'}), events = hydrate(raw)
    const fp = hydrate({...raw,kind:'footprint',rows:[[minute,400,400,400,400,8,[[100,2,6]]]],availableAt:[minute+55]})
    expect(()=>provider([tape.entry,events.entry])).toThrow(/overlap/i)
    const bars = [0,60].map(t=>({time:minute+t,openTicks:400,highTicks:400,lowTicks:400,closeTicks:400,volume:t?10:8}))
    const calc = async (api:typeof tape.api,id:string,offset:number) => {
      const cursorTs=minute+offset, data=await api.loadFeed(id,'NQ','1m',cursorTs,minute)
      return flowStudies.find(s=>s.id===id)!.run({bars:bars.filter(b=>b.time<=cursorTs),dailyBars:[],timeframe:'1m',
        symbol:'NQ',tickSize:.25,inputs:{type:'volume'},supplemental:{...data,cursorTs}}).plots[0]?.value
    }
    expect(await calc(events.api,'TV_TAPE',55)).toBe(2/56)
    expect(await calc(tape.api,'TV_TAPE',54)).toBe(2/55)
    expect(await calc(fp.api,'TV_DELTA',55)).toBe(4)
    for (const offset of [55,59,60,55]) expect(await calc(tape.api,'TV_TAPE',offset)).toBe(8/60)
    const late = hydrate({...raw,kind:'prints5s',availableAt:[minute+51,minute+60,minute+60,minute+60]})
    expect(await calc(late.api,'TV_TAPE',55)).toBe(2/60)
    expect((await tape.api.loadFeed('TV_TAPE','NQ','1m',minute+55,minute))?.prints).toEqual(rows.slice(0,3))
  })
  it('checks grouped NQ order data from the genuine parity fixture without installing it', async () => {
    const original = join(process.cwd(),'src/replay/truevision/flow/nq-parity.json.gz'), file = await readFile(original)
    const {orders} = JSON.parse(gunzipSync(file).toString()) as {orders:number[][]}
    const asOf = 1796398980, start = asOf-80
    const rows = orders.filter(r => r[0] >= start && r[0] < asOf)
    const dir = await mkdtemp(join(tmpdir(),'tv-private-pack-'))
    try {
      const source = join(dir,'input.json')
      // Conservative test watermark: never infer when each group finalized from its event time.
      await writeFile(source,JSON.stringify({...draft,kind:'big',from:start,until:asOf+1,bigMin:50,rows,availableAt:rows.map(()=>asOf),sourceSha256:createHash('sha256').update(file).digest('hex')}))
      await expect(compile(source,source)).rejects.toThrow(/source SHA-256 mismatch/)
      const {text,header,digest,report} = await compile(source,original)
      expect(report.observations).toBe(3)
      const api = provider([{header,read:async()=>text,digest}])
      expect(api.feedStatus('TV_BIG2','NQ','1m',asOf-1)).toBeUndefined()
      const result = await api.loadFeed('TV_BIG2','NQ','1m',asOf,asOf-30)
      expect(packet('big',result?.big)).toEqual([[1796398955.699,27002.5,25,1,25,10,27001.25,27003.75],[1796398976.127,27008.5,25,0,25,9,27010,27007.75]])
      expect(result).not.toHaveProperty('prints')
    } finally {await rm(dir,{recursive:true,force:true})}
  })
  it('accepts full observed depth, not snapshots from the future or guessed price on a price-free tape', async () => {
    const rows = [[minute,[[99,8]],[[100,12]]],[minute+20,[[99,6]],[[100,10]]]]
    const {api} = hydrate({...draft,kind:'heat',rows,availableAt:[minute+1,minute+23]})
    expect((await api.loadFeed('TV_HEATMAP','NQ','1m',minute+22,minute))?.heat).toEqual(rows.slice(0,1))
    expect(api.feedStatus('TV_TAPE','NQ','1m',minute+22)).toBeUndefined()
    expect(()=>validate({...draft,rows:[[minute,3,1]],availableAt:[minute]})).toThrow()
    expect(()=>validate({...draft,dataSymbol:'MNQ'})).toThrow()
    expect(()=>validate({...draft,availableAt:[minute,minute,minute]})).toThrow()
    expect(()=>validate({...draft,kind:'anything'})).toThrow()
  })
  it('selects only an explicitly published smile inside its own ETF/date/slot', async () => {
    const s = {date,ts:'09:30',ticker:'QQQ',availableAt:minute+12,spot:100,exps:[{exp:date,dte:0,pts:[97,98,99,100,101,102,103].map(k=>[k,22])}]}
    const input: Input = {...draft,kind:'smile',dataSymbol:'QQQ',rows:[s],availableAt:[s.availableAt]}
    const {api} = hydrate(input)
    expect(api.feedStatus('TV_SMILE','NQ','1m',minute+11)).toBeUndefined()
    expect((await api.loadFeed('TV_SMILE','NQ','1m',minute+12,minute))?.options).toEqual({ticker:'QQQ',days:[{date,smiles:[s]}]})
    expect(api.feedStatus('TV_SMILEBOX','NQ','1m',minute+300)).toBeUndefined()
    for (const override of [{ticker:'SPY'},{date:'2026-12-03'},{ts:'09:25'},{availableAt:undefined}]) expect(()=>validate({...input,rows:[{...s,...override}]})).toThrow()
  })
  it('accepts only the timely previous weekday VIX close for the RTH date, never a current or forming close', async () => {
    const prev = nyEpoch('2026-12-03','16:15'), row = [prev,17.2,17.8,17,17.4]
    const input: Input = {...draft,kind:'vixClose',dataSymbol:'VIX',rows:[row],availableAt:[prev]}
    const {api} = hydrate(input)
    expect((await api.loadFeed('TV_ER','NQ','1m',minute,minute))?.vixRows).toEqual([row])
    for (const stamp of [prev-60,minute]) expect(()=>validate({...input,rows:[[stamp,...row.slice(1)]],availableAt:[stamp]})).toThrow()
    expect(()=>validate({...input,availableAt:[prev+1]})).toThrow()
  })
  it('withholds forming NQ minutes, restores the prior footprint and reconciles the ladder', async () => {
    const bar = [minute,400,401,400,401,8,[[100,2,3],[100.25,0,3]]]
    const fp: Input = {...draft,kind:'footprint',until:minute+120,rows:[bar,[minute+60,...bar.slice(1)]],availableAt:[minute+55,minute+115]}
    const {api} = hydrate(fp)
    const load = (n:number) => api.loadFeed('TV_DELTA','NQ','1m',minute+n,minute)
    expect(await load(54)).toBeUndefined()
    expect((await load(115))?.deltaByTime).toEqual({[minute]:4,[minute+60]:4})
    expect((await load(114))?.deltaByTime).toEqual({[minute]:4})
    expect((await load(60))?.flowMinute).toBe(minute)
    expect((await load(55))?.footprintByTime).toEqual({[minute]:bar[6]})
    expect(await load(120)).toBeUndefined()
    expect(api.feedStatus('TV_BIG3','NQ','1m',minute+55)).toBeUndefined()
    expect(()=>validate({...fp,rows:[[...bar.slice(0,5),9,bar[6]]],availableAt:[minute+55]})).toThrow(/footprint/)
    expect(()=>validate({...fp,availableAt:[minute+54,minute+115]})).toThrow(/settlement/)
  })
  it('does not bridge a missing gamma slot, infer DEX, or expose unreleased calls on rewind', async () => {
    const {api} = hydrate({...draft,kind:'gamma0dte',dataSymbol:'QQQ',until:minute+900,
      rows:[[minute,[500,499,498,497,496],[[501,3,2]]],[minute+600,[501,502,503,504,505],[[501,1,4]]]],availableAt:[minute+55,minute+660]})
    const load = (n:number) => api.loadFeed('TV_PXGAMMA','NQ','1m',minute+n,minute)
    expect(await load(300)).toBeUndefined()
    expect(await load(659)).toBeUndefined()
    expect((await load(115))?.options).toMatchObject({days:[{surface:{spot:[['09:30',500],['09:31',499]]}}]})
    expect((await load(114))?.options).toMatchObject({days:[{surface:{spot:[['09:30',500]]}}]})
    expect((await load(114))?.projectionMinute).toBe(minute)
    expect((await load(660))?.options).toMatchObject({days:[{surface:{slices:[['09:40',{'501':[-3,null,null,null,1,-4]}]]}}]})
    expect((await load(55))?.options).toMatchObject({days:[{surface:{slices:[['09:30',{'501':[1,null,null,null,3,-2]}]]}}]})
    expect(api.feedStatus('TV_LEVELS','NQ','1m',minute+55)).toBeUndefined()
  })
  it('rejects ambiguous installations and tampered raw data', async () => {
    const {entry} = hydrate(draft)
    expect(()=>provider([entry,entry])).toThrow(/overlap/i)
    const broken = provider([{...entry,read:async()=>'{}'}])
    await expect(broken.loadFeed('TV_TAPE','NQ','1m',minute+12,minute)).rejects.toThrow(/digest/i)
  })
})
