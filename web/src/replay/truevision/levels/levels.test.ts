import { describe, expect, it, vi } from 'vitest'
import type { ChartBarTicks, IndicatorInputValue } from '../../../api/types'
import type { TVContext } from '../contract'
import type { TVCanvas } from '../canvas'
import { studies } from './index'
import { paintLevelOverlay } from './paint'
import fixture from './market.fixture.json'

const bar = ([time,o,h,l,c,volume]: number[]): ChartBarTicks => ({ time, openTicks:o*4, highTicks:h*4, lowTicks:l*4, closeTicks:c*4, volume })
const dec3 = fixture.nqDec3.map(bar), dec2 = fixture.nqDec2.map(bar)
const ctx = (bars: ChartBarTicks[], inputs: Record<string, IndicatorInputValue> = {}, supplemental?: Record<string,unknown>): TVContext =>
  ({bars,inputs,supplemental,dailyBars:[],symbol:'NQ',timeframe:'1m',tickSize:0.25})
const run = (id: string, c: TVContext) => studies.find(s => s.id === id)!.run(c)
const scene = <T = unknown>(id: string, c: TVContext) => run(id,c).draws[0]?.style.tvLevels as {data: T}
function painted(id: string,c: TVContext, height=3000, top=29000, pane: Pick<TVCanvas,'chartTimezone'|'pointer'>={}) {
  const texts:string[]=[], rects:number[][]=[], lines:number[][]=[]
  let p:number[]=[]
  const gc = {save(){},restore(){},beginPath(){p=[]},rect(){},clip(){},setLineDash(){},strokeRect(){},arc(){},fill(){},
    moveTo(x:number,y:number){p=[x,y]},lineTo(x:number,y:number){p.push(x,y)},stroke(){lines.push(p)},
    fillRect(...v:number[]){rects.push(v)},fillText(s:string){texts.push(s)},measureText(s:string){return {width:s.length*4}}}
  const locations = new Map(c.bars.map((b,i)=>[b.time,i*12]))
  const payload=scene(id,c)
  if(payload) paintLevelOverlay({...pane,ctx:gc as unknown as CanvasRenderingContext2D,width:c.bars.length*12,height,barSpacing:12,
    visibleFrom:c.bars[0].time,visibleTo:c.bars.at(-1)!.time,x:t=>locations.get(t)??null,y:p=>top-p,priceAtY:y=>top-y,reserveGutter:()=>0}, payload)
  return {texts,rects,lines}
}

describe('TrueVision level and time source parity',()=>{
  it.each([['chart',dec2],['local',fixture.localDec2.map(bar)]] as const)('%s OHLC: reproduces IB, surviving swings and FVG paint at the Dec 2 10:10 NY replay cursor',(_,bars)=>{
    // Recorded from isolated atas.js:126–152, deep.js:422–477; the live DOM legend was stale.
    expect(painted('TV_IB',ctx(bars)).texts).toEqual(['IB High 27553.00','IB Low 27290.50','IB Mid 27421.75','IB +1× 27815.50','IB −1× 27028.00','IB +2× 28078.00','IB −2× 26765.50'])
    expect(painted('DC_SWING',ctx(bars)).texts).toEqual(['27290.50','27553.00','27394.75','27463.50','27463.50'])
    expect(painted('DC_FVG',ctx(bars)).rects).toEqual([[162,1654.75,330,5],[186,1591.5,306,37],[330,1479.25,162,51.25]])
  })
  it('keeps Dec 3 RTH warm-up, pivot timing and mitigation causal',()=>{
    const gaps=(bars: ChartBarTicks[],fill='full')=>scene('DC_FVG',ctx(bars,{fill})).data as {i:number;lo:number;hi:number;end?:number}[]
    const target=(n:number)=>gaps(dec3.slice(0,n)).find(g=>g.i===6&&g.lo===27318.25&&g.hi===27326.25)
    expect(target(7)).toBeUndefined(); expect(target(8)).toEqual({i:6,lo:27318.25,hi:27326.25,up:true}); expect(target(9)?.end).toBe(8)
    for(const [bars,start,n,full,half] of [[dec3,6,92,82,87],[dec3.slice(6),0,91,81,86]] as const){
      const eligible=gaps(bars).filter(g=>g.i+1>=start)
      expect(eligible).toHaveLength(n);expect(eligible.filter(g=>g.end!=null)).toHaveLength(full)
      expect(gaps(bars,'half').filter(g=>g.i+1>=start&&g.end!=null)).toHaveLength(half)
    }
    expect(scene('TV_IB',ctx(dec3)).data).toMatchObject({hi:27556.25,lo:27295.25})
  })
  it('draws the archived 2340-bar time axis including its closed-market seam and Friday',()=>{
    const t=Date.parse('2026-12-02T23:00Z')/1000
    const axis=Array.from({length:2340},(_,i)=>({...dec3[0],time:t+(i+(i>=1380?60:0))*60}))
    const all={micro:true,month:true,year:true}
    expect(painted('TV_QT',ctx(axis),120).rects).toHaveLength(36)
    expect(painted('TV_QT',ctx(axis,all),120).rects).toHaveLength(143)
    expect(run('TV_QT',ctx(axis,{plot:'bottompane'}))).toMatchObject({onMainPanel:false,paneHeight:64})
    expect(run('TV_QT',ctx(axis,{plot:'toppane'}))).toMatchObject({onMainPanel:false,paneHeight:64,draws:[{style:{tvTopPane:true}}]})
    expect(painted('TV_QT',ctx(axis,{plot:'toppane'}),120).rects).toEqual(painted('TV_QT',ctx(axis,{plot:'bottompane'}),120).rects)
    expect(painted('TV_QT',ctx(axis,{...all,history:false,labels:true}),120).rects).toHaveLength(6)
    for(const [id,count,marks,label] of [['TV_CLS',9,14,'07:00 CET = 01:00 NY Settlement'],['TV_CLSNY',10,10,'07:00 Settlement']] as const){
      const p=painted(id,ctx(axis),120)
      expect(p.rects).toHaveLength(count);expect(p.lines.filter(l=>l[0]>=0.5&&l[0]<=(axis.length-1)*12+0.5)).toHaveLength(marks)
      expect(p.texts.filter(x=>x===label)).toHaveLength(2)
    }
  })
  it.each(['2026-03-12','2026-10-29'])('Berlin 07:00 settles at NY 02:00 during the %s DST mismatch; CLS NY stays at 07:00',date=>{
    const t=Date.parse(date+'T00:00Z')/1000, bars=Array.from({length:1440},(_,i)=>({...dec3[0],time:t+60*i}))
    expect(painted('TV_CLS',ctx(bars),120).texts).toContain('07:00 CET = 02:00 NY Settlement')
    expect(painted('TV_CLSNY',ctx(bars),120).texts).toContain('07:00 Settlement')
    expect(painted('TV_CLSNY',ctx(bars),120,29000,{chartTimezone:'+05:30'}).texts).toContain('07:00 NY = 16:30 +05:30 Settlement')
  })
  it('clips round levels to the actual pane; detects RTH transitions only on a following bar',()=>{
    expect(painted('DC_ABS',ctx(dec2),120,27560).texts).toEqual(['27500.00'])
    expect(painted('TV_SESSIONS',ctx(dec3.slice(0,10))).lines).toHaveLength(1)
    expect(painted('TV_SESSIONS',ctx(dec3.slice(6,10))).lines).toHaveLength(0)
    expect(painted('DC_SESSMARK',ctx(dec3.slice(0,10))).texts).toEqual(['US open'])
  })
})

// Synthetic snapshots isolate feed-dependent branches; market bars remain the captured prefix.
const days = ['2026-11-29T23:00Z','2026-11-30T23:00Z','2026-12-01T23:00Z'].map((iso,i)=>{
  const x=27400+i*10
  return {t:Date.parse(iso)/1000,eth:{o:x-2,c:x+2,h:x+14,l:x-10,poc:x,vah:x+6,val:x-6},
    rth:{o:x-1,c:x+1,h:x+10,l:x-8,poc:x+1,vah:x+5,val:x-5},ovn:{o:x-2,c:x,h:x+4,l:x-4,poc:x},
    prof:Object.fromEntries(Array.from({length:25},(_,j)=>[x+j-10,25-Math.abs(j-10)*1.5]))}
})
describe('TrueVision historical inputs',()=>{
  it('advances the pivot base at release, never at the open of an unfinished day',()=>{
    const release=days[2].t+23*3600, tail=bar([release-60,27400,27401,27399,27400,1])
    const before=ctx([tail],{},{days,cursorTs:release-1})
    const after=ctx([tail],{},{days,cursorTs:release})
    expect(run('DC_PIVOT',before).legend).toBe('P 27402.00')
    expect(run('DC_PIVOT',after).legend).toBe('P 27412.00')
  })
  it('uses settled session profiles and a reconciled footprint prefix, not the finished active week',()=>{
    const monday=days[0].t, tuesday=monday+86400
    const settled={t:monday,eth:{o:100,h:103,l:99,c:101},prof:{100:5,102:1}}
    const bars=[bar([tuesday,101,102,100,101,10]),bar([tuesday+60,101,101,100,100.5,4])]
    const fp={[tuesday]:[[100.5,2,0],[101.5,0,8]],[tuesday+60]:[[100.5,3,1]],[tuesday+120]:[[108,1000,50]]}
    const week={w:'2026-11-30',t:monday,h:999,l:9,o:510,c:777,poc:777,vah:999,val:9}
    const levels=(footprintByTime:Record<number,number[][]>,prefix=bars,ds=[settled])=>{
      const c=ctx(prefix,{},{minuteBars:prefix,days:ds,weeks:[week],footprintByTime})
      return scene<{levels:{p:number;name:string}[]}>('TV_PLAN',c).data.levels.filter(l=>/^W (POC|VAH|VAL) /.test(l.name)).map(l=>l.p)
    }
    expect(levels(fp)).toEqual([100,100,102])
    expect(levels(fp,bars.slice(0,1))).toEqual([100,102,102])
    expect(levels({...fp,[tuesday+60]:[[100.5,1,1]]})).toEqual([])
    expect(levels(fp,[bars[1]])).toEqual([])
    expect(levels(fp,bars,[])).toEqual([])
    const current=scene<{levels:{p:number;name:string}[]}>('TV_PLAN',ctx(bars,{},{minuteBars:bars,days:[settled],weeks:[week],footprintByTime:fp})).data.levels
    expect(current.find(l=>l.name.startsWith('W High '))?.p).toBe(103)
    expect(current.find(l=>l.name.startsWith('W Low '))?.p).toBe(99)
  })
  it('excludes the unfinished day; uses the previous closed day for pivots and the last closed day for opens',()=>{
    const c=ctx(dec3,{}, {days:[...days,{...days[2],t:dec3[0].time,eth:{o:999,h:999,l:999,c:999}}]})
    expect(painted('TV_DAILY',c).texts).toEqual(['PDH 27424.00','PDL 27400.00','PD close 27412.00','Day open 27418.00','RTH open 27419.00','ON high 27424.00','ON low 27416.00'])
    expect(painted('DC_IMPORTANT',c).texts).toContain('PDPOC 27410.00')
    expect(painted('DC_PIVOT',c).texts).toContain('P 27412.00')
    expect(painted('DC_PML',c,120,27480).lines.find(l=>l[1]===62)).toBeDefined()
    expect(painted('DC_CONFL',c).texts).toEqual(['×3 VAL VAH','×3 VAL VAH'])
    expect(painted('DC_CONFL',{...c,inputs:{sens:20}}).texts).toEqual(['×5 POC VAL VAH','×3 VAH POC','×4 VAL VAH','×3 POC VAH'])
  })
  it('matches isolated studies.js and ofplan.js scored-zone boundaries; never inserts live GEX into replay',()=>{
    const c=ctx(dec3,{}, {days})
    type Zone={lo:number;hi:number;score:number;grade:string}
    const strong=scene<{zones:Zone[]}>('TV_PLAN',c).data.zones.filter(z=>z.score>=7).sort((a,b)=>b.score-a.score)
    expect(strong.map(z=>[z.lo,z.hi,z.score])).toEqual([[27401,27411,29],[27412,27421,19],[27390,27400,16],[27424,27434,7]])
    expect(painted('TV_PLAN',c).texts).toContain('★29')
    expect(painted('TV_PLAN',c,3000,29000,{pointer:{x:dec3.length*12-10,y:1595}}).texts).toContain('Zone ★29  27401.00 – 27411.00')
    const r=scene<{zones:Zone[];gex:{list:unknown[]}}>('TV_OFPLAN',c).data
    expect(r.zones.map(z=>[z.lo,z.hi,z.score,z.grade])).toEqual([[27425,27434,5,'R'],[27400,27422,14,'A'],[27318,27319.5,1,'ĐƠN'],[27278,27302,5,'C']]);expect(r.gex.list).toEqual([])
    expect(painted('TV_OFPLAN',c).texts).toContain('Z2 A 14')
    const limited=ctx(dec3,{closedSessions:2,useFootprint:false},{days:[days[2],days[0],days[1]],footprintByTime:{[dec3[0].time]:[[27450,2000,3000]]}})
    expect(scene('TV_OFPLAN',limited).data).toEqual(scene('TV_OFPLAN',ctx(dec3,{},{days:days.slice(-2)})).data)
    expect(run('TV_OFPLAN',limited).legend).toContain('OHLCV estimate · 2 closed sessions')
    const noProf=ctx(dec3,{}, {days:days.map(({t,eth,rth,ovn})=>({t,eth,rth,ovn}))})
    expect(run('TV_OFPLAN',noProf).legend).toContain('historical ETH profiles unavailable')
    expect(scene<{gex:{list:unknown[]}}>('TV_OFPLAN',noProf).data.gex.list).toEqual([])
  })
  it('scores the strongest historical GEX match within 10 points without requiring footprint or visible GEX lines',()=>{
    const wall={p:27444,name:'Call wall',pts:3}, flip={p:27433,name:'Flip',pts:1}
    const historicalGex={ratio:40,list:[wall,flip,{p:27444.25,name:'Outside',pts:4}]}
    const c=ctx(dec3,{historicalGex:true},{days,historicalGex})
    const plan=scene<{zones:{score:number}[];gex:typeof historicalGex}>('TV_OFPLAN',c).data
    expect(plan.gex).toEqual(historicalGex)
    expect(plan.zones.map(z=>z.score)).toEqual([8,14,1,5])
    expect(plan.zones[0]).toMatchObject({grade:'B',gex:[wall,flip]})
    expect(run('TV_OFPLAN',c).legend).toContain('QQQ 0DTE estimate')
    const visible=painted('TV_OFPLAN',c)
    expect(visible.texts).toContain('Call wall')
    expect(visible.lines).toContainEqual([0,1556.5,dec3.length*12,1556.5])
    const hidden=painted('TV_OFPLAN',{...c,inputs:{...c.inputs,gex:false}})
    expect(hidden.texts).toContain('Z1 B 8')
    expect(hidden.texts).not.toContain('Call wall')
    expect(hidden.lines).not.toContainEqual([0,1556.5,dec3.length*12,1556.5])
  })
  it('drops historical GEX when disabled, missing or malformed without carrying the prior score forward',()=>{
    const id='TV_OFPLAN', wall={p:27430,name:'Call wall',pts:3}, historicalGex={ratio:40,list:[wall]}
    const baseline=ctx(dec3,{},{days}), supplied={days,historicalGex}
    expect(run(id,ctx(dec3,{},supplied))).toEqual(run(id,baseline))
    const on={historicalGex:true}
    expect(painted(id,ctx(dec3,on,supplied)).texts).toContain('Z1 B 8')
    expect(run(id,ctx(dec3,{historicalGex:false},supplied))).toEqual(run(id,baseline))
    for(const snapshot of [undefined,{ratio:0,list:[wall]},{ratio:40,list:[]},
      ...[{p:NaN},{pts:-1},{name:' '}].map(bad=>({ratio:40,list:[wall,{...wall,...bad}]}))]){
      const c=ctx(dec3,on,{days,historicalGex:snapshot})
      expect(scene(id,c).data).toEqual(scene(id,baseline).data)
      expect(run(id,c).legend).toContain('Historical GEX unavailable')
    }
  })
  it('draws historical GEX from bar-only session history without recorded profiles',()=>{
    const history=days.flatMap(({t})=>[bar([t,27400,27410,27390,27400,5]),bar([t+16*3600,27400,27420,27390,27410,8])])
    const c=ctx([...history,...dec3],{historicalGex:true,useFootprint:false},
      {historicalGex:{ratio:40,list:[{p:27410,name:'Flip',pts:1}]}})
    expect(painted('TV_OFPLAN',c).texts).toContain('Flip')
    expect(run('TV_OFPLAN',c).legend).toContain('historical ETH profiles unavailable')
  })
  it('counts a new day gap even when filled on the opening candle',()=>{
    const a=Date.parse('2026-12-02T21:59Z')/1000, b=Date.parse('2026-12-02T23:00Z')/1000
    const c=ctx([bar([a,100,102,99,100,1]),bar([b,103,105,99,101,1])],{showFilled:true})
    expect(scene('DC_GAPS',c).data).toEqual([{i:1,lo:100,hi:103,up:true,end:1}]); expect(painted('DC_GAPS',c).texts).toContain('gap 12t')
  })
  it('locks VIX at the known 16:15 close and refuses a future close as a substitute',()=>{
    const old=[Date.parse('2026-12-02T21:15Z')/1000,20,20,20,20,100],newer=[Date.parse('2026-12-03T21:15Z')/1000,99,99,99,99,100]
    const c=ctx(dec3,{}, {vixRows:[old,newer]})
    const r=scene<{vix:number;now:number;pts:number;open:number}>('TV_ER',c).data
    expect(r.vix).toBe(20);expect(r.now).toBe(20);expect(r.pts).toBeCloseTo(r.open*20/15.874/100,10)
    expect(painted('TV_ER',c).texts).toContain(`${(r.open+r.pts/2).toFixed(2)}   ER HIGH · +1σ`)
    expect(painted('TV_ER',ctx(dec3,{}, {vixRows:[newer]})).texts).toEqual(['Expect Range: no VIX close yet'])
    expect(run('TV_ER',ctx(dec3)).draws[0].label).toContain('VIX close unavailable')
  })
  it('uses the exact quarter extrema and retires stale peer divergences',()=>{
    const bars=[...dec2,...dec3.slice(0,85)], peerBars=bars.map(b=>bar([b.time,100,102,98,100,1]))
    const c=ctx(bars,{}, {peerBars}), r=scene<{t0:number;p0:number;t1:number;p1:number;dir:number}[]>('TV_SSMT',c).data
    expect(r.map(x=>[x.t0,x.p0,x.t1,x.p1,x.dir])).toEqual([[1796311140000,27556.25,1796311920000,27591.75,-1],[1796224200000,27398.75,1796307900000,27278,1],[1796307900000,27278,1796309280000,27374.5,1],[1796309280000,27374.5,1796310660000,27422.75,1],[1796310660000,27422.75,1796312280000,27453.5,1]])
    expect(painted('TV_SSMT',c).texts).toHaveLength(5)
    expect(run('TV_SSMT',ctx(bars)).draws[0].label).toBe('SSMT: no ES bars yet')
    expect(run('TV_SSMT',{...c,timeframe:'12m'}).draws[0].label).toContain('no cycle on this timeframe')
  })
  it('paints testing on the touch and held only at the confirmation close',()=>{
    const t=dec3[6].time, prices=[[105,106,104,105],[105,106,103,104],[104,104,100,100],[100,103,100,102]]
    const bars=prices.map((p,i)=>bar([t+i*60,...p,1]))
    const d=[{t:days[0].t,eth:{o:96,h:100,l:90,c:96}},{t:days[1].t,eth:{o:100,h:105,l:99,c:104}}]
    const c=ctx(bars.slice(0,3),{on:false,value:false,ib:false},{days:d})
    expect(painted('TV_REACT',c,50,125).texts).toEqual(['PDH testing'])
    expect(painted('TV_REACT',{...c,bars},50,125).texts).toEqual(['PDH held'])
  })
  it('uses wall time rather than the replay cursor for Bar Timer',()=>{
    const spy=vi.spyOn(Date,'now')
    try {
      spy.mockReturnValue((dec2.at(-1)!.time+13)*1000)
      expect(painted('TV_TIMER',ctx(dec2)).texts).toEqual(['0:47'])
      spy.mockReturnValue((dec2.at(-1)!.time+120)*1000)
      expect(painted('TV_TIMER',ctx(dec2)).texts).toEqual(['0:00'])
    } finally {spy.mockRestore()}
  })
})
