// Values are independent controls from the archived Tape/results, footprint-results,
// cluster-results, effort-results, rth-orderflow and orderflow-signals-results snapshots.
// The bundled fixture is market data only: RTH rows with price ladder; ETH bars and
// grouped orders in original capture order; tape millisecond offsets/size/side.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {describe,expect,it,vi} from 'vitest';
import {studies} from './index';
import {plotLegendAt} from '../../plot-legend';
import {paintFlowOverlay} from './paint';
import reference from './reference.json';
const fixture=JSON.parse(gunzipSync(readFileSync('src/replay/truevision/flow/nq-parity.json.gz')).toString());
function context(rows,extra={}) {
  return {timeframe:'1m',symbol:'NQ',dailyBars:[],tickSize:.25,inputs:{},
    bars:rows.map(([time,o,h,l,c,volume])=>({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume})),
    supplemental:{deltaByTime:Object.fromEntries(rows.map(r=>[r[0],r[6]])),footprintByTime:Object.fromEntries(rows.filter(r=>r[8]).map(r=>[r[0],r[8]])),...extra}};
}
const run=(id,ctx,inputs={})=>studies.find(x=>x.id===id).run({...ctx,inputs});
const payload=result=>result.draws[0].style.tvFlow;
function draw(r,ctx,from=0,to=ctx.bars.length-1,extras={}) {
  const calls={};const g=new Proxy({}, {get:(_,k)=>k==='measureText'?t=>({width:t.length*6}): k==='createLinearGradient'?()=>({addColorStop(){}}):(...args)=>{(calls[k]??=[]).push(args)}});
  const indices=new Map(ctx.bars.map((b,i)=>[b.time,i]));
  paintFlowOverlay({ctx:g,width:(to-from+1)*8,height:34000,barSpacing:8,visibleFrom:ctx.bars[from].time,visibleTo:ctx.bars[to].time,x:t=>(indices.get(t)-from)*8+4,y:p=>(30000-p)*4,...extras},structuredClone(payload(r)));
  return calls;
}
const rth=context(fixture.rth), hour=context(fixture.rth.slice(0,60));
describe('NQ order-flow and cluster replay',()=>{
  it('draws the 60-minute footprint clusters and per-bar maxima at source tick-bin centers',()=>{
    const c=draw(run('TV_CLUSTER',hour),hour);expect(c.fill).toHaveLength(3);
    const m=draw(run('TV_MAXLV',hour,{mode:'bar'}),hour);expect(m.stroke).toHaveLength(60);
    expect(m.moveTo[0][1]).toBe((30000-(fixture.rth[0][8].reduce((a,b)=>a[1]+a[2]>=b[1]+b[2]?a:b)[0]+.125))*4);
    expect(draw(run('TV_DDIV',hour),hour).arc).toHaveLength(11);
    expect(draw(run('TV_VOLFILTER',{...hour,supplemental:{}},{min:3000}),hour).strokeRect).toHaveLength(26);
    expect(run('TV_BIDASK',hour).plots.filter(v=>v.time===hour.bars[0].time).map(v=>v.value)).toEqual([3100,-2951]);
  });
  it('scales cluster radii against visible hits, not the largest print in the full capture',()=>{
    const out=run('TV_CLUSTER',hour,{min:30,size:10}),rows=fixture.rth.slice(0,60);
    for(const [from,to] of [[0,59],[10,12],[33,34]]){
      const hits=rows.slice(from,to+1).flatMap((r,i)=>r[8].filter(([,b,a])=>b+a>=30).map(([p,b,a])=>[i,p,b+a]));
      const mx=Math.max(1,...hits.map(h=>h[2]));
      expect(draw(out,hour,from,to).arc.map(([x,y,r])=>[x,y,r])).toEqual(hits.map(([i,p,v])=>[4+i*8,(30000-p-.125)*4,10*(.45+.55*Math.sqrt(v/mx))]));
    }
  });
  it('preserves auction edge comparisons, stop direction and ratio cap on 390 RTH bars',()=>{
    const gaps=payload(run('DC_AGAP',rth)).prepared.z;expect(gaps).toHaveLength(7);
    expect(gaps.every(g=>g.side==='sell'&&g.hit!=null)).toBe(true);
    expect(gaps[0]).toMatchObject({i:7,lo:27410.25,hi:27411.75,hit:15});
    const ua=payload(run('DC_UA',rth)).prepared.z;expect(ua).toHaveLength(172);expect(ua.filter(g=>g.end!=null)).toHaveLength(162);
    const signals=payload(run('DC_STOP',rth)).result.flatMap((v,i)=>v.s?[[rth.bars[i].time,v.s]]:[]);
    expect(signals).toEqual([[1796313420,'up']]);
    expect(draw(run('DC_RATIO',rth),rth).fillRect).toHaveLength(4);
  });
  it('reconstructs the RTH effort boxes, confirmed divergences and delayed resistance',()=>{
    const d=payload(run('DC_EFFORT',rth)).prepared;expect(d.z).toHaveLength(18);expect(d.div).toHaveLength(13);
    const z=payload(run('TV_EFFAT',rth)).prepared.zones;expect(z).toHaveLength(1);expect(z[0]).toMatchObject({support:false,top:27607.5,bot:27594.375});
    const bars=run('TV_EFFORT',rth).plots.filter(p=>p.kind==='histogram');
    expect(bars.filter(p=>p.color==='rgba(245,197,66,0.9)')).toHaveLength(18);
  });
  it('keeps incomplete prints separate from official delta: speed, busiest window, candle wick and close',()=>{
    const t=fixture.tape,prints=t.ticks.map(([ms,s,b])=>[(t.base+ms)/1000,0,s,b]);
    const c=context(t.bars.map(([time,v,d])=>[time,0,0,0,0,v,d]),{prints});
    const peak=1796395500;
    expect(run('TV_TAPE',c,t.opts.TV_TAPE).plots.find(p=>p.key==='Speed'&&p.time===peak).value).toBe(91.5);
    const soti=run('DC_SOTI',c,t.opts.DC_SOTI).plots.find(p=>p.time===peak);expect(soti).toMatchObject({value:2036,color:'rgba(242,54,69,0.8)'});
    const cd=payload(run('DC_CDCANDLE',c,t.opts.DC_CDCANDLE)).result;expect(cd[0]).toEqual({o:0,h:317,l:0,c:219,ma:219});expect(cd.at(-1).c).toBe(-597);
    const noTape=payload(run('DC_CDCANDLE',{...c,supplemental:{...c.supplemental,prints:undefined}},t.opts.DC_CDCANDLE)).result;
    expect(noTape[0].h).toBe(219);expect(run('TV_BIDASK',{...c,supplemental:{prints}}).plots).toEqual([]);
  });
  it('cuts fractional prints at the supplied cursor, not the end of its second or chart bar',()=>{
    const c=context([[3600,100,101,99,100,7,3]],{cursorTs:3601.25,prints:[[3601.25,100,3,1],[3601.251,100,4,0]]});
    expect(run('DC_SOTI',c,{input:'volume'}).plots[0].value).toBe(3);
  });
  it('keeps last-bar failure legend independent of fails and alerts',()=>{
    const c=context(fixture.all),r=run('TV_EXSIG',c,fixture.ex),m=payload(r).prepared;
    expect(m.paint.size).toBe(95);expect(m.sig.filter(s=>s.type.startsWith('buy')||s.type.startsWith('sell'))).toHaveLength(166);expect(m.sig).toHaveLength(676);
    const at=Date.parse('2026-12-02T19:00:00-05:00')/1000, i=c.bars.findIndex(b=>b.time===at), p={...c,bars:c.bars.slice(0,i+2)};
    const silent=run('TV_EXSIG',p,{alerts:true,fails:false});expect(silent.legend).toBe('last: Buy (E Sell failed)');expect(silent.alert).toBeUndefined();
    expect(run('TV_EXSIG',p,{alerts:true,fails:true}).alert).toMatchObject({time:at,message:expect.stringContaining('Buy (E Sell failed)')});
    expect(run('TV_EXSIG',{...c,bars:p.bars.slice(0,-1)},{alerts:true,fails:true}).alert?.time).not.toBe(at);
  });
  it('ranks grouped prints against the data loaded at this cursor, not against the full fixture',()=>{
    const c=context(fixture.all,{big:fixture.orders}),first=c.bars.findIndex(b=>b.time===1796308200),last=first+59;
    const count=ctx=>draw(run('TV_BIG2',ctx),ctx,first,last).fillRect.filter(([x,,w])=>x<480&&x+w>0).length;
    expect(count({...c,bars:c.bars.slice(0,last+1)})).toBe(29);expect(count(c)).toBe(9);
  });
  it('scores historical absorption against the supplied levels and cancels at the later close',()=>{
    const big=[[130,100.25,55,true,1,0],[160,100,60,true,2,0]];
    const tooltip=(level,closes)=>{
      const ctx=context(closes.map((c,i)=>[120+i*60,c,c,c,c,100,0]),{big,levels:[[level,'test POC']]});
      return draw(run('TV_BIG3',ctx),ctx,0,closes.length-1,{pointer:{x:4,y:12800},y:p=>p*128}).fillText.map(v=>v[0]).join('\n');
    };
    expect(tooltip(85,[99,104])).toContain('Level 2 (2 pts)');expect(tooltip(99,[99,104])).toContain('Level 3 (3 pts)');
    expect(tooltip(99,[99,104,115])).toContain('Canceled');
  });
  it('adds at most one Big3 proximity point from the minute of the trade, not from a later estimate',()=>{
    const text=minute=>{
      const big=[[130,100.25,55,true,1,0],[160,100,60,true,2,0]];
      const c=context([[120,99,101,98,99,100,0],[180,104,104,104,104,1,0]],{big,eventLevels:new Map([[minute,[[100,'QQQ 0DTE CW'],[101,'PW']]]])});
      return draw(run('TV_BIG3',c),c,0,1,{pointer:{x:4,y:12800},y:p=>p*128}).fillText.map(v=>v[0]).join(' ');
    };
    expect(text(180)).toContain('Level 2 (2 pts)');
    expect(text(120)).toContain('Level 3 (3 pts)');
    expect(text(120)).toContain('near QQQ 0DTE CW');
  });
  it('draws a persistent ask wall only after the captured depth establishes it',()=>{
    const heat=Array.from({length:40},(_,i)=>[2*i,[[100,1],[99,1],[98,1]],[[101,1],[102,1],...(i>=10?[[103,12]]:[])]]);
    const ctx=context([[0,100,104,98,101,80,4],[60,101,104,99,100,80,-4]],{heat});
    const marks=cursorTs=>draw(run('TV_HEATMAP',{...ctx,supplemental:{...ctx.supplemental,cursorTs}}),ctx,0,1,{y:p=>p}).fillText?.map(v=>v[0])??[];
    expect(marks(18)).not.toContain('Ask wall 12 @ 103.00');expect(marks(78)).toContain('Ask wall 12 @ 103.00');
  });
  it('treats neighboring observed prices as diagonal even if a tick is absent',()=>{
    const base=Array.from({length:5},(_,i)=>[1796307840+i*60,100,101,100,100,2,0,0,[[100,1,0],[101,0,1]]]);
    const ctx=context([...base,[1796308140,100,101,99,101,8,6,0,[[99,1,0],[99.5,0,3],[101,0,4]]]]);
    expect(payload(run('DC_IMBREJ',ctx)).result.at(-1)).toEqual({s:'bull'});
  });
  it('matches all captured per-minute speed values, signed 10-second peaks, official closes and tape wicks',()=>{
    const t=fixture.tape,prints=t.ticks.map(([ms,s,b])=>[(t.base+ms)/1000,0,s,b]);
    const c=context(t.bars.map(([time,v,d])=>[time,0,0,0,0,v,d]),{prints});
    const speed=type=>run('TV_TAPE',c,{type}).plots.filter(p=>p.key==='Speed').map(p=>p.value);
    const trades=speed('trades'),volume=speed('volume');
    const inst=run('DC_SOTI',c).plots,cd=payload(run('DC_CDCANDLE',c,t.opts.DC_CDCANDLE)).result;
    const chart=cd.map((k,i)=>[inst[i].time,trades[i],volume[i],inst[i].value,k.o,k.h,k.l,k.c,k.ma]);
    expect(chart).toEqual(reference.minutes.map(([t,s,v,p,,...rest])=>[t,s,v,p,...rest]));
    expect(inst.map(p=>p.color)).toEqual(reference.minutes.map(r=>r[4]<0?'rgba(242,54,69,0.8)':'rgba(34,171,148,0.8)'));
    const stats=draw(run('DC_MSTAT',c),c).fillText.map(row=>row[0]);
    const sizes=prints.map(r=>r[2]).sort((a,b)=>a-b),pct=sizes[Math.floor(sizes.length*.99)];
    expect(stats).toContain(`99th percentile: ${pct} lots → big trades ≥ ${pct}`);
  });
  it('requires strict interior overlap for stacked retests, not just a matching edge',()=>{
    const c=context([[0,100,101,100,101,30,30,0,[[100,0,10],[100.25,0,10],[100.5,0,10]]],[60,101,101,100.75,101,2,0],[120,100.75,101,100.5,101,2,0]]);
    const options={minVol:5,stack:3,ratio:3},zone=ctx=>payload(run('TV_STACKED',ctx,options)).prepared;
    expect(zone({...c,bars:c.bars.slice(0,2)})).toEqual([{i:0,side:'ask',lo:100,hi:100.75,end:null}]);
    expect(zone(c)[0].end).toBe(2);
  });
  it('uses chart-aggregated deltas or exact-volume footprints; no implicit half-buy/half-sell',()=>{
    const rows=[[0,100,101,99,101,7,1]],c=context(rows);c.timeframe='5m';
    const fp={0:[[100,0,2]],60:[[100.25,3,2]]};
    const bidask=s=>run('TV_BIDASK',{...c,supplemental:s}).plots.map(p=>p.value);
    expect(bidask({footprintByTime:fp})).toEqual([4,-3]);expect(bidask({footprintByTime:{0:fp[0]}})).toEqual([]);
    expect(bidask({deltaByTime:{0:-3,60:2}})).toEqual([2,-5]);
  });
  it('reveals a captured effort zone only on its confirmation bar',()=>{
    const zone=upto=>payload(run('TV_EFFAT',{...rth,bars:rth.bars.slice(0,upto)})).prepared.zones;
    const i=rth.bars.findIndex(b=>b.time===Date.parse('2026-12-03T14:48:00-05:00')/1000);
    expect(zone(i)).toEqual([]);expect(zone(i+1)[0]).toMatchObject({start:i-2,top:27607.5,bot:27594.375});
  });
  it('aligns reset, alternate histogram and table representations of the same signed bars',()=>{
    const start=Date.parse('2026-12-03T17:59:00-05:00')/1000;
    const c=context([[start,100,101,99,101,100,-20],[start+60,101,102,99,100,50,10],[start+120,100,102,99,102,60,12]]);
    const cv=run('TV_CVD',c,{style:'candles'});expect(payload(cv).result.map(q=>[q.open,q.cvd])).toEqual([[0,-20],[0,10],[10,22]]);expect(cv.legend).toBe('CVD: 22');
    expect(plotLegendAt(cv.plotLegend,cv.plots,start)).toBe('CVD: -20');
    expect(plotLegendAt(cv.plotLegend,cv.plots,start+1)).toBeUndefined();
    const delta=run('TV_DELTA',c,{mode:'percent',style:'simple'});expect(payload(delta).result[0]).toEqual({d:-20,s:20,z:0});
    const sprint=run('DC_SPRINT',c,{input:'volume',period:2});expect(sprint.plots.map(p=>p.value)).toEqual([100,150,110]);
    const rows=payload(run('TV_CSTAT',c)).result;expect(rows.map(q=>q.sdelta)).toEqual([-20,10,22]);
    expect(draw(run('DC_DELTAPCT',c,{min:20}),c).fillRect).toHaveLength(3);
  });
  it('shows COT counts from the last price-extreme print, not the full candle delta',()=>{
    const c=context([[120,100,102,98,101,32,2]],{prints:[[121,98,5,false],[122,102,7,true],[123,100,2,false],[124,102,3,false],[125,101,1,true]]});
    const table=draw(run('DC_STATS',c,{cot:true}),c,0,0,{barSpacing:60}).fillText.map(v=>v[0]);
    expect(table).toEqual(['Vol 32','Δ +2','COT H -2','COT L -2']);
  });
  it('distinguishes wall-clock today from replay session without dropping the historical orders',()=>{
    const now=vi.spyOn(Date,'now'),t=Date.parse('2026-12-03T14:30:00Z')/1000;
    const c=context([[t,100,101,99,100,65,65]],{big:[[t+1,100,65,1]]});
    try {
      now.mockReturnValue((t+60)*1000);const same=run('TV_BIG',c);
      expect(same.legend).toBe('1 today ≥ 50 · last buy 65 @ 100.00');
      now.mockReturnValue((t+86400)*1000);const later=run('TV_BIG',c);
      expect(later.legend).toBe('none ≥ 50 today · replay session: 1 ≥ 50');
      expect(payload(later).feed.big).toEqual(payload(same).feed.big);
      expect(run('TV_BIG3',c).legend).toMatch(/^0 today ≥ 50 · replay session: 1 ≥ 50/);
    } finally {now.mockRestore()}
  });
  it('does not infer a reversal or a held order across a missing M1 on an intraday chart',()=>{
    const t=1796270220,order=[t+4,100,80,1],row=(time,low)=>[time,100,100,low,100,90]
    const hover=observations=>{
      const c={...context([row(t,95)],{big:[order],minuteBars:context(observations).bars}),timeframe:'15m'}
      return draw(run('TV_BIG',c),c,0,0,{pointer:{x:4,y:100},y:p=>p}).fillText.map(v=>v[0]).join(' ')
    }
    expect(hover([row(t,100),row(t+60,95)])).toContain('this one reversed')
    expect(hover([row(t,100),row(t+120,95),row(t+360,100)])).toContain('0 similar orders measured')
    expect(hover([row(t,100),row(t+360,100)])).not.toContain('this one held')
  })
  it('revises Big Trades absorption only after the next measured minute (Dec 2, 22:57 NY)',()=>{
    const t=1796270220,order=fixture.orders.find(b=>b[0]===1796270272.844);
    const absorption=n=>{
      const c=context(fixture.all.filter(r=>r[0]>=t&&r[0]<t+n*60),{big:[order]});
      return draw(run('TV_BIG',c,{min:20}),c,0,n-1,{pointer:{x:4,y:27558.25},y:p=>p}).fillText.map(v=>v[0]).join(' ');
    };
    expect(absorption(1)).toContain('Absorption 10% · Sweep 90%');expect(absorption(2)).toContain('Absorption 0% · Sweep 100%');
  });
});
