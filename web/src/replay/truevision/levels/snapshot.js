import { dayAdd, dayDow, dayIn, isRTH, NYZ, nyMinute, sessStart, zoneMs } from './clock.js';
import { settledProfile } from './week-profile.js';

// TrueVision replayView (replay2.js:60–67) exposes only CLOSED day records;
// in particular the "today" read by Daily Lines is not the currently forming day.
export function priceRows(bars, tick, cutoff) {
  const rows = [];
  for (const b of bars) {
    if (b.time > cutoff) break;
    rows.push([b.time,b.openTicks*tick,b.highTicks*tick,b.lowTicks*tick,b.closeTicks*tick,b.volume]);
  }
  return rows;
}
function merge(a, o, h, l, c) {
  if (!a) return {o,h,l,c};
  a.h=Math.max(a.h,h); a.l=Math.min(a.l,l); a.c=c;
  return a;
}
function week(t) {
  const date=dayIn((t+21600)*1000, NYZ);
  return dayAdd(date,-((dayDow(date)+6)%7));
}
function calendarRows(rows, dailyBars, tick, cutoff) {
  const byDay=new Map(), byWeek=new Map(); let ib=null, ibStart=null;
  for (const [t,o,h,l,c] of rows) {
    const s=sessStart(t,false), rth=isRTH(t), m=nyMinute(t).m;
    if (rth && m<630) {
      if (ibStart!==s) { ibStart=s; ib=[h,l]; }
      else { ib[0]=Math.max(ib[0],h); ib[1]=Math.min(ib[1],l); }
    }
    // Do not call a truncated leading session a full day.
    if (s<rows[0][0] || t>=s+23*3600) continue;
    let d=byDay.get(s);
    if (!d) { d={t:s}; byDay.set(s,d); }
    d.eth=merge(d.eth,o,h,l,c);
    if (rth) d.rth=merge(d.rth,o,h,l,c);
    if (m>=1080 || m<570) d.ovn=merge(d.ovn,o,h,l,c);
  }
  for (const b of dailyBars) {
    const s=sessStart(b.time,false);
    if (s+23*3600>cutoff) continue;
    const d=byDay.get(s)??{t:s};
    d.eth={o:b.openTicks*tick,h:b.highTicks*tick,l:b.lowTicks*tick,c:b.closeTicks*tick}; byDay.set(s,d);
  }
  const all=[...byDay.values()].sort((a,b)=>a.t-b.t);
  for(const d of all){
    const w=week(d.t), prev=byWeek.get(w), p=d.eth;
    byWeek.set(w,{...merge(prev,p.o,p.h,p.l,p.c),w,t:zoneMs(dayAdd(w,-1),1080,NYZ)/1000});
  }
  // sessionStats(rth) before 09:30 still addresses the last weekday RTH, not today's future IB.
  let rd=dayIn(cutoff*1000,NYZ);
  if(cutoff<zoneMs(rd,570,NYZ)/1000) rd=dayAdd(rd,-1);
  while([0,6].includes(dayDow(rd))) rd=dayAdd(rd,-1);
  const expectedIBDay=sessStart(zoneMs(rd,570,NYZ)/1000,false);
  return {days:all.filter(d=>d.t+23*3600<=cutoff),weeks:[...byWeek.values()],ib:expectedIBDay===ibStart?ib:null};
}
export function sourceSnapshot(ctx, rows, cutoff) {
  const sup=ctx.supplemental??{}, local=calendarRows(rows,ctx.dailyBars,ctx.tickSize,cutoff);
  const days=Array.isArray(sup.days)?sup.days.filter(d=>d.t+23*3600<=cutoff)
    : sup.localProfileFrom == null ? local.days
    : local.days.map(d=>d.t < sup.localProfileFrom ? d : settledProfile(d,sup.footprintByTime));
  const weeks=Array.isArray(sup.weeks)?sup.weeks.filter(w=>w.t<=cutoff):local.weeks;
  return {days,weeks,eth:{start:sessStart(cutoff,false)},rth:{ib:local.ib},ohlc:rows,last:ctx.bars.at(-1).closeTicks*ctx.tickSize};
}
