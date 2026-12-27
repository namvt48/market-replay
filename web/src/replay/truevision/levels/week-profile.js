import { dayAdd, lowerBound, NYZ, sessStart, zoneMs } from './clock.js';

// Settled native day histograms use whole points, with half-point ties to even.
// This is not ofpBarProfile's Math.round or the session VWAP's tick-price profile.
function point(price) {
  const lo = Math.floor(price);
  return price - lo === 0.5 ? lo + Math.abs(lo % 2) : Math.round(price);
}
function valueArea(volumes) {
  const prices = [...volumes.keys()].sort((a,b) => a-b);
  if (!prices.length) return;
  let poc = 0, total = 0;
  for (let i = 0; i < prices.length; i++) {
    const v = volumes.get(prices[i]); total += v;
    if (v > volumes.get(prices[poc])) poc = i;
  }
  if (!total) return;
  let lo = poc, hi = poc, got = volumes.get(prices[poc]);
  while (got < 0.7 * total) {
    const up = volumes.get(prices[hi+1]) ?? -1, down = volumes.get(prices[lo-1]) ?? -1;
    if (up >= down) { hi++; got += up; } else { lo--; got += down; }
  }
  return {poc:prices[poc],vah:prices[hi],val:prices[lo]};
}
// Chỉ công bố các mức của phiên đã đóng khi đủ cả 23 giờ ETH khớp nến.
export function settledProfile(day, footprints) {
  const eth = new Map(), rth = new Map(), ovn = new Map();
  for (let i = 0; i < 1380; i++) {
    const cells = footprints[day.t + i * 60];
    if (!cells) return day;
    // Từ 18:00 hôm trước đến 09:30, RTH kết thúc lúc 16:00 New York.
    const part = i < 930 ? ovn : i < 1320 ? rth : null;
    for (const [p, b, a] of cells) {
      const k = point(p), v = b + a;
      eth.set(k, (eth.get(k) ?? 0) + v);
      if (part) part.set(k, (part.get(k) ?? 0) + v);
    }
  }
  return {...day, prof:Object.fromEntries(eth), eth:{...day.eth,...valueArea(eth)},
    rth:{...day.rth,...valueArea(rth)}, ovn:{...day.ovn,...valueArea(ovn)}};
}
function fromPrefix(S, first, minute, footprints) {
  const open = sessStart(minute,false), volumes = new Map();
  const add = (p,v) => volumes.set(p,(volumes.get(p) ?? 0) + v);
  // Require a released profile for every earlier ETH session. Do not guess an absent holiday.
  let start = first;
  for (const d of S.days) {
    if (d.t < first || d.t >= open) continue;
    if (d.t !== start || !d.prof || !Object.keys(d.prof).length) return;
    for (const [p,v] of Object.entries(d.prof)) add(+p,v);
    start += 86400;
  }
  if (start !== open || !footprints) return;
  let i = lowerBound(S.ohlc,open);
  for (let t = open; t <= minute; t += 60, i++) {
    const bar = S.ohlc[i], cells = footprints[t];
    if (bar?.[0] !== t || !Array.isArray(cells)) return;
    let total = 0;
    for (const [p,b,a] of cells) { const v = b+a; add(point(p),v); total += v; }
    if (total !== bar[5]) return;
  }
  return valueArea(volumes);
}
// Raw native weeks expose their final prices from the week's OPEN. Rebuild even OHLC:
// the chart cursor and last plotted candle can be correct while raw weekly H/L/C are future.
function observedWeek(S,first,minute) {
  let o,h=-Infinity,l=Infinity,c,end=first;
  for (const d of S.days) {
    if (d.t < first || !d.eth) continue;
    o??=d.eth.o; h=Math.max(h,d.eth.h); l=Math.min(l,d.eth.l); c=d.eth.c;
    end=d.t+23*3600;
  }
  for (let i=lowerBound(S.ohlc,end); i<S.ohlc.length; i++) {
    const r=S.ohlc[i]; if (r[0]>minute) break;
    o??=r[1]; h=Math.max(h,r[2]); l=Math.min(l,r[3]); c=r[4];
  }
  return o==null?null:{o,h,l,c};
}
export function planWeek(S,minute,footprints) {
  const w = S.weeks.at(-1);
  if (!w || !w.w || minute >= zoneMs(dayAdd(w.w,4),1020,NYZ)/1000) return {snapshot:S};
  const first = zoneMs(dayAdd(w.w,-1),1080,NYZ)/1000;
  if (minute < first) return {snapshot:S};
  const area = fromPrefix(S,first,minute,footprints);
  const ohlc = observedWeek(S,first,minute), weeks = S.weeks.slice(0,-1);
  if (ohlc) weeks.push({w:w.w,t:w.t,...ohlc,...area});
  return {snapshot:{...S,weeks},note:area?'active-week profile derived through replay cursor':'active-week profile incomplete; using available levels'};
}
