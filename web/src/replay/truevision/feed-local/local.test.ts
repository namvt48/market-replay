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
  it('rejects ambiguous installations and tampered raw data', async () => {
    const {entry} = hydrate(draft)
    expect(()=>provider([entry,entry])).toThrow(/overlap/i)
    const broken = provider([{...entry,read:async()=>'{}'}])
    await expect(broken.loadFeed('TV_TAPE','NQ','1m',minute+12,minute)).rejects.toThrow(/digest/i)
  })
})
