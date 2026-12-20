import { isRTH, px, sessStart } from './format.js';
const names = {eBuy:'E Buy',eSell:'E Sell',twoEBuy:'2E Buy',twoESell:'2E Sell',sell2EBuy:'Sell (2E Buy failed)',sellEBuy:'Sell (E Buy failed)',buyESell:'Buy (E Sell failed)',buy2ESell:'Buy (2E Sell failed)'};

export function annotations(p, symbol, warning) {
  const {id,list,feed,result:r,prepared:m,options:o}=p;
  let legend='', alert;
  if (id==='TV_EXSIG') {
    const last=m.sig.at(-1), i=list.length-2;
    legend=last ? `last: ${names[last.type]}` : 'no signal';
    if(o.alerts && last?.i===i) {
      const events=m.sig.filter(s=>s.i===i && (o.fails || !s.type.startsWith('buy') && !s.type.startsWith('sell')));
      if(events.length)alert={time:list[i].timestamp/1000,message:events.map(s=>`Ex Signal: ${names[s.type]} · ${symbol} @ ${px(list[i].close)}`).join(' · ')};
    }
  } else if(id==='DC_UA') {
    const open=m.z.filter(z=>z.end==null);
    legend=`${open.filter(z=>z.hi).length} bad highs · ${open.filter(z=>!z.hi).length} bad lows open`;
  } else if(id==='DC_DIV') {
    const e=m.ev.at(-1);legend=e?`last ${e.text} at ${e.hi?'high':'low'} ${px(e.p)}`:'none yet';
  } else if(id==='TV_EFFAT' && !warning) {
    const z=m.zones.filter(v=>!v.hit);
    legend=`${z.filter(v=>v.support).length} support · ${z.filter(v=>!v.support).length} resistance open`;
  } else if(id==='DC_EFFORT' && !warning) {
    const s=m.sc.at(-1);if(s!=null)legend=`${s>o.th?'▲ bullish path':s< -o.th?'▼ bearish path':'neutral'} · ${s>=0?'+':''}${s.toFixed(2)}`;
  } else if(id==='DC_STOP') {
    const i=r.findLastIndex(x=>x.s);legend=i<0?'none in the loaded bars':`last stop run ${r[i].s} · ${new Date(list[i].timestamp).toLocaleTimeString('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'})}`;
  } else if(id==='DC_IMBREJ') {
    legend=`${r.filter(x=>x.s==='bull').length} bullish · ${r.filter(x=>x.s==='bear').length} bearish`;
  } else if(id==='TV_BIG'||id==='TV_BIG2'||id==='TV_BIG3') {
    // The site's “today” is the wall-clock ETH session even while viewing replay.
    // The replay count and all drawn orders still use only the admitted market prefix.
    const min=o.min || feed.bigMin || 50, today=sessStart(Date.now()/1000,false), replay=sessStart(p.endTime-1,false);
    let count=0, replayCount=0, last;
    for(const b of feed.big){
      if(b[2]<min || feed.rth&&!isRTH(b[0]))continue;
      if(b[0]>=today){count++;last=b}
      if(b[0]>=replay)replayCount++;
    }
    legend=id==='TV_BIG3'?`${count} today ≥ ${min}`:last?`${count} today ≥ ${min} · last ${last[3]?'buy':'sell'} ${last[2]} @ ${px(last[1])}`:`none ≥ ${min} today`;
    if(replay!==today)legend+=` · replay session: ${replayCount} ≥ ${min}`;
  }
  return {legend:[legend,warning].filter(Boolean).join(' · ') || undefined,alert};
}
