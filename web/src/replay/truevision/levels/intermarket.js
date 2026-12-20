// Source: qt.js:199,214–285,319–354. Feed acquisition and mutable UI memoization excluded.
import {aggregate, isRTH, dayIn, dayAdd, dayDow, dayKey, zoneMs, NYZ} from './clock.js';
const SMT_CYCLES = [["micro", "Micro", "Micro", "Mic", 1, 2], ["m90", "M90", "90m", "90m", 3, 10], ["day", "Day", "Daily", "D", 15, 30], ["week", "Week", "Weekly", "W", 60, 180], ["month", "Month", "Monthly", "M", 180, 360], ["quarter", "Quarter", "Quarterly", "Q", 1440, 1440], ["year", "Year", "Yearly", "Y", 10080, 10080]];
export const cyclesFor = (tf,o) => SMT_CYCLES.filter(c=>o.mode==='custom'?tf<=c[5]:tf>=c[4]&&tf<=c[5]);
const smtDays = new Map();
function smtDayOf(ms, tz, hour) {   // the futures day a moment is in (same answer for a whole hour)
  const at = Math.floor(ms / 36e5) * 36e5, key = `${tz}|${hour}|${at}`, had = smtDays.get(key); if (had) return had;
  const today = dayIn(at, tz), date = at >= zoneMs(today, hour * 60, tz) ? today : dayAdd(today, -1);
  const r = { start: zoneMs(date, hour * 60, tz), dow: dayDow(date), mon: +date.slice(5, 7), week: Math.floor((Date.parse(dayAdd(date, 1) + "T00:00:00Z") / 864e5 + 3) / 7) };
  if (smtDays.size > 30000) smtDays.clear();
  smtDays.set(key, r); return r;
}
function smtBucket(k, ms, tz, hour) {
  const d = smtDayOf(ms, tz, hour), m = ((ms - d.start) / 6e4) % 1440;
  return k === "micro" ? Math.floor(m / 22.5) : k === "m90" ? Math.floor(m / 90) : k === "day" ? Math.floor(m / 360) : k === "week" ? d.dow : k === "month" ? d.week : k === "quarter" ? d.mon : Math.ceil(d.mon / 3);
}
const smtDiff = (a1, a0, b1, b0) => ((a1 >= a0 && b1 <= b0) || (a1 <= a0 && b1 >= b0)) && !(a1 === a0 && b1 === b0);
const smtNew = b => ({ n: 0, h: b.high, l: b.low, th: b.timestamp, tl: b.timestamp, bh: Math.max(b.open, b.close), bl: Math.min(b.open, b.close), tbh: b.timestamp, tbl: b.timestamp });
function smtStep(s, b, fresh) {   // the running extremes of the bucket; a new bucket keeps the last one's
  const t = b.timestamp, top = Math.max(b.open, b.close), bot = Math.min(b.open, b.close);
  if (fresh) { Object.assign(s, { n: s.n + 1, h1: s.h, l1: s.l, th1: s.th, tl1: s.tl, bh1: s.bh, bl1: s.bl, tbh1: s.tbh, tbl1: s.tbl, h: b.high, l: b.low, th: t, tl: t, bh: top, bl: bot, tbh: t, tbl: t }); return; }
  if (b.high >= s.h) { s.h = b.high; s.th = t; }
  if (b.low <= s.l) { s.l = b.low; s.tl = t; }
  if (top >= s.bh) { s.bh = top; s.tbh = t; }
  if (bot <= s.bl) { s.bl = bot; s.tbl = t; }
}
// one kind of line (at highs or lows, normal or hidden): a new one when the divergence starts or its pivot moves; gone when it stops inside the bucket, or when price takes its end
function smtSide(side, on, same, pivot, make, taken, t, limit) {
  if (on && (!same || !side.was || pivot !== side.pivot)) {
    side.last = make(); side.all.push(side.last); side.arr.unshift(side.last);
    if (side.arr.length > limit) side.arr.pop().dead = true;
  }
  if (side.arr.length) {
    if (same && side.was && !on) { side.last.dead = true; side.arr.shift(); }
    for (let i = side.arr.length - 1; i >= 0; i--) if (t > side.arr[i].t1 && taken(side.arr[i].p1)) { side.arr[i].dead = true; side.arr.splice(i, 1); }
  }
  side.was = on; side.pivot = pivot;
}
function smtRun(list, peer, c, normal, hidden, o) {
  const [k, , name, src] = c, side = () => ({ arr: [], all: [], last: null, was: false, pivot: null }), nh = side(), nl = side(), hh = side(), hl = side();
  const line = (dir, hid, t0, p0, t1, p1) => () => ({ key: c[1], name, src, dir, hid, t0, p0, t1, p1 });
  let A = null, B = null, val = null, j = -1;
  for (const b of list) {
    while (j + 1 < peer.length && peer[j + 1].timestamp <= b.timestamp) j++;
    if (j < 0) continue;   // both markets from the same bar on; a bar the other market lacks: its last one
    const v = smtBucket(k, b.timestamp, o.tz, o.dayStart), t = b.timestamp;
    if (!A) { A = smtNew(b); B = smtNew(peer[j]); val = v; continue; }
    const same = v === val; val = v;
    smtStep(A, b, !same); smtStep(B, peer[j], !same);
    if (A.n < 2) continue;   // the first bucket in the data may be cut: nothing is compared with it
    if (normal) {
      smtSide(nh, smtDiff(A.h1, A.h, B.h1, B.h), same, A.th, line(-1, false, A.th1, A.h1, A.th, A.h), p => b.high >= p, t, o.history);
      smtSide(nl, smtDiff(A.l1, A.l, B.l1, B.l), same, A.tl, line(1, false, A.tl1, A.l1, A.tl, A.l), p => b.low <= p, t, o.history);
    }
    if (hidden) {
      const top = Math.max(b.open, b.close), bot = Math.min(b.open, b.close);
      smtSide(hh, smtDiff(A.bh1, A.bh, B.bh1, B.bh), same, A.tbh, line(-1, true, A.tbh1, A.bh1, A.tbh, A.bh), p => top >= p, t, o.history);
      smtSide(hl, smtDiff(A.bl1, A.bl, B.bl1, B.bl), same, A.tbl, line(1, true, A.tbl1, A.bl1, A.tbl, A.bl), p => bot <= p, t, o.history);
    }
  }
  return [nh, nl, hh, hl].flatMap(s => s.all.filter(x => !x.dead));
}
export function peerSignals(list, peerRows, tf, o, rth, cutoff, cycles=cyclesFor(tf,o)) {
if(tf < 1) return [];
const peer=aggregate(peerRows.filter(r=>r[0]<=cutoff && (!rth || tf>=1440 || isRTH(r[0]))),tf), out=[];
for(const c of cycles) {
    const normal = o.type !== "hidden" && o["n" + c[1]], hidden = o.type !== "normal" && o["h" + c[1]];
    if (normal || hidden) out.push(...smtRun(list, peer, c, normal, hidden, o));
  }
return out;
}
export function expectedRange(list, tf, o, erVix, replay) {
function erDailyCloses() {   // [{ at: its 16:15 New York, c }], oldest first. The bars where there are any, the stored sessions before that
  const rows=erVix.rows;
  const by = new Map();
  for (const d of erVix.days) if (d.eth?.c != null) { const date = dayIn((d.t + 6 * 3600) * 1000, NYZ), w = dayDow(date); if (w && w < 6) by.set(date, d.eth.c); }
  for (const r of rows) { const ms = r[0] * 1000, date = dayIn(ms, NYZ); if (ms >= zoneMs(date, 570, NYZ) && ms <= zoneMs(date, 975, NYZ)) by.set(date, r[4]); }
  const list = [...by].map(([date, c]) => ({ at: zoneMs(date, 975, NYZ), c })).sort((a, b) => a.at - b.at);
return list;
}
const erCloseAt = ms => { let c = null; for (const x of erDailyCloses()) { if (x.at > ms) break; c = x.c; } return c; };
function erAnchor(list, kind) {   // the latest anchor bar: 09:30 New York (Monday to Friday) or the 18:00 session start
const n=list.length,barMs=tf*60000;
  let found = -1;
  for (let i = n - 1; i >= 0 && found < 0; i--) {
    const t = list[i].timestamp, prev = list[i - 1]?.timestamp;
    if (tf >= 1440) found = i;
    else if (kind === "eth") { if (prev != null && dayKey(t / 1000) !== dayKey(prev / 1000)) found = i; }
    else {
      const date = dayIn(t, NYZ), w = dayDow(date); if (!w || w > 5) continue;
      const open = zoneMs(date, 570, NYZ);
      if ((t <= open && open < t + barMs) || (prev != null && t >= open && t - open < 36e5 && prev < open && prev + barMs <= open)) found = i;
    }
  }
return found;
}
function erState(o, list) {
  const i = erAnchor(list, o.anchor); if (i < 0) return null;
  const open = list[i].open, vix = erCloseAt(list[i].timestamp); if (vix == null) return { i, open, vix: null };
  let hi = -Infinity, lo = Infinity;
  for (let k = i; k < list.length; k++) { hi = Math.max(hi, list[k].high); lo = Math.min(lo, list[k].low); }
  const pts = open * (vix / 15.874 / 100), done = pts > 0 ? (hi - lo) / pts * 100 : 0;
  const rows = replay.on ? erVix.rows.filter(r => r[0] <= replay.t) : erVix.rows, now = rows[rows.length - 1]?.[4] ?? vix;
  return { i, open, vix, pts, real: hi - lo, done, now };
}
return erState(o,list);
}

