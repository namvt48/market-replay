import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {describe,it,expect} from 'vitest'
import {feedStatus,loadFeed,alignFeedContext} from './index'
import {runTrueVision} from '../registry'
import manifest from './manifest.json'
import nodes from '../profiles/fixtures/oracles.json'
import reference from '../flow/reference.json'

const root='src/replay/truevision/', fixture=JSON.parse(gunzipSync(readFileSync(root+'flow/nq-parity.json.gz')))
const pin=1796224200,start=1795993200,last=1796421540
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function native(rows,supplemental={}) {
  return {symbol:'NQ',timeframe:'1m',tickSize:.25,dailyBars:[],inputs:{},bars:rows.map(([time,o,h,l,c,volume])=>({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume})),supplemental:{...supplemental,session:'eth'}}
}
async function captured(id,ctx,at=ctx.bars.at(-1).time+55) {
  const data=await loadFeed(id,'NQ','1m',at,ctx.bars[0].time)
  expect(data,`${id} at ${at}`).toBeDefined()
  return alignFeedContext(id,{...ctx,supplemental:{...ctx.supplemental,...data,cursorTs:at}})
}
const run=(id,c)=>runTrueVision(id,c)
const flow=r=>r.draws.find(d=>d.style?.tvFlow)?.style.tvFlow
const profile=r=>r.draws.find(d=>d.style?.tvProfile)?.style.tvProfile

describe('source-locked NQ supplemental pack v1',()=>{
  it('decodes the entire source tape of 6898 minute rows, including the exact 3729-row earlier capture',async()=>{
    const packet=await loadFeed('TV_DELTA','NQ','1m',last+55,start)
    const rows=packet.flowSourceBars.map(b=>[b.time,b.openTicks/4,b.highTicks/4,b.lowTicks/4,b.closeTicks/4,b.volume,packet.deltaByTime[b.time]])
    expect(rows).toHaveLength(6898);expect(hash(rows)).toBe('3952c31c0730e09c496bbcdd7031208574e73543d1221e501bfc2a48336173bb')
    expect(hash(rows.slice(0,3729))).toBe('392dbea3a3c2bcb6f69e743027969ede24a6c099b32c06b2b48a6bf7f3548f10')
    for(const block of manifest.chunks){
      const encoded=readFileSync(`${root}feed-flow/pack-v1/${block.file}.b64`,'utf8'),bytes=Buffer.from(encoded,'base64')
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(block.gzipSha256)
      expect(createHash('sha256').update(gunzipSync(bytes)).digest('hex')).toBe(block.sha256)
    }
  })
  it('rejects unsupported series and gaps, and never releases a forming minute or carries a finished recording',async()=>{
    for (const [id,s,tf,at] of [['TV_HEATMAP','NQ','1m',pin+55],['TV_CVD','MNQ','1m',pin+55],['TV_CVD','NQ','5m',pin+55],['TV_DELTA','NQ','1m',start+54],['TV_DELTA','NQ','1m',1796135700],['TV_HVN','NQ','1m',last+60],['TV_TAPE','NQ','1m',1796396400],['TV_DELTA','NQ','1m',last+60]])expect(feedStatus(id,s,tf,at)).toBeUndefined()
    for(const [at,end] of [[pin+55,pin],[pin+59,pin],[pin+54,pin-60],[pin+55,pin]]){
      const p=await loadFeed('TV_DELTA','NQ','1m',at,pin-60)
      expect(p.flowSourceBars.at(-1).time).toBe(end);expect(+Object.keys(p.deltaByTime).at(-1)).toBe(end)
    }
    expect(await loadFeed('TV_DELTA','NQ','1m',pin+54,pin)).toBeUndefined()
  })
  it('uses the common chart timestamps only, resets after missing source minutes and never writes chart candles',async()=>{
    const local=native([[1796135640,1,1,1,1,10],[1796135700,2,2,2,2,20],[1796135820,3,3,3,3,30],[1796135880,4,4,4,4,40]])
    const frozen=structuredClone(local.bars), c=await captured('SCR_Delta_EMA',local,1796135880+5)
    expect(c.bars.map(b=>b.time)).toEqual([1796135820]);expect(c.supplemental.feedNote).toMatch(/chart feed differs.*reset/);expect(local.bars).toEqual(frozen)
    expect(run('SCR_Delta_EMA',c).plots.map(p=>p.value)).toEqual([c.supplemental.deltaByTime[1796135820],c.supplemental.deltaByTime[1796135820]])
  })
  it('reconciles both sides of every exact footprint minute and reproduces native ETH/RTH profiles, including rewind',async()=>{
    for(const [t,n,levels] of [[pin,3729,205426],[1796331540,5458,315212],[last,6898,418717]]){
      const p=await loadFeed('TV_HVN','NQ','1m',t+55,start), fp=p.footprintByTime
      expect(Object.keys(fp)).toHaveLength(n);let count=0
      for(const b of p.flowSourceBars){const rows=fp[b.time];if(!rows)continue
        let v=0,d=0;for(const [,bid,ask] of rows){v+=bid+ask;d+=ask-bid}count+=rows.length
        if(v!==b.volume||d!==p.deltaByTime[b.time])throw Error(`Footprint mismatch ${b.time}`)
      }
      expect(count).toBe(levels)
    }
    for(const t of [pin,pin-60,pin]){
      const p=await loadFeed('TV_MAXLV','NQ','1m',t+55,t),{eth,rth}=p.profileSnapshot
      if(t===pin){expect(hash(eth.profile)).toBe('85f887268c8e493697a2e7a70c430d173e9b6abf34ea45efbd147c08927594a5');expect(hash(rth.profile)).toBe('c8da12b8a592511dc0753995266304c900ba04c233ef3779f43a83332e3b7d40')}
      expect(eth.vwap).toBe(t===pin?27400.61:27400.54)
    }
  })
  it('preserves native session readouts independently of the OHLCV settings and never uses the live DOM legend',async()=>{
    const c=native([[pin,100,100,100,100,1]])
    for(const [session,legend] of [['eth','27400.61'],['rth','27420.79']]){
      const r=run('TV_VWAP',await captured('TV_VWAP',{...c,supplemental:{session}}));expect(r.legend).toBe(legend);expect(r.plots.find(p=>p.key==='vwap').value).toBe(100)
    }
  })
  it('scores Big3 against merged option strikes before session levels only during the released window',async()=>{
    const market=[[27400.61,'ETH VWAP'],[27450,'ETH POC'],[27533.25,'ETH VAH'],[27340,'ETH VAL'],[27420.79,'RTH VWAP'],[27438.5,'RTH POC'],[27552.25,'RTH VAH'],[27366.5,'RTH VAL'],[27553,'RTH IB high'],[27290.5,'RTH IB low']]
    const options=[[27970,'CW ALL'],[27764.25,'OI C'],[27558.5,'CW · GAMMA C'],[27522.5,'FLIP'],[27448,'ZERO G'],[27353,'GAMMA P'],[27270.75,'MAX PAIN'],[27147.25,'PW · MAGNET'],[26736,'OI P · PW ALL']]
    for(const offset of [55,60,54,59]) {
      const p=await loadFeed('TV_BIG3','NQ','1m',pin+offset,pin-60)
      if(offset===55 || offset===59) expect(p.levels).toEqual([...options,...market])
      else {
        expect(p.levels.every(([,label])=>/^(ETH|RTH) /.test(label))).toBe(true)
        expect(p.feedNote).toContain('no recorded option walls/flip')
      }
    }
  })
  it('keeps released daily profiles and previous-week identity without replaying a future weekly close',async()=>{
    const c=native([[pin,27410.5,27422,27398.75,27407.25,1857]])
    for(const id of ['TV_PLAN','TV_OFPLAN','DC_CONFL','TV_DAILY','DC_IMPORTANT','DC_PIVOT','DC_PML','TV_REACT','TV_PANEL_DP2','TV_PROFILE']){
      const ctx=await captured(id,c),s=ctx.supplemental
      expect(s.days).toHaveLength(18);expect(s.days.every(d=>d.t+23*3600<=pin)).toBe(true)
      expect(s.weeks.at(-2).poc).toBe(26850);expect(s.weeks.at(-1)).toEqual({t:start,w:'2026-11-30',o:26824.75,h:27613.25,l:26768.25,c:27407.25})
      if(id.startsWith('TV_PANEL') || id==='TV_PROFILE')expect(s.profileSnapshot.days.at(-1).prof).toEqual(s.days.at(-1).prof)
      else expect(s.minuteBars).toHaveLength(3729)
      const output=run(id,ctx);expect(output.draws[0].style.tvProfile??output.draws[0].style.tvLevels).toBeDefined()
    }
  })
  it('matches the archived RTH calculator, including capture-only inputs even when chart prices disagree',async()=>{
    const rows=fixture.rth, at=rows.at(-1)[0]+55, orig=native(rows,{deltaByTime:Object.fromEntries(rows.map(r=>[r[0],r[6]])),footprintByTime:Object.fromEntries(rows.map(r=>[r[0],r[8]])),cursorTs:at+4.999999})
    const local={...orig,bars:orig.bars.map(b=>({...b,volume:b.volume+1})),supplemental:{session:'eth'}}
    const ids='TV_DELTA TV_CVD TV_BIDASK TV_DDIV DC_DELTAPCT SCR_Delta_EMA TV_EFFORT TV_VOLFILTER DC_SPRINT DC_DIV DC_VSWING DC_STATS TV_CSTAT DC_EFFORT TV_EFFAT TV_EXSIG VOL TV_CLUSTER TV_STACKED TV_MAXLV DC_IMBREJ DC_STOP DC_UA DC_AGAP DC_RATIO'.split(' ')
    for(const id of ids){const study=run(id,await captured(id,local)),ref=run(id,orig)
      expect(study.plots,id).toEqual(ref.plots);expect(study.legend,id).toBe(ref.legend)
      const prep=flow(study)?.prepared,old=flow(ref)?.prepared
      if(id==='TV_MAXLV')expect(hash(prep)).toBe('a90e07a7ef11a1bafb427f593457d83880465b8973b2c1736945f8b39940032e') // first maximum in the captured native row order
      else if(id==='TV_CLUSTER')expect([...prep].sort((a,b)=>a.i-b.i||a.p-b.p)).toEqual([...old].sort((a,b)=>a.i-b.i||a.p-b.p)) // old export was price-sorted
      else expect(prep,id).toEqual(old)
      expect(flow(study)?.result,id).toEqual(flow(ref)?.result)
    }
    for(const id of ['TV_PROFILE','TV_PROFILE2','TV_PANEL_VP','TV_PANEL_VP2','TV_PANEL_DP','TV_PANEL_DP2','TV_FE_RANGE','TV_FE_SWING','TV_DYN']){
      const enriched=await captured(id,local),study=run(id,enriched)
      const ref=run(id,{...orig,supplemental:{...orig.supplemental,profileSnapshot:enriched.supplemental.profileSnapshot}})
      expect(study.legend,id).toBe(ref.legend);expect(study.plots,id).toEqual(ref.plots)
      expect(profile(study)?.prepared,id).toEqual(profile(ref)?.prepared)
    }
    expect(profile(run('TV_HVN',orig)).prepared).toEqual(nodes.nodes390)
    const hvnCtx=await captured('TV_HVN',local),full=await captured('TV_HVN',native(fixture.all.filter(r=>r[0]<=rows.at(-1)[0])))
    expect(profile(run('TV_HVN',hvnCtx)).prepared).toEqual(profile(run('TV_HVN',full)).prepared)
  })
  it('releases incomplete tape without inventing execution prices and reproduces all 26 measured speed and wick values',async()=>{
    const rows=fixture.all.slice(-26),c=native(rows),p=await captured('TV_TAPE',c)
    expect(p.supplemental.prints).toHaveLength(48406);expect(p.supplemental.prints.every(r=>r[1]===null)).toBe(true)
    const speed=run('TV_TAPE',p).plots.filter(r=>r.key==='Speed').map(r=>r.value)
    const inst=run('DC_SOTI',await captured('DC_SOTI',c)).plots.map(r=>r.value)
    const cd=flow(run('DC_CDCANDLE',await captured('DC_CDCANDLE',c))).result
    expect(cd.map((q,i)=>[speed[i],inst[i],q.o,q.h,q.l,q.c,q.ma])).toEqual(reference.minutes.map(([,sp,,pk,,o,h,l,c,ma])=>[sp,pk,o,h,l,c,ma]))
    const stats=flow(run('DC_MSTAT',await captured('DC_MSTAT',c))).prepared
    expect(stats.nd).toBe(1);expect(stats.pct).toBe(fixture.tape.ticks.map(r=>r[1]).sort((a,b)=>a-b)[Math.floor(.99*48406)])
    const dc=run('DC_STATS',await captured('DC_STATS',{...c,inputs:{cot:true}}));expect(dc.legend).toMatch(/COT unavailable/)
  })
  it('uses the reconciled execution path only once the minute closes, including after rewind',async()=>{
    const t=1796418000, from=t-60
    for(const [at,closed] of [[t+54,false],[t+55,true],[t+54,false]]){
      const p=await loadFeed('DC_CDCANDLE','NQ','1m',at,from)
      expect(p.deltaPath[t]).toEqual(closed?[-84,238]:undefined)
      if(closed){
        const c=alignFeedContext('DC_CDCANDLE',{...native([]),bars:p.flowSourceBars,supplemental:{...p,cursorTs:at}})
        const q=flow(run('DC_CDCANDLE',c)).result.at(-1)
        expect([q.l-q.o,q.h-q.o,q.c-q.o]).toEqual([-84,238,168])
      }
    }
  })
  it('keeps observed earlier candle wicks after the tape ends but never carries the last tape speed',async()=>{
    const t=fixture.tape,cut=t.bars.at(-1)[0]+60
    const after=await loadFeed('DC_CDCANDLE','NQ','1m',cut+55,t.bars[0][0])
    expect(after.prints).toHaveLength(t.ticks.length);expect(after.prints.at(-1)[0]).toBeLessThan(cut)
    expect(await loadFeed('TV_TAPE','NQ','1m',cut+55,t.bars[0][0])).toBeUndefined()
  })
  it('uses recorded M1 prices and matched grouped orders, not the first minute masquerading as H1',async()=>{
    const base=Math.floor(pin/3600)*3600
    const chart={...native([[base,1,1,1,1,1]]),timeframe:'1h'}
    const packet=await loadFeed('TV_BIG','NQ','1h',pin+55,base)
    const ctx=alignFeedContext('TV_BIG',{...chart,supplemental:{...packet,cursorTs:pin+55}})
    const p=flow(run('TV_BIG',ctx)), minutes=packet.flowSourceBars
    expect(p.list).toMatchObject([{timestamp:base*1000,open:minutes[0].openTicks/4,close:minutes.at(-1).closeTicks/4,
      volume:minutes.reduce((sum,m)=>sum+m.volume,0)}])
    expect(p.feed.ohlc.at(-1)[0]).toBe(pin)
    const orders=packet.big.filter(r=>r[0]>=base && r[0]<pin+60)
    expect(orders.length).toBeGreaterThan(0)
    expect(p.feed.big).toEqual(orders)
    expect(feedStatus('TV_BIG','NQ','1d',pin+55)).toBeUndefined()
    expect(feedStatus('TV_BIG','NQ','5s',pin+55)).toBeUndefined()
  })
  it('preserves prior market orders with multiplicity and releases only the sorted native prefix',async()=>{
    const rows=fixture.all,ctx=native(rows),t=rows.at(-1)[0],limit=t+60
    const expected=fixture.orders.filter(row=>row[0]<limit).sort((a,b)=>a[0]-b[0])
    const opening=rows.filter(r=>r[0]>=1796394600 && r[0]<=t)
    const levels=[[Math.max(...opening.map(r=>r[2])),'RTH IB high'],[Math.min(...opening.map(r=>r[3])),'RTH IB low']]
    for(const id of ['TV_BIG','TV_BIG2','TV_BIG3']){
      const c=await captured(id,ctx),r=run(id,c),seen=flow(r).feed.big
      expect(seen.every((r,i)=>r[0]<limit && (!i||r[0]>=seen[i-1][0]))).toBe(true)
      expect(seen.filter(r=>r[0]>=rows[0][0]).map(JSON.stringify).sort()).toEqual(expected.map(JSON.stringify).sort())
      if(id==='TV_BIG3')expect(flow(r).feed.levels.slice(-2)).toEqual(levels)
      expect(r.legend).toBe(run(id,{...ctx,supplemental:{big:seen,levels,cursorTs:limit-1e-6}}).legend)
    }
    expect((await loadFeed('TV_BIG','NQ','1m',pin+55,pin)).big).toHaveLength(3670)
  })
})
