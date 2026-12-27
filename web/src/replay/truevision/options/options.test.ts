import { describe, expect, it } from 'vitest'
import type { TVContext } from '../contract'
import type { TVCanvas } from '../canvas'
import { studies } from './index'
import { paintOptionOverlay } from './paint'
import { nyEpoch } from './archive'
import q from './option-market.fixture.json'

const now = q.now, day = q.date, anchor = q.anchor, time = (hm: string) => nyEpoch(day, hm)
const bars = (start: number, n: number, close = anchor.close) => Array.from({length:n}, (_, i) => ({time: start + 60*i, openTicks: close*4, highTicks: close*4+4, lowTicks: close*4-4, closeTicks: close*4, volume: 1}))
const opts = {ticker:'QQQ', days:[{date:day, snapshots:[{ at:anchor.spotEpoch, spot:anchor.spot }, { at:now, optionPack:q.pack }], surface:{slices:q.slices}}]}
function ctx(options: unknown = opts, times = bars(time('09:09'), 32), cursor = now): TVContext {
  return {symbol:'NQ',timeframe:'1m', tickSize:.25, inputs:{}, dailyBars:[], bars:times, supplemental:{options, cursorTs:cursor, optionStripWidth:0}}
}
const run = (id: string, c: TVContext) => studies.find(s => s.id === id)!.run(c)
// Identity Y makes the captured canvas Y equal to the converted NQ price. Unit
// bar spacing makes it possible to verify horizontal steps independent of zoom.
function commands(id: string, c: TVContext, height=50000, pointer?: TVCanvas['pointer']) {
  const result = run(id, c)
  let note: string | undefined
  const rects: number[][] = [], texts: [string,number,number][] = [], arcs: number[][] = [], lines: number[][] = [], colors: string[] = []
  let prev: number[] = [], ctx2d: CanvasRenderingContext2D
  const sink = { save(){}, restore(){}, beginPath(){prev=[]}, closePath(){}, stroke(){}, fill(){}, clip(){}, setLineDash(){}, strokeRect(){}, roundRect(){}, rect(){},
    fillRect(...a: number[]){rects.push(a);colors.push(String(ctx2d.fillStyle))}, fillText(s:string,x:number,y:number){texts.push([s,x,y])},
    arc(...a:number[]){arcs.push(a)}, moveTo(x:number,y:number){prev=[x,y]}, lineTo(x:number,y:number){if(prev.length)lines.push([...prev,x,y]);prev=[x,y]},
    measureText(s:string){return {width:s.length*5}}, createLinearGradient(){return { addColorStop(){} }} }
  ctx2d = sink as unknown as CanvasRenderingContext2D
  const chart: TVCanvas = { ctx:ctx2d, width:2000, height, pointer, barSpacing:10, visibleFrom:c.bars[0].time,visibleTo:c.bars.at(-1)!.time,
    viewportNote: (_, text) => { note = text },
    x:t=>(t-c.bars[0].time)/6+5, y:v=>v,priceAtY:y=>y,reserveGutter:()=>0 }
  for(const d of result.draws) paintOptionOverlay(chart,structuredClone(d.style.tvOptions))
  return {rects, texts, arcs, lines, colors, note}
}
const y = (k: number) => Math.round(k*q.expected.ratio*4)/4

describe('TrueVision historical options boundary', () => {
  it('does not consume an undated pack, another underlying, or a later snapshot', () => {
    for (const data of [undefined, q.pack, {...opts,ticker:'SPY'}, {ticker:'QQQ',days:[{date:day,snapshots:[{optionPack:q.pack}]}]}]) {
      for (const s of studies) { const c=ctx(null); c.supplemental!.options=data; expect(s.run(c).draws).toEqual([]); expect(s.run(c).plots).toEqual([]) }
    }
    expect(run('TV_OPTLV',ctx(opts,undefined,now-1)).draws).toEqual([])
    const c = ctx(opts,undefined,time('09:29')); c.symbol='QQQ'
    expect(commands('TV_GEXLV',c).texts.map(([s])=>s)).toContain('Put wall 655 · 655.00')
  })
  it('matches four market snapshot wall tags and the 22 source gamma stair steps', () => {
    const c = ctx(), ol = commands('TV_OPTLV',c), dyn = commands('TV_GEXLV',c)
    expect(ol.texts.map(([label,,y])=>({label,y}))).toEqual(q.expected.optionLevels)
    const horizontals = dyn.lines.filter(([x,y,x1,y1])=>x!==x1&&y===y1)
    expect(horizontals.map(l=>l[1])).toEqual(['cw','pw'].flatMap(k=>q.expected.levels.map(l=>y(k==='cw'?l.cw:l.pw))))
    expect(dyn.texts.map(([label,,y])=>({label,y}))).toEqual(q.expected.currentTag)
  })
  it('uses the archived strip layout and omits the converted price from strip tags', () => {
    const c = ctx(); delete c.supplemental!.optionStripWidth
    expect(commands('TV_OPTLV', c).texts[0][0]).toBe('Call wall 670')
    expect(Math.max(...commands('TV_PREMSTRIKE', c).rects.map(r => r[2]))).toBe(88)
  })
  it('matches dollar ladder widths, colors, strike prices and Hau tag positions on the frozen market pack', () => {
    const c=ctx(); c.inputs={values:false,labels:false,width:88}
    const prem=commands('TV_PREMSTRIKE',c), hau=commands('TV_HAU',c), max=q.expected.maxPut.dollars
    expect(prem.rects).toHaveLength(40); expect(hau.rects).toHaveLength(260)
    q.pack.premium.rows.forEach(([k,call,put],i)=>{
      expect(prem.rects[i*2].slice(1)).toEqual([y(k)-4,call/max*88,4]);expect(prem.rects[i*2+1].slice(1)).toEqual([y(k),put/max*88,4]);
      expect(prem.colors[i*2]).toBe('rgba(34,171,148,0.85)');expect(prem.colors[i*2+1]).toBe('rgba(242,54,69,0.85)')
    })
    const mx=Math.max(...q.pack.hau.rows.flatMap(r=>r.slice(1).map(Math.abs))); let i=0
    for(const [k,h,s] of q.pack.hau.rows){ if(s)expect(hau.rects[i++].slice(1)).toEqual([y(k)-3,Math.abs(s)/mx*88,1.5]); if(h)expect(hau.rects[i++].slice(1)).toEqual([y(k)-2,Math.abs(h)/mx*88,4]) }
    c.inputs={ladder:false};expect(commands('TV_HAU',c).texts.map(([label,,y])=>({label,y}))).toEqual(q.expected.hauTags)
  })
  it('fits merged estimated strikes beside the last bar and prefers released qo1 over estimates',()=>{
    const t=time('09:10'), estimated=['cw','pw','gp','dp','oip'].map(key=>({key,k:660}))
    const snapshots=[{at:t+55,spot:660,estimated}]
    const c=ctx({ticker:'QQQ',days:[{date:day,snapshots}]},bars(t,1,660),t+55)
    c.inputs={etfScale:false}
    const text=commands('TV_LEVELS',c).texts
    expect(text).toEqual([['660 – 660   QQQ CW · PW · GAMMA P · DEX P · OI P',65,660]])
    const recorded={at:t+50,spot:660,qo1:'tr1|QQQ|day|time|spot|ALL|cw=663'}
    c.supplemental!.options={ticker:'QQQ',days:[{date:day,snapshots:[recorded,...snapshots]}]}
    expect(commands('TV_LEVELS',c).texts.map(r=>r[0])).toEqual(['663 – 663   QQQ CW'])
  })
  it('merges equal strikes from qo1 and projects source ZERO G to 27280.25', () => {
    const t=time('09:10'), levels={at:t+15,spot:q.level.spot,qo1:'tr1|QQQ|day|time|spot|ALL|zg=663.41|gp=665|dp=665|net=999|cw=200'}
    const c=ctx({ticker:'QQQ',days:[{date:day,snapshots:[levels]}]},bars(t,1,q.level.nq),t+16); c.inputs={style:'box',etfScale:false}
    expect(commands('TV_LEVELS',c).texts.map(([s,,y])=>[s,y])).toEqual([['QQQ 665 · GAMMA P · DEX P  27345.75',27345.75],['QQQ 663.41 · ZERO G  27280.25',27280.25]])
  })
  it('compares missing observations, changes and staleness on the source verification tape for both priority paths', () => {
    const tape=[['09:30',660,1e7,8e6],['09:31',661,14e6,9e6],['09:33',659,16e6,13e6]]
    const surface={slices:[['09:31',{'650':[300,0,0,800],'660':[-100,0,0,200]}],['09:33',{'650':[-100,0,0,400]}]]}
    const times=bars(time('09:29'),7)
    for (const primary of [false,true]) {
      const timeline=primary?{fields:['put_prem','ts','call_prem','spot','dex','gex'],data:tape.map(([hm,spot,c,p],i)=>[p,hm,c,spot,[0,1e9,4e8][i],[0,2e8,-1e8][i]])}:undefined
      const c=ctx({ticker:'QQQ', days:[{date:day,tape,surface,timeline}]},times)
      for (const [id,expected] of [['TV_NETGEX',q.synthetic.netGex],['TV_PREMFLOW',q.synthetic.premiumFlow],['TV_NETDRIFT',q.synthetic.netPremium]] as const) {
        const data=run(id,c).plots, rows=times.map(b=>Object.fromEntries(data.filter(p=>p.time===b.time).map(p=>[p.key,p.value])))
        const want=[...expected];if(primary&&id==='TV_NETGEX')want[1]={gex:0,dex:0};expect(rows).toEqual(want)
      }
    }
  })
  it('resets signed totals by NY day; a missing minute is not a zero net flow bar',()=>{
    const t=time('09:30'), prev=t-86400, c=ctx({ticker:'QQQ',days:[{date:'2026-12-03',signed:[[prev,1e6,4e6,0]]},{date:day,signed:[[t,3e6,1e6,0],[t+120,-2e6,-1e6,0]]}]},[...bars(prev,1),...bars(t,3)])
    const net = (id:string, cursor:number) => run(id,{...c,supplemental:{...c.supplemental,cursorTs:cursor}})
      .plots.filter(p=>p.key==='net').map(p=>[p.time,p.value])
    for (const id of ['TV_UWFLOW','TV_UWDRIFT']) {
      expect(net(id,t-1)).toEqual([[prev,-3]])
      expect(net(id,t+120)).toEqual(id==='TV_UWFLOW' ? [[t,2],[t+120,-1]] : [[t,2],[t+60,2],[t+120,1]])
      expect(net(id,prev+59)).toEqual([[prev,-3]])
    }
  })
  it('uses the Sunday ETH open as the next bar even though it is not an options day',()=>{
    const fri=time('15:59'), sun=nyEpoch('2026-12-06','18:00')
    const c=ctx({ticker:'QQQ',days:[{date:day,signed:[[fri,1e6,0,0]]}]},[...bars(fri,1),...bars(sun,1)],sun)
    expect(run('TV_UWDRIFT',c).plots).toEqual([])
  })
  it('projects signed exposure and call/put gamma from separate columns, not net gamma',()=>{
    const t=time('09:40'), c=ctx({ticker:'QQQ',days:[{date:day,surface:{slices:[['09:40',{'650':[2,0,0,-9,0,-15],'660':[-3,0,0,12,18,0]}]],spot:[['09:40',660]]}}]},bars(t,1,660));c.symbol='QQQ';c.inputs={values:false,labels:false,stamp:false}
    const greek=commands('TV_GREEKS',c); expect(greek.rects.map(r=>r[2])).toEqual([2/3*76,76]); expect(greek.rects[0][0]).toBeGreaterThan(greek.rects[1][0])
    expect(commands('TV_GEXHEAT',c).rects.length).toBe(4)
    const walls=commands('TV_PXGAMMA',c).texts.map(([s])=>s.split(' · ')[0]);expect(walls).toEqual(expect.arrayContaining(['C WALL 660','P WALL 650','GAMMA C 650','GAMMA P 660','FLIP 660']))
  })
  it('renders the EOD/weekly IV bands and excludes unobserved future smile comparisons',()=>{
    const t=time('09:40'), exp={exp:day,dte:0,walls:{'1':666,'-1':654,'2':672,'-2':648}},pts=Array.from({length:41},(_,i)=>[640+i,22+Math.abs(i-20)*.2]);
    const iv={date:'2026-12-03',ts:'16:00',spot:660,ticker:'QQQ',hv20:.2,exps:[exp]};const smile={date:day,ts:'09:40',spot:660,ticker:'QQQ',exps:[{exp:day,dte:0,pts}]}
    const c=ctx({ticker:'QQQ',days:[{date:day,smiles:[smile,{...smile,ts:'09:31',availableAt:now+1000}]},{date:iv.date,iv:[iv]}]},bars(t,1,660));c.symbol='QQQ'
    expect(commands('TV_IVWALL',c).note).toContain('EOD 12-03 16:00 NY')
    expect(commands('TV_ATRAIN',c).note).toContain('HV20 20.0%')
    expect(run('TV_SMILE',c).legend).toBe(`QQQ ${day} · 0DTE · 09:40 NY`)
    expect(commands('TV_IVWALL',c).rects.slice(0,3).map(r=>r.slice(1))).toEqual([[666,10,-12],[672,10,-6],[654,10,-6]])
    expect(commands('TV_ATRAIN',c).texts.some(([s])=>s.startsWith('IV↑'))).toBe(true)
    const fri = '2026-11-27', weekly = { ...iv, date: fri, exps: [{ ...exp, dte:7, walls:{...exp.walls,'1':680,'-1':640} }] }
    const w = ctx({ticker:'QQQ',days:[{date:fri,iv:[weekly]},{date:iv.date,iv:[iv]}]},bars(t,1,660)); w.symbol='QQQ'
    expect(commands('TV_ATRAIN',w).rects[0].slice(1)).toEqual([680,10,-40])
    const panel=commands('TV_SMILEBOX',c,360).texts.map(([s])=>s);expect(panel).toContain('QQQ 0DTE · SMILE');expect(panel.find(s=>s.startsWith('ATM '))).toMatch(/%$/)
    expect(commands('TV_SMILE',c,360).texts.map(([s])=>s)).toContain(' · put −25Δ ')
  })
  it('does not carry an intraday level packet across its slot; before Monday 04:00 it uses the prior Friday close', () => {
    const at=time('16:00'), snapshot={at,spot:660,qo1:'tr1|QQQ|day|time|spot|ALL|cw=670'}
    const monday=nyEpoch('2026-12-07','03:45'), archive={ticker:'QQQ',days:[{date:day,snapshots:[snapshot]}]}
    const c=ctx(archive,[...bars(at,1,660),...bars(monday,1,680)],monday); c.inputs={style:'box'}
    expect(commands('TV_LEVELS',c).texts.map(([s])=>s)).toContain('QQQ 670 · CW  670.00')
    const intraday=ctx({ticker:'QQQ',days:[{date:day,snapshots:[{...snapshot,at:time('09:35')}]}]},bars(time('09:35'),6,660),now)
    expect(run('TV_LEVELS',intraday).draws).toEqual([])
  })
  it('rejects flagged and future prints and uses the matched-minute futures/ETF price ratio',()=>{
    const t=time('09:40'), print=[t,660,20000,13200000,1,1], c=ctx({ticker:'QQQ',days:[{date:day,darkpool:{prints:[print,[...print,0,0,0,0,1],[t+60,...print.slice(1)]],px:[[t,660,660,660,660]]}}]},bars(t,1))
    expect(commands('TV_DARKPOOL',c).arcs.map(a=>a.slice(1,3))).toEqual([[anchor.close,18],[anchor.close,21]])
    expect(commands('TV_DARKPOOL',c).note).toContain('1 on screen')
    expect(commands('TV_DARKPOOL',c,100).note).toContain('0 on screen')
    expect(commands('TV_DARKPOOL',c,50000,{x:5,y:anchor.close}).texts.map(([s])=>s)).toContain('09:40:00 NY · at the ask')
    const stale=ctx({ticker:'QQQ',days:[{date:day,darkpool:{prints:[print],px:[[t-901,660,660,660,660]]}}]},bars(t,1))
    expect(commands('TV_DARKPOOL',stale).arcs).toEqual([])
  })
})
