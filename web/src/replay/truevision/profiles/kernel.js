// Vetted numeric and drawing expressions from the verified NQ browser capture.
// Static ESM only: no page bootstrap, global registration, network, DOM or dynamic evaluation.
import { PANELS } from './settings.js';
const nyOff = new Map();   // UTC day -> New York offset in seconds (DST aware, one Intl call per day)
function nyOffset(t) {
  const day = Math.floor(t / 86400);
  if (!nyOff.has(day)) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts((day * 86400 + 43200) * 1000).map(x => [x.type, x.value]));
    nyOff.set(day, (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000) - (day * 86400 + 43200));
  }
  return nyOff.get(day);
}
function nyMinute(t) {
  const local = t + nyOffset(t), m = Math.floor(local / 60) % 1440, wd = ((Math.floor(local / 86400) + 4) % 7 + 7) % 7;   // 1 Jan 1970 was a Thursday: no Date per call
  return { m, wd };
}
const isRTH = t => { const { m, wd } = nyMinute(t); return wd >= 1 && wd <= 5 && m >= 570 && m < 960; };
const weekKey = t => { const d = dayKey(t); return d - new Date(d * 1000).getUTCDay() * 86400; };
function dayKey(t) {   // futures day: from 18:00 New York (the cached offset: toLocaleString per 1-minute bar froze the daily chart)
  const s = t + 6 * 3600;
  return Math.floor((s + nyOffset(s)) / 86400) * 86400;
}
const sessStart = (t, rth) => { const { m } = nyMinute(t); return t - t % 60 - (rth ? m - 570 : (m - 1080 + 1440) % 1440) * 60; };
// Replay sessionStats uses the last weekday RTH before the open and across the weekend.
export function replaySessionStart(t,rth){
  if(!rth)return sessStart(t,false);
  let open=sessStart(t,true); if(open>t)open-=86400;
  while([0,6].includes(nyMinute(open).wd))open-=86400;
  return open+(570-nyMinute(open).m)*60;
}
const idxOf = (list, tsMs) => { let lo = 0, hi = list.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].timestamp <= tsMs) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const VP_OFF = new Map(), VP_NYF = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });
function vpNY(t) {   // { min: minutes since NY midnight, day: NY date as days since 1970 }
  const h = Math.floor(t / 3600); let off = VP_OFF.get(h);
  if (off == null) { const p = Object.fromEntries(VP_NYF.formatToParts(new Date(h * 3600e3)).map(x => [x.type, x.value])); off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) / 1000 - h * 3600; VP_OFF.set(h, off); }
  const l = t + off; return { min: Math.floor(l / 60) % 1440, day: Math.floor(l / 86400) };
}
const vpHM = s => { const m = String(s || "").match(/^(\d{1,2}):?(\d{2})$/); return m ? (+m[1] % 24) * 60 + +m[2] : null; };
// a custom window each day (New York time; it may run past midnight): the day it belongs to, or null outside it
function vpWindow(t, from, to) {
  const { min, day } = vpNY(t);
  if (from == null || to == null || from === to) return null;
  if (from < to) return min >= from && min < to ? day : null;
  return min >= from ? day : min < to ? day - 1 : null;   // e.g. 18:00 → 02:00: the night belongs to the evening's day
}
export {idxOf,sessStart};
export function sessionOptions(o1,tick,sess,id){
    const o0 = o1.style === "deepnodes" ? { ...o1, style: "deep", nodes: true } : o1, fixedRows = o0.style === "deep" && +o0.deepRows > 0, o = { ...o0, gk: id, fixedRows }, step = tick * (fixedRows && o.rowTicks <= 1 ? +o.deepRows : Math.max(1, o.rowTicks));
    const custom = o.range === "custom", rth = !custom && (o.sessMode === "rth" || (o.sessMode !== "eth" && sess === "rth")), tf0 = vpHM(o.tFrom), tf1 = vpHM(o.tTo);
    const grouped = ["sessions", "week", "month", "ndays", "custom"].includes(o.range);
return {o,step,rth,custom,tf0,tf1,grouped};
}
function feSmooth(v, w) {   // centred moving average over w rows (fewer at the ends)
  const n = v.length, half = w >> 1, pre = new Float64Array(n + 1), out = new Float64Array(n);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + v[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - half), b = Math.min(n - 1, i + half); out[i] = (pre[b + 1] - pre[a]) / (b - a + 1); }
  return out;
}
function feSlidingMax(a, w) {
  const n = a.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let m = -Infinity; for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) if (a[j] > m) m = a[j]; out[i] = m; }
  return out;
}
// one side of a valley: walk out to the peak; the rim is where the climb levels off
function feSide(sm, i, dir, need) {
  const n = sm.length, v0 = sm[i]; let peak = v0, rim = -1, maxStep = 0, j = i;
  while (j + dir >= 0 && j + dir < n) {
    j += dir; maxStep = Math.max(maxStep, sm[j] - sm[j - dir]);
    const k = j - 3 * dir;
    if (rim < 0 && peak - v0 >= need && k >= 0 && k < n && sm[j] - sm[k] < 0.45 * maxStep) rim = peak;
    if (sm[j] > peak) { peak = sm[j]; continue; }
    if (peak - v0 >= need) { if (rim < 0) rim = peak; if (sm[j] < peak - 0.6 * (peak - v0)) break; }
  }
  return [peak, rim >= 0 ? rim : peak];
}
function feFindLvn(vols, o = {}) {
  const { valleyRatio = 0.65, minDepth = 0.10, rimPct = 0.70, hvnPct = 0.25, smoothRows = 0, minHeight = 2 } = o, n = vols.length;
  if (n < 9) return [];
  let w = smoothRows > 0 ? smoothRows : n >= 600 ? Math.max(7, Math.min(15, Math.floor(n / 80))) : Math.max(3, Math.min(7, Math.floor(n / 40)));
  if (w % 2 === 0) w++;
  const sm = feSmooth(vols, w); let mx = 0; for (const x of sm) mx = Math.max(mx, x);
  const need = minDepth * mx, cand = [];
  for (let i = 2; i <= n - 3; i++) {
    if (!(sm[i] <= sm[i - 1] && sm[i] <= sm[i + 1])) continue;
    const [pL, rimL] = feSide(sm, i, -1, need), [pR, rimR] = feSide(sm, i, 1, need), pk = Math.min(pL, pR);
    if (pk <= 0) continue;
    const ratio = sm[i] / pk; if (ratio > valleyRatio || pk - sm[i] < need) continue;
    const rim = Math.min(rimL, rimR); if (sm[i] > rimPct * rim || pk < hvnPct * mx) continue;
    cand.push({ ratio, i, rim });
  }
  cand.sort((a, b) => a.ratio - b.ratio);
  const out = [];
  for (const c of cand) {
    const thr = sm[c.i] + 0.5 * (c.rim - sm[c.i]); let a = c.i, b = c.i;
    while (a - 1 > 0 && sm[a - 1] <= thr) a--;
    while (b + 1 < n - 1 && sm[b + 1] <= thr) b++;
    if (b - a + 1 < Math.max(2, minHeight) || out.some(z => a <= z.b && b >= z.a)) continue;
    out.push({ a, b, i: c.i, ratio: c.ratio });
  }
  return out.sort((x, y) => x.a - y.a);
}
function feFindLedges(vols, rowPts, o = {}) {
  const { scalePts = 0, minDrop = 0.30, minStep = 0.04, shelfPct = 0.15, sharp = 0.8, maxN = 0 } = o, n = vols.length;
  if (n < 8 || rowPts <= 0) return [];
  const sm = feSmooth(vols, 3); let mx = 0; for (const x of sm) mx = Math.max(mx, x);
  const ws = scalePts > 0 ? [Math.max(3, Math.round(scalePts / rowPts))] : [60, 30, 15].map(x => Math.max(3, Math.round(n / x)));
  const lp = feSlidingMax(sm, Math.max(3, Math.floor(n / 6)));
  // prefix sums: the mean / the squared error of a flat run and of a straight line over any rows, in O(1)
  const S = new Float64Array(n + 1), S2 = new Float64Array(n + 1), SX = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { S[i + 1] = S[i] + sm[i]; S2[i + 1] = S2[i] + sm[i] * sm[i]; SX[i + 1] = SX[i] + i * sm[i]; }
  const sseMean = (a, b) => { const m = b - a + 1, sy = S[b + 1] - S[a]; return S2[b + 1] - S2[a] - sy * sy / m; };
  const sseLine = (a, b) => {
    const m = b - a + 1, sy = S[b + 1] - S[a], syy = S2[b + 1] - S2[a], sxy = SX[b + 1] - SX[a];
    const sx = (a + b) * m / 2, sxx = (b * (b + 1) * (2 * b + 1) - (a - 1) * a * (2 * a - 1)) / 6;
    const cxx = sxx - sx * sx / m, cxy = sxy - sx * sy / m, cyy = syy - sy * sy / m;
    return cxx > 0 ? cyy - cxy * cxy / cxx : cyy;
  };
  const found = [];
  for (const w of ws) {
    if (2 * w > n) continue;
    for (let i = w - 1; i <= n - w - 1; i++) {
      const a = (S[i + 1] - S[i - w + 1]) / w, b = (S[i + w + 1] - S[i + 1]) / w, lpk = lp[i]; if (lpk <= 0) continue;
      for (const top of [true, false]) {
        const shelf = top ? a : b, thin = top ? b : a, drop = shelf - thin;
        if (shelf < shelfPct * lpk || thin > shelf * (1 - minDrop) || drop < 0.12 * lpk || drop < minStep * mx) continue;
        const sl = sseLine(i - w + 1, i + w); if (!(sl > 0)) continue;
        const st = sseMean(i - w + 1, i) + sseMean(i + 1, i + w); if (st > sharp * sl) continue;
        found.push({ row: top ? i : i + 1, top, rel: drop / shelf, stepPk: drop / lpk, shelf, localPk: lpk, score: drop / lpk * (1 - st / sl) });
      }
    }
  }
  const sep = Math.max(2, Math.floor(n / 40)), out = [];
  for (const L of found.sort((x, y) => y.score - x.score)) {
    if (out.some(k => Math.abs(k.row - L.row) <= sep)) continue;
    out.push(L); if (maxN > 0 && out.length >= maxN) break;
  }
  return out.sort((x, y) => x.row - y.row);
}
// Describe rows actually consumed rather than feeds merely present on the context.
const ESTIMATE=1, FOOTPRINT=2, PARTIAL=4, DAILY=8, NEUTRAL=16;
export function coverageText(mask, withSplit=true){
 const parts=[];
 if(mask&FOOTPRINT) parts.push(mask&PARTIAL?'partial bid/ask footprint':'bid/ask footprint');
 if(mask&DAILY) parts.push('daily volume profiles (no bid/ask split)');
 if(mask&ESTIMATE) parts.push('OHLCV estimate'+(withSplit && mask&NEUTRAL?' (unmeasured bid/ask split 50:50)':''));
 return parts.join(' + ');
}
export function profileMath({tick, sess, fp, span, S, options:o}) {
const tickOf=()=>tick;
let coverage=0;
function fpRows(k, step) {
 const rows=new Map();
 let total=0;
 if(fp && span>=60) for(let t=k.timestamp/1000, end=t+Math.min(span,86400); t<end;t+=60){
   for(const [p,b,a] of fp[t]||[]){total+=b+a;const key=Math.floor(p/step+1e-9)*step;const row=rows.get(key);if(row){row[0]+=b;row[1]+=a;}else rows.set(key,[b,a]);}
 }
 coverage |= rows.size ? FOOTPRINT | (total===k.volume?0:PARTIAL) : ESTIMATE | (k.delta==null?NEUTRAL:0);
 return rows;
}
function vpRowsFromBars(list, i0, i1, step, rthOnly) {
  const rows = new Map(), add = (p, b, a) => { const k = Math.floor(p / step + 1e-9) * step, r = rows.get(k) || [0, 0]; r[0] += b; r[1] += a; rows.set(k, r); };
  for (let i = Math.max(0, i0); i <= i1 && i < list.length; i++) {
    const k = list[i]; if (rthOnly && !isRTH(k.timestamp / 1000)) continue;
    const fp = fpRows(k, step);
    if (fp.size) { for (const [p, [b, a]] of fp) add(+p, b, a); continue; }
    const n = Math.max(1, Math.round((k.high - k.low) / step) + 1), buy = Math.max(0, (k.volume + (k.delta ?? 0)) / 2);
    for (let j = 0; j < n; j++) add(k.low + j * step, (k.volume - buy) / n, buy / n);
  }
  return rows;
}
function vpRowsDev0(list, i0, i1, step, rthOnly) {
  const rows = new Map(), dev = []; let best = -1, poc = null;
  const add = (p, b, a) => { const k = Math.floor(p / step + 1e-9) * step, r = rows.get(k) || [0, 0]; r[0] += b; r[1] += a; rows.set(k, r); const v = r[0] + r[1]; if (v > best) { best = v; poc = k; } };
  for (let i = Math.max(0, i0); i <= i1 && i < list.length; i++) {
    const k = list[i]; if (rthOnly && !isRTH(k.timestamp / 1000)) continue;
    const fp = fpRows(k, step);
    if (fp.size) for (const [p, [b, a]] of fp) add(+p, b, a);
    else { const n = Math.max(1, Math.round((k.high - k.low) / step) + 1), buy = Math.max(0, (k.volume + (k.delta ?? 0)) / 2); for (let j = 0; j < n; j++) add(k.low + j * step, (k.volume - buy) / n, buy / n); }
    if (poc != null) dev.push([i, poc + step / 2]);
  }
  return { rows, dev };
}
// the period a bar belongs to: its session, its week (from Monday) or month, by the trading day (the session's New York date)
const vpDay = s => new Date((s + 8 * 3600) * 1000);   // 18:00 NY session start + 8 h = the trading day (as a UTC date)
function vpPeriod(t, rth, range) {
  const s = sessStart(t, rth); if (range === "sessions" || range === "ndays") return s;
  const d = vpDay(s);
  if (range === "month") return d.getUTCFullYear() * 12 + d.getUTCMonth();
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 864e5 - 4) / 7);   // weeks counted from Monday 1970-01-05
}
// week / month / N days: the server keeps every day's profile (1-point rows, 21 days) while the chart holds only a few
// days of bars, so the past days come from S.days and today from the bars (bar by bar, for the developing POC).
// Days before the loaded bars sit at negative bar indexes (off the left edge; a profile that started there is pinned left).
function vpDayGroups(l, step, range, nDays, vaPct) {
  const days = (S?.days || []).filter(d => d.prof && d.t), lastT = l[l.length - 1].timestamp / 1000, today = sessStart(lastT, false);
  const bar = l.length > 1 ? l[l.length - 1].timestamp - l[l.length - 2].timestamp : 60000;
  const idxAt = t => t * 1000 < l[0].timestamp ? -Math.ceil((l[0].timestamp - t * 1000) / bar) : Math.max(0, idxOf(l, t * 1000));
  let past = days.filter(d => d.t < today - 3600);
  if (range === "ndays") past = past.slice(-Math.max(0, nDays - 1));
  const key = t => range === "ndays" ? 0 : vpPeriod(t, false, range), groups = new Map();
  const grp = t => { const k = key(t); let g = groups.get(k); if (!g) { g = { s: t, i0: idxAt(t), i1: idxAt(t), rows: new Map(), dev: [], best: -1, poc: null }; groups.set(k, g); } return g; };
  const add = (g, p, b, a) => { const k = Math.floor(p / step + 1e-9) * step, r = g.rows.get(k) || [0, 0]; r[0] += b; r[1] += a; g.rows.set(k, r); if (r[0] + r[1] > g.best) { g.best = r[0] + r[1]; g.poc = k; } };
  past.forEach((d, n) => {
    const g = grp(d.t), end = (past[n + 1]?.t ?? today) - 60;
    g.coverage=DAILY;
    for (const p in d.prof) add(g, +p, d.prof[p] / 2, d.prof[p] / 2);   // a day profile has no bid / ask split
    g.i1 = Math.min(l.length - 1, idxAt(end)); if (g.poc != null) g.dev.push([g.i1, g.poc + step / 2]);
  });
  const g = grp(today);   // today: bar by bar
  coverage=g.coverage || 0;
  for (let i = Math.max(0, idxOf(l, today * 1000)); i < l.length; i++) {
    const k = l[i]; if (k.timestamp < today * 1000) continue;
    const fp = fpRows(k, step);
    if (fp.size) for (const [p, [b, a]] of fp) add(g, +p, b, a);
    else { const n = Math.max(1, Math.round((k.high - k.low) / step) + 1), buy = Math.max(0, (k.volume + (k.delta ?? 0)) / 2); for (let j = 0; j < n; j++) add(g, k.low + j * step, (k.volume - buy) / n, buy / n); }
    g.i1 = i; if (g.poc != null) g.dev.push([i, g.poc + step / 2]);
  }
  g.coverage=coverage;
  return [...groups.values()].sort((a, b) => a.s - b.s).map(x => ({ s: x.s, i0: x.i0, i1: x.i1, P: vpBuild(x.rows, vaPct), dev: x.dev, step, coverage:x.coverage }));
}
function vpBuild(rows, vaPct) {
  const ps = [...rows.keys()].sort((a, b) => a - b); if (!ps.length) return null;
  const vol = ps.map(p => rows.get(p)[0] + rows.get(p)[1]), tot = vol.reduce((a, b) => a + b, 0);
  let i = vol.indexOf(vol.reduce((m,v)=>Math.max(m,v), -Infinity)), lo = i, hi = i, got = vol[i];
  while (got < tot * vaPct / 100 && (lo > 0 || hi < ps.length - 1)) { const up = hi < ps.length - 1 ? vol[hi + 1] : -1, dn = lo > 0 ? vol[lo - 1] : -1; if (up >= dn) got += vol[++hi]; else got += vol[--lo]; }
  let maxD = 1; for (const p of ps) maxD = Math.max(maxD, Math.abs(rows.get(p)[1] - rows.get(p)[0]));
  return { ps, rows, poc: ps[i], vah: ps[hi], val: ps[lo], max: vol.reduce((m,v)=>Math.max(m,v), -Infinity), maxD, tot };
}
function visibleProfile(l,i,j,step,rth,pct){coverage=0;return vpBuild(vpRowsFromBars(l,i,j,step,rth),pct);}
function snapshotProfile(st,step,pct=o.vaPct){
 if(!st?.profile?.length)return null;
        const rows = new Map(); for (const [p, b, a] of st.profile) { const k = Math.floor(p / step + 1e-9) * step, r = rows.get(k) || [0, 0]; r[0] += b; r[1] += a; rows.set(k, r); }
return vpBuild(rows,pct);
}
function sessionGroups(id,l) {
 const {step,rth,custom,tf0,tf1,grouped}=sessionOptions(o,tick,sess,id);
    const daily = ["week", "month", "ndays"].includes(o.range) && S?.days?.some(d => d.prof), dstep = daily ? Math.max(step, tick * 4) : step;   // day profiles have 1-point rows
      const groups = []; let cur = null; const mode = grouped ? o.range : "sessions";
      for (let i = 0; i < l.length; i++) {
        const t = l[i].timestamp / 1000; if (rth && !isRTH(t)) continue;
        const s = custom ? vpWindow(t, tf0, tf1) : vpPeriod(t, rth, mode); if (s == null) continue;   // custom: only the window's bars, one profile a day
        if (!cur || cur.s !== s) { cur = { s, i0: i, i1: i, parts: [s], starts: [i], coverage: 0 }; groups.push(cur); } else cur.i1 = i;
      }
      // merged profiles (right-click a session profile › Merge): a session listed in o.merges joins the one before it
      if (mode === "sessions" && o.merges?.length) {
        const join = new Set(o.merges);
        for (let n = groups.length - 1; n > 0; n--) if (join.has(groups[n].s)) { const a = groups[n - 1], b = groups.splice(n, 1)[0]; a.i1 = b.i1; a.parts.push(...b.parts); a.starts.push(...b.starts); a.merged = true; }
      }
      if (mode === "ndays" && groups.length) { const g = groups.slice(-Math.max(1, o.nDays)); groups.length = 0; groups.push({ s: g[0].s, i0: g[0].i0, i1: g[g.length - 1].i1, coverage: 0 }); }   // the last N sessions as one profile
      if (!daily) for (const g of groups) { coverage=0;const r = vpRowsDev0(l, g.i0, g.i1, step, rth); g.P = vpBuild(r.rows, o.vaPct); g.dev = r.dev; g.step = step;g.coverage=coverage; }
      if (daily) { groups.length = 0; groups.push(...vpDayGroups(l, dstep, o.range, o.nDays, o.vaPct)); }
for (const g of groups) {
 if (!g.P || !o.naked || !o.poc || o.pocExtend === 'profile') continue;
 const p=g.P.poc+g.step/2;
 for(let i=g.i1+1; i<l.length; i++) if(l[i].low<=p && l[i].high>=p){g.touch=i;break;}
}
 return groups;
}
function feProfile(id, l, rngs, step, o, live) {   // rngs: the bar ranges in it ([i0, i1] each; a merged profile has one per part, the bars between them left out)
  const i0 = rngs[0][0], i1 = rngs[rngs.length - 1][1], e = l[i1];
  let rows = vpRowsFromBars(l, rngs[0][0], rngs[0][1], step, false);
  for (const [a, b] of rngs.slice(1)) for (const [p, [x, y]] of vpRowsFromBars(l, a, b, step, false)) { const r = rows.get(p); if (r) { r[0] += x; r[1] += y; } else rows.set(p, [x, y]); }
  rows = new Map([...rows].sort((a, b) => a[0] - b[0]));
  const P = vpBuild(rows, o.vaPct); if (!P) return null;
  const p0 = P.ps[0], n = Math.round((P.ps[P.ps.length - 1] - p0) / step) + 1, vols = new Float64Array(n);
  for (const p of P.ps) { const r = rows.get(p); vols[Math.round((p - p0) / step)] = r[0] + r[1]; }
  let buy = 0, sell = 0; for (const [b, a] of rows.values()) { sell += b; buy += a; }
  const lvns = o.lvnOn ? feFindLvn(vols).map(z => ({ lo: p0 + z.a * step, hi: p0 + (z.b + 1) * step, ratio: z.ratio, touch: null })) : [];
  const ledges = o.ledgeOn ? feFindLedges(vols, step).map(L => ({ p: p0 + L.row * step + (L.top ? step : 0), top: L.top, strong: L.rel >= 0.5 && L.stepPk >= 0.3, rel: L.rel, touch: null })) : [];
  const r = { i0, i1, P, step, lvns, ledges, delta: buy - sell, vol: e.volume, pocTouch: null, scanned: i1 + 1, live };
  return r;
}
function feTouches(g, l) {
  if (g.live) return;
  const last = l.length - 1, poc = g.P.poc + g.step / 2;
  for (let i = g.scanned; i <= last; i++) {
    const k = l[i];
    if (g.pocTouch == null && k.low <= poc && k.high >= poc) g.pocTouch = i;
    for (const z of g.lvns) if (z.touch == null && k.low <= z.hi && k.high >= z.lo) z.touch = i;
    for (const L of g.ledges) if (L.touch == null && k.low <= L.p && k.high >= L.p) L.touch = i;
  }
  g.scanned = Math.max(g.i1 + 1, last);   // the last bar is looked at again next time (it is still moving)
}
function fePeriodOf(t, o) {
  switch (o.period) {
    case "daily": return sessStart(t, false);
    case "rth": return isRTH(t) ? sessStart(t, true) : null;
    case "ovn": return vpWindow(t, 18 * 60, 9 * 60 + 30);
    case "h4": { const s = sessStart(t, false); return s + Math.floor((t - s) / 14400) * 14400; }   // 4 h blocks from the 18:00 open
    case "month": return vpPeriod(t, false, "month");
    case "custom": return vpWindow(t, vpHM(o.tFrom), vpHM(o.tTo));
    default: return vpPeriod(t, false, "week");
  }
}
const FE_SEG = {};
function feRangeSegs(l, o) {
  const key = `${l.length}|${l[0].timestamp}|${l[l.length - 1].timestamp}|${o.period}|${o.tFrom}|${o.tTo}`, c = FE_SEG.R;
  if (c?.key === key) return c.segs;
  const segs = []; let cur = null;
  for (let i = 0; i < l.length; i++) {
    const s = fePeriodOf(l[i].timestamp / 1000, o); if (s == null) { cur = null; continue; }
    if (!cur || cur.s !== s) { cur = { s, i0: i, i1: i }; segs.push(cur); } else cur.i1 = i;
  }
  FE_SEG.R = { key, segs }; return segs;
}
// swing legs: up while price makes a new high of the last `len` bars, down on a new low; a leg runs from the bar after the
// last turn to its own extreme bar (the zigzag pivot), the leg still running is the developing one
function feSwingSegs(l, o) {
  const len = Math.max(2, o.swingLen | 0), key = `${l.length}|${l[0].timestamp}|${l[l.length - 1].timestamp}|${l[l.length - 1].high}|${l[l.length - 1].low}|${len}`, c = FE_SEG.S;
  if (c?.key === key) return c.segs;
  const segs = []; let dir = 0, ext = -1, start = 0;
  for (let i = len; i < l.length; i++) {
    let hh = -Infinity, ll = Infinity; for (let j = i - len; j < i; j++) { if (l[j].high > hh) hh = l[j].high; if (l[j].low < ll) ll = l[j].low; }
    const up = l[i].high >= hh, dn = l[i].low <= ll, nd = up && !dn ? 1 : dn && !up ? -1 : 0;
    if (!dir) { if (nd) { dir = nd; ext = i; } continue; }
    if (nd && nd !== dir) { segs.push({ i0: start, i1: ext, dir }); start = ext + 1; dir = nd; ext = i; }
    else if (dir > 0 ? l[i].high >= l[ext].high : l[i].low <= l[ext].low) ext = i;
  }
  if (dir) segs.push({ i0: start, i1: l.length - 1, dir, live: true });
  FE_SEG.S = { key, segs }; return segs;
}
function feGroup(id, l, segs, o, swing) {
  const m = o.merges?.length ? new Set(o.merges) : null, out = [];
  for (const s of segs) {
    const k = l[s.i0].timestamp, p = out[out.length - 1];
    if (m && p && m.has(k)) { p.i1 = s.i1; p.live = s.live; p.parts.push(k); p.rngs.push([s.i0, s.i1]); p.merged = true; }
    else out.push({ ...s, parts: [k], rngs: [[s.i0, s.i1]] });
  }
  if (swing) for (const g of out) if (g.merged) g.dir = l[g.i1].close >= l[g.i0].open ? 1 : -1;   // a merged leg: coloured by where it went overall
  return out;
}
function flowGroups(id,l) {
 const step=tick*Math.max(1,o.rowTicks|0),swing=id==='TV_FE_SWING';
      let segs = swing ? feSwingSegs(l, o) : feRangeSegs(l, o);
      if (!swing && segs.length) segs = segs.map((s, n) => ({ ...s, live: n === segs.length - 1 && s.i1 === l.length - 1 }));
      if (!o.showDev) segs = segs.filter(s => !s.live);
      const shown = feGroup(id, l, segs, o, swing).slice(-Math.max(1, o.maxLegs));
      for (const s of shown) {
        if (s.i1 - s.i0 < 1) continue;
        const g = feProfile(id, l, s.rngs, step, o, !!s.live); if (!g) continue;
        feTouches(g, l);
s.profile=g;
 } return shown;
}
const panelMemo={};
function panelProfile(id, o, l, step, visibleRange) {
  const last = l[l.length - 1], rth = o.sessMode === "rth" || (o.sessMode === "chart" && sess === "rth"), vis = o.period === "visible";
  const key = `${l.length}|${last.timestamp}|${last.volume}|${step}|${rth}|${o.period}|${o.nDays}|${o.vaPct}|${S?.days?.length}|${vis ? visibleRange.from + "-" + visibleRange.to : ""}`, M = panelMemo[id];
  if (M?.key === key) return M;
  coverage=0;let P = null, dataStep = step;
  if (vis) P = vpBuild(vpRowsFromBars(l, visibleRange.from, visibleRange.to - 1, step, rth), o.vaPct);
  else if (o.period === "week" || o.period === "month" || o.period === "ndays") {
    if (PANELS[id][1] === "vp" && S?.days?.some(d => d.prof) && !rth) { dataStep = Math.max(step, tickOf() * 4); P = vpDayGroups(l, dataStep, o.period, o.nDays, o.vaPct).at(-1)?.P ?? null; }   // past days from the server's day profiles (they have no bid / ask split)
    else { const t = last.timestamp / 1000, s = o.period === "ndays" ? null : vpPeriod(t, rth, o.period); let i = l.length - 1; if (s != null) while (i > 0 && vpPeriod(l[i - 1].timestamp / 1000, rth, o.period) === s) i--; else i = 0; P = vpBuild(vpRowsFromBars(l, i, l.length - 1, step, rth), o.vaPct); }
  } else if (o.period === "all") P = vpBuild(vpRowsFromBars(l, 0, l.length - 1, step, rth), o.vaPct);
  else {   // the session of the last bar
    const s = sessStart(last.timestamp / 1000, rth); let i = l.length - 1;
    while (i > 0 && sessStart(l[i - 1].timestamp / 1000, rth) === s) i--;
    P = vpBuild(vpRowsFromBars(l, i, l.length - 1, step, rth), o.vaPct);
  }
  return panelMemo[id] = { key, P, dataStep, coverage };
}
let tpoCache = { key: "", list: [] };
function tpoSessions(o, step) {
  const rows = S.ohlc, last = rows[rows.length - 1], key = `${rows.length}|${last[0]}|${last[4]}|${step}|${o.session}|${o.period}|${o.days}|`;
  if (tpoCache.key === key) return tpoCache.list;
  const rth = o.session === "rth", per = o.period * 60, by = new Map();
  for (const r of rows) {
    const t = r[0]; 
    if (rth && !isRTH(t)) continue;
    const s0 = sessStart(t, rth); let s = by.get(s0);
    if (!s) by.set(s0, s = { start: s0, open: r[1], rows: new Map(), ib: null, end: t });
    const p = Math.floor((t - s0) / per), lo = Math.floor(r[3] / step + 1e-9), hi = Math.floor(r[2] / step + 1e-9);
    for (let i = lo; i <= hi; i++) { let set = s.rows.get(i); if (!set) s.rows.set(i, set = new Set()); set.add(p); }
    if (t < s0 + 3600) s.ib = s.ib ? [Math.max(s.ib[0], r[2]), Math.min(s.ib[1], r[3])] : [r[2], r[3]];
    s.end = t;
  }
  const list = [...by.values()].slice(-o.days).map(s => {
    const idx = [...s.rows.keys()].sort((a, b) => a - b), cnt = idx.map(i => s.rows.get(i).size), tot = cnt.reduce((a, b) => a + b, 0);
    const mid = (idx[0] + idx[idx.length - 1]) / 2;
    let pi = 0; cnt.forEach((c, j) => { if (c > cnt[pi] || (c === cnt[pi] && Math.abs(idx[j] - mid) < Math.abs(idx[pi] - mid))) pi = j; });
    let lo = pi, hi = pi, got = cnt[pi];
    while (got < tot * 0.7 && (lo > 0 || hi < idx.length - 1)) { const up = hi < idx.length - 1 ? cnt[hi + 1] : -1, dn = lo > 0 ? cnt[lo - 1] : -1; if (up >= dn) got += cnt[++hi]; else got += cnt[--lo]; }
    return { ...s, idx, cnt, poc: idx[pi], vah: idx[hi], val: idx[lo] };
  });
  tpoCache = { key, list };
  return list;
}
function nodes(fp){
  const step = tick * Math.max(1, o.bin);
  const prof=new Map();
  for(const levels of Object.values(fp))for(const [p,b,a] of levels){const k=Math.round(p/step)*step;prof.set(k,(prof.get(k)||0)+b+a);}
  const ps = [...prof.keys()].sort((a, b) => a - b), raw = ps.map(p => prof.get(p));
  const sm = raw.map((_, i) => { let s = 0, n = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < raw.length) { s += raw[j]; n++; } return s / n; });   // 5-bin smoothing
  const mean = sm.reduce((a, b) => a + b, 0) / (sm.length || 1), nodes = [];
  for (let i = 2; i < sm.length - 2; i++) {
    if (sm[i] >= sm[i - 1] && sm[i] >= sm[i + 1] && sm[i] >= sm[i - 2] && sm[i] >= sm[i + 2] && sm[i] >= mean * o.hvnK) nodes.push({ p: ps[i], hvn: true, v: sm[i] });
    else if (sm[i] <= sm[i - 1] && sm[i] <= sm[i + 1] && sm[i] <= sm[i - 2] && sm[i] <= sm[i + 2] && sm[i] <= mean * o.lvnK) nodes.push({ p: ps[i], hvn: false, v: sm[i] });
  }
  const pick = (hvn, n) => nodes.filter(x => x.hvn === hvn).sort((a, b) => hvn ? b.v - a.v : a.v - b.v).slice(0, n);
  return [...pick(true,o.maxHvn),...pick(false,o.maxLvn)];
}
function dynamic(list){
    const per = o.period === "auto" ? sess : o.period, tick = tickOf(), step = tick * Math.max(1, o.levels);
    let key = null, prof = new Map();
    return list.map(k => {
      const t = k.timestamp / 1000;
      if (per === "rth" && !isRTH(t)) return {};
      const kk = per === "week" ? weekKey(t) : sessStart(t, per === "rth");
      if (kk !== key) { key = kk; prof = new Map(); }
      const rows = fpRows(k, step);
      if (rows.size) for (const [p, r] of rows) prof.set(p, (prof.get(p) || 0) + r[0] + r[1]);
      else { const lo = Math.floor(k.low / step), hi = Math.floor(k.high / step), per2 = k.volume / (hi - lo + 1); for (let i = lo; i <= hi; i++) prof.set(i * step, (prof.get(i * step) || 0) + per2); }
      const ps = [...prof.keys()].sort((a, b) => a - b); if (!ps.length) return {};
      const vol = ps.map(p => prof.get(p)); let i = 0; vol.forEach((v, j) => { if (v > vol[i]) i = j; });
      let lo = i, hi = i, got = vol[i]; const need = vol.reduce((a, b) => a + b, 0) * o.va / 100;
      while (got < need && (lo > 0 || hi < ps.length - 1)) { const u = hi < ps.length - 1 ? vol[hi + 1] : -1, d = lo > 0 ? vol[lo - 1] : -1; if (u >= d) got += vol[++hi]; else got += vol[--lo]; }
      return { poc: ps[i] + step / 2, ...(o.showVa ? { vah: ps[hi] + step, val: ps[lo] } : {}) };
    });
}
return {sessionGroups,flowGroups,nodes,dynamic,visibleProfile,snapshotProfile,panelProfile,tpoSessions,coverage:()=>coverage};
}
