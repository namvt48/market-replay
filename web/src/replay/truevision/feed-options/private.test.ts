import {it,expect} from 'vitest'
import {createHash} from 'node:crypto'
import {project} from './private-pack.mjs'

// Isolated contract cases, never installed in a client or labeled market data.
const digest='a'.repeat(64), minute=1796224200
const base={version:1,sourceSha256:digest,symbol:'NQ',ticker:'QQQ',date:'2026-12-02',observedAt:minute+55.25}
it('keeps the original signed dollars, never publishes historical slots before observation',()=>{
  const ticks=[[minute,-3,14,-1]],snapshot={...base,kind:'signed',ticks}
  const p=project(snapshot,digest)
  expect(p.coverage[0]).toMatchObject({ids:['TV_UWDRIFT','TV_UWFLOW'],first:minute+56,last:minute+59})
  expect(p.pack).toBe('private-'+createHash('sha256').update(p.raw).digest('hex'))
  expect(JSON.parse(p.raw).options.days[0].signed).toEqual(ticks)
  for(const bad of [{ticker:'SPY'},{date:'2026-12-03'},{observedAt:minute+54},{ticks:[]},{ticks:[...ticks,...ticks]},{sourceSha256:'b'.repeat(64)}])expect(()=>project({...snapshot,...bad},digest)).toThrow()
})
it('requires same-minute ETF and future observations for every dark-pool conversion',()=>{
  const p={...base,kind:'dark',prints:[[minute+4,660,350,231000,-1,true]],px:[[minute,659,661,658,660]],conversionCloses:[[minute,27000]]}
  expect(JSON.parse(project(p,digest).raw).options.conversionCloses.rows).toEqual(p.conversionCloses)
  for(const bad of [{conversionCloses:[[minute-60,27000]]},{px:[[minute-60,659,661,658,660]]},{prints:[[minute+57,660,350,231000,-1,true]]},{prints:[[minute+4,660,350,231000,0,null]]}])expect(()=>project({...p,...bad},digest)).toThrow()
})
