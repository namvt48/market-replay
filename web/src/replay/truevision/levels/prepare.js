import { initialBalance, swings, openingGaps, fairValueGaps, scoredPlan, confluence, reactions } from './level-math.js';
import { cyclesFor, peerSignals, expectedRange } from './intermarket.js';
import { orderflowPlan } from './orderflow-plan.js';
import { priceRows, sourceSnapshot } from './snapshot.js';
import { planWeek } from './week-profile.js';
import { px, dayKey, weekKey } from './clock.js';

const empty = () => ({plots:[],draws:[]});
/** @returns {import('../../../api/types').IndicatorRunResult} */
function unavailable(text, bottomLeft=false) {
  return {plots:[],draws:[{id:1,kind:'screenText',t0:0,y0:0,label:text,style:{screenAnchor:bottomLeft?'bottom-left':'top-right',textAlign:bottomLeft?'left':'right',textColor:'#868c97',fontSize:11}}]};
}
function minuteTF(tf) {
  const unit=tf.slice(-1), n=parseInt(tf,10);
  return {k:unit==='s'?'s':'m',n:n*({s:1,m:1,h:60,d:1440,w:10080,M:43200}[unit])};
}
function footprints(sup,cutoff) {
  const byTime=new Map();
  for(const [key,rows] of Object.entries(sup.footprintByTime??{})) {
    if(+key>cutoff || !Array.isArray(rows)) continue;
    const lv=Object.create(null);
    for(const [p,b,a] of rows) if(Number.isFinite(p)&&Number.isFinite(a)&&Number.isFinite(b)) lv[p]=[b,a];
    byTime.set(+key,lv);
  }
  return byTime;
}
// Worker đã ghép đúng phút và quy đổi sang NQ. Không chấm điểm từ snapshot lỗi một phần.
function validGex(gex) {
  if(!Number.isFinite(gex?.ratio) || gex.ratio<=0 || !Array.isArray(gex.list) || !gex.list.length) return false;
  for(const g of gex.list) {
    if(!Number.isFinite(g?.p) || g.p<=0 || typeof g.name!=='string' || !g.name.trim() || !Number.isSafeInteger(g.pts) || g.pts<=0) return false;
  }
  return true;
}
function note(id,d,ib) {
  if (id==='TV_IB') return ib ? `${px(ib.lo)}–${px(ib.hi)}` : `${d.prev?'prev ':''}${px(d.lo)}–${px(d.hi)}`;
  if (id==='TV_REACT') {const e=d.at(-1);return e?`last: ${e.text} ${px(e.p)}`:'no test of a key level yet today';}
  if (id==='DC_PIVOT') {const p=d.days.at(-2)?.eth;return p?`P ${px((p.h+p.l+p.c)/3)}`:'';}
  if (id==='DC_CONFL') return `${d.z.length} zones`;
  if (id!=='DC_FVG' && id!=='DC_GAPS' && id!=='DC_SWING') return undefined;
  const open=d.filter(x=>x.end==null);
  if(id==='DC_GAPS') return d.length?`${open.length} open · ${d.length-open.length} filled`:'';
  if(id==='DC_FVG') {const up=open.filter(x=>x.up).length;return d.length?`${open.length} open (${up} up · ${open.length-up} down)`:'none';}
  const h=open.findLast(x=>x.hi), l=open.findLast(x=>!x.hi);
  return [h&&`SH ${px(h.p)}`,l&&`SL ${px(l.p)}`].filter(Boolean).join(' · ');
}
const calendar=new Set(['TV_QT','TV_CLS','TV_CLSNY']);
const snapshotIDs=new Set(['TV_PLAN','TV_REACT','TV_DAILY','DC_PIVOT','DC_IMPORTANT','DC_PML','DC_CONFL','TV_OFPLAN']);
const priceIDs=new Set(['DC_FVG','DC_GAPS','DC_SWING','DC_CONFL','TV_REACT','TV_SSMT','TV_ER']);
const lightDays=(days)=>days.map(({t,eth,rth,ovn})=>({t,eth,rth,ovn}));
const underCandles=new Set(['TV_SESSIONS','DC_FVG','DC_GAPS','DC_CONFL','DC_ABS']);
/** @returns {import('../../../api/types').IndicatorRunResult} */
export function prepare(id,ctx,o) {
  const bars=ctx.bars, last=bars.at(-1), tick=ctx.tickSize, sup=ctx.supplemental??{};
  if(!last || !(tick>0)) return empty();
  const cutoff=Number.isFinite(sup.cursorTs)?sup.cursorTs:last.time, BT=minuteTF(ctx.timeframe);
  const tf=BT.k==='m'?BT.n:BT.n/60, replay={on:true,t:cutoff};
  const isCalendar=calendar.has(id), needsSnap=snapshotIDs.has(id);
  const rows=(needsSnap || id==='TV_IB') ? priceRows(sup.minuteBars??(tf===1?bars:[]),tick,cutoff) : [];
  const S=needsSnap?sourceSnapshot(ctx,rows,cutoff):null;
  const list=priceIDs.has(id)?bars.map(b=>({timestamp:b.time*1000,open:b.openTicks*tick,high:b.highTicks*tick,low:b.lowTicks*tick,close:b.closeTicks*tick})):null;
  let data=null, ib=null, coverage='';
  switch(id) {
    case 'TV_IB': {
      data=initialBalance(rows,o); if(!data) return unavailable('Initial Balance: no RTH session in the loaded bars yet',true);
      // The legend prefers the state's fixed 60-minute IB, even if the drawn window differs.
      ib=o.minutes===60?data:initialBalance(rows,{minutes:60});break;
    }
    case 'TV_PLAN': {
      const weekly=planWeek(S,sup.flowMinute??Math.floor(cutoff/60)*60,sup.footprintByTime);
      data=scoredPlan(weekly.snapshot,o); coverage=weekly.note??''; break;
    }
    case 'TV_REACT': data=S.days.length?reactions(S,list,o,tick).slice(-o.max):[];break;
    case 'TV_DAILY': case 'DC_IMPORTANT': case 'DC_PIVOT': case 'DC_PML': {
      const eligible=id==='DC_IMPORTANT'||id==='DC_PIVOT'?S.days.filter(d=>d.eth):S.days;
      data={days:lightDays(eligible),weeks:S.weeks};break;
    }
    case 'DC_CONFL': data={last:S.last,z:confluence(S,list,o,tick,footprints(sup,cutoff))};break;
    case 'DC_SWING': data=swings(list,o); break;
    case 'DC_FVG': data=fairValueGaps(list,o,tick);break;
    case 'DC_GAPS': data=openingGaps(list,o,tick);break;
    case 'TV_TIMER': data={timestamp:last.time*1000,close:last.closeTicks*tick};break;
    case 'TV_ER': {
      if(!sup.vixRows?.length && !sup.vixDays?.length) return unavailable('Expect Range: historical VIX close unavailable');
      data=expectedRange(list,tf,o,{rows:sup.vixRows??[],days:sup.vixDays??[]},replay);
      if(!data) return empty();break;
    }
    case 'TV_SSMT': {
      const peer=/^M?NQ/i.test(ctx.symbol)?'ES':/^M?ES/i.test(ctx.symbol)?'NQ':null;
      if(!peer) return unavailable('SSMT: NQ and ES only');
      if(!sup.peerBars?.length) return unavailable(`SSMT: no ${peer} bars yet`);
      if(BT.k!=='m') return unavailable('SSMT: minute bars only');
      const cycles=cyclesFor(tf,o);if(!cycles.length) return unavailable('SSMT: no cycle on this timeframe (Calculation mode: Custom shows them)');
      // Native 1D/1W bars are stamped at the ETH open; the source stamps these
      // buckets with its UTC day/week key. Compare both instruments on the same key.
      let aligned=list, anchors;
      if(tf>=1440){
        const key=tf>=10080?weekKey:dayKey;
        anchors=new Map();
        aligned=list.map(b=>{const timestamp=key(b.timestamp/1000)*1000; anchors.set(timestamp,b.timestamp);return {...b,timestamp};});
      }
      data=peerSignals(aligned,priceRows(sup.peerBars,tick,cutoff),tf,o,sup.session==='rth',cutoff,cycles);
      if(anchors) data=data.map(s=>({...s,t0:anchors.get(s.t0),t1:anchors.get(s.t1)}));
      break;
    }
    case 'TV_OFPLAN': {
      if(!/^M?NQ/i.test(ctx.symbol)) return empty();
      const days=o.closedSessions ? S.days.filter(d=>d.eth).sort((a,b)=>a.t-b.t).slice(-o.closedSessions) : S.days;
      const withProfile=days.filter(d=>d.prof&&Object.keys(d.prof).length).length;
      if(!withProfile) coverage='partial: historical ETH profiles unavailable (no composite, weekly or prior-ETH profile levels)';
      else if(withProfile<days.length) coverage='partial: incomplete historical ETH profiles';
      const useFP=o.useFootprint!==false;
      const gex=o.historicalGex && validGex(sup.historicalGex) ? sup.historicalGex : {list:[],ratio:null};
      coverage=[coverage,!useFP && 'Bar profiles: OHLCV estimate',o.closedSessions>0 && (days.length+' closed sessions'),
        o.historicalGex && (gex.list.length ? (sup.marketSource==='trtrade' ? 'Historical GEX · trtrade QQQ' : 'Historical GEX · QQQ 0DTE estimate') : 'Historical GEX unavailable')].filter(Boolean).join(' · ');
      const r=orderflowPlan(days===S.days?S:{...S,days},useFP?footprints(sup,cutoff):undefined,replay,o,gex);if(r.err)return unavailable(r.err);
      data={zones:r.zones,targets:r.targets,gex:r.gex,last:S.last};break;
    }
  }
  if (['TV_PLAN','TV_REACT','DC_CONFL','DC_IMPORTANT'].includes(id) && (!S.days.length || S.days.some(d=>d.eth?.poc==null || d.rth?.poc==null))) coverage=[coverage,'session profiles unavailable or incomplete; using available levels'].filter(Boolean).join(' · ');
  if (id==='DC_CONFL' && o.hvn && !sup.footprintByTime) coverage=[coverage,'footprint HVNs unavailable'].filter(Boolean).join(' · ');
  // A price-only pane layer does not need thousands of bar timestamps per redraw.
  const paneWide=['TV_PLAN','DC_IMPORTANT','DC_PIVOT','DC_PML','DC_CONFL','DC_ABS','TV_OFPLAN'].includes(id);
  const axis=paneWide ? [] : bars.map(b=>({timestamp:b.time*1000}));
  const payload={id,o,BT,tick,axis,data,chartTz:sup.chartTimezone??'America/New_York',light:sup.lightTheme===true};
  const onMainPanel=!isCalendar || o.plot==='top' || o.plot==='bottom';
  return {plots:[],draws:[{id:1,kind:'screenText',t0:0,y0:0,style:{tvLevels:payload,...(isCalendar && o.plot==='toppane'?{tvTopPane:true}:{}),...(underCandles.has(id)?{tvLayer:'below'}:{})}}],onMainPanel,
    legend:[note(id,data,ib),coverage].filter(Boolean).join(' · ')||undefined,...(!onMainPanel?{paneHeight:64,paneRange:{min:0,max:1}}:{})};
}
