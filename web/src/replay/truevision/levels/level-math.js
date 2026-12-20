// Source: deep.js:44–57,429–435,459–467,488–494,603–617; atas.js:131–136;
// studies.js:79–120; orderflow2.js:7–49,108–123. Pure, per-prefix calculations.
import { sessStart, idxOf, lowerBound } from './clock.js';
export function swings(l, o) {
      const s = [];
      for (let i = o.left; i < l.length - o.right; i++) {
        let H = true, Lw = true;
        for (let j = i - o.left; j <= i + o.right; j++) { if (j === i) continue; if (l[j].high >= l[i].high) H = false; if (l[j].low <= l[i].low) Lw = false; }
        if (H) s.push({ i, p: l[i].high, hi: true }); if (Lw) s.push({ i, p: l[i].low, hi: false });
      }
      for (const x of s) for (let j = x.i + o.right + 1; j < l.length; j++) if (x.hi ? l[j].high > x.p : l[j].low < x.p) { x.end = j; break; }
return o.filter ? s.filter(x => x.end == null || x.end - x.i > o.right + 2) : s;
}
export function fairValueGaps(l, o, tick) {
      const z = [];
      for (let i = 2; i < l.length; i++) {
        if (l[i].low > l[i - 2].high && (l[i].low - l[i - 2].high) / tick >= o.min) z.push({ i: i - 1, lo: l[i - 2].high, hi: l[i].low, up: true });
        if (l[i].high < l[i - 2].low && (l[i - 2].low - l[i].high) / tick >= o.min) z.push({ i: i - 1, lo: l[i].high, hi: l[i - 2].low, up: false });
      }
      for (const g of z) for (let j = g.i + 2; j < l.length; j++) {
        const lvl = o.fill === "half" ? (g.lo + g.hi) / 2 : g.up ? g.lo : g.hi;
        if (g.up ? l[j].low <= lvl : l[j].high >= lvl) { g.end = j; break; }
      }
return z;
}
export function openingGaps(l, o, tick) {
      const z = [];
      for (let i = 1; i < l.length; i++) {
        const g = l[i].open - l[i - 1].close; if (Math.abs(g) / tick < o.min) continue;
        if (o.sessionOnly && sessStart(l[i].timestamp / 1000, o.rth) === sessStart(l[i - 1].timestamp / 1000, o.rth)) continue;
        z.push({ i, lo: Math.min(l[i].open, l[i - 1].close), hi: Math.max(l[i].open, l[i - 1].close), up: g > 0 });
      }
      for (const g of z) for (let j = g.i; j < l.length; j++) if (g.up ? l[j].low <= g.lo : l[j].high >= g.hi) { g.end = j; break; }
return z;
}
export function initialBalance(rows, o) {
if (!rows.length) return null;
    let t0 = sessStart(rows[rows.length - 1][0], true), hi = -Infinity, lo = Infinity, prev = false;
    for (let back = 0; back < 6 && !isFinite(hi); back++, t0 -= 86400) {   // before today's RTH open: the last session's IB
      for (let i = lowerBound(rows, t0); i < rows.length && rows[i][0] < t0 + o.minutes * 60; i++) { hi = Math.max(hi, rows[i][2]); lo = Math.min(lo, rows[i][3]); }
      prev = back > 0 && isFinite(hi);
      if (isFinite(hi)) break;
    }
return Number.isFinite(hi) ? {t0,hi,lo,prev} : null;
}
export function scoredPlan(S, o) {
function sessVwapBands() {   // today's ETH VWAP with ±1σ ±2σ (typical price × volume since the session open)
  const st = S?.eth; if (!st || !S.ohlc?.length) return [];
  let pv = 0, v = 0, pv2 = 0;
  for (let i = lowerBound(S.ohlc, st.start); i < S.ohlc.length; i++) { const r = S.ohlc[i], tp = (r[2] + r[3] + r[4]) / 3; pv += tp * r[5]; pv2 += tp * tp * r[5]; v += r[5]; }
  if (!v) return [];
  const m = pv / v, sd = Math.sqrt(Math.max(0, pv2 / v - m * m));
  return [[m, "VWAP"], [m + sd, "VWAP +1σ"], [m - sd, "VWAP −1σ"], [m + 2 * sd, "VWAP +2σ"], [m - 2 * sd, "VWAP −2σ"]];
}
function planLevels(o) {
  const days = (S?.days || []).slice(-(o.days + 1)), weeks = S?.weeks || [], out = [];
  days.forEach((d, i) => {
    const today = i === days.length - 1, w = today ? o.wToday : o.wDay, tag = today ? "today" : `${days.length - 1 - i}d`;
    for (const [part, P, keys] of [["rth", "RTH", ["poc", "vah", "val", "h", "l"]], ["eth", "ETH", ["poc", "vah", "val", "h", "l"]], ["ovn", "ON", ["poc", "h", "l"]]]) {
      const x = d[part]; if (!x) continue;
      for (const k of keys) if (x[k] != null) out.push({ p: x[k], w, name: `${P} ${k === "h" ? "High" : k === "l" ? "Low" : k.toUpperCase()} ${tag}` });
    }
    const prev = days[i - 1];
    if (o.ndog && prev?.eth && d.eth && prev.eth.c !== d.eth.o) for (const p of [prev.eth.c, d.eth.o]) out.push({ p, w, name: `NDOG ${tag}` });
  });
  const wk = weeks.filter(x => !days.length || x.t >= days[0].t - 7 * 86400);
  wk.forEach((x, i) => {
    const tag = `wk ${x.w.slice(5)}`;
    for (const k of ["poc", "vah", "val", "h", "l"]) if (x[k] != null) out.push({ p: x[k], w: o.wWeek, name: `W ${k === "h" ? "High" : k === "l" ? "Low" : k.toUpperCase()} ${tag}` });
    const prev = wk[i - 1];
    if (o.nwog && prev && prev.c !== x.o) for (const p of [prev.c, x.o]) out.push({ p, w: o.wWeek, name: `NWOG ${tag}` });
  });
  return out;
}
function planZones(o) {
  const last = S?.last ?? S?.ohlc?.[S.ohlc.length - 1]?.[4]; if (last == null) return { zones: [], levels: [] };
  const levels = planLevels(o).filter(l => Math.abs(l.p - last) <= o.range).sort((a, b) => a.p - b.p), bands = sessVwapBands(), zones = [];
  for (const l of levels) {
    const z = zones[zones.length - 1];
    if (z && l.p - z.lo <= o.merge) { z.hi = l.p; z.items.push(l); z.score += l.w; }
    else zones.push({ lo: l.p, hi: l.p, items: [l], score: l.w });
  }
  for (const z of zones) {
    const vb = bands.find(([p]) => p >= z.lo - o.merge / 2 && p <= z.hi + o.merge / 2);
    if (vb) { z.score += o.vwapBonus; z.vwap = vb[1]; }
  }
  return { zones, levels };
}
return planZones(o);
}
export function reactions(S, list, o, tick) {
function keyLevels() {
  const days = S?.days || [], td = days[days.length - 1], pd = days[days.length - 2], out = [];
  const add = (p, name, kind) => { if (p != null && isFinite(p)) out.push({ p: +p, name, kind }); };
  if (pd?.eth) { add(pd.eth.h, "PDH", "prior"); add(pd.eth.l, "PDL", "prior"); add(pd.eth.c, "PDC", "prior"); }
  const pv = pd?.rth || pd?.eth;
  if (pv) { add(pv.vah, "pVAH", "value"); add(pv.poc, "pPOC", "value"); add(pv.val, "pVAL", "value"); }
  if (td?.ovn) { add(td.ovn.h, "ONH", "on"); add(td.ovn.l, "ONL", "on"); }
  const ib = S?.rth?.ib; if (ib) { add(ib[0], "IBH", "ib"); add(ib[1], "IBL", "ib"); }
  return out;
}
const lv = keyLevels().filter(l => o[l.kind] !== false);
  const t0 = sessStart(list[list.length - 1].timestamp / 1000, false) * 1000,   // today = the last bar's session (replay too)
    i0 = Math.max(1, idxOf(list, t0));
  const ev = [];
  for (const L of lv) {
    let side = 0, i = i0, wait = false;   // wait: after a reaction, price has to leave the level before the next test counts
    while (i < list.length) {
      const k = list[i], prev = list[i - 1];
      if (wait) { if (Math.abs(k.close - L.p) / tick >= o.holdT) { wait = false; side = Math.sign(k.close - L.p); } i++; continue; }
      if (!side) { side = Math.sign(prev.close - L.p); i++; continue; }
      if (k.high < L.p || k.low > L.p) { side = Math.sign(k.close - L.p) || side; i++; continue; }
      // touched at bar i: watch the next bars for a close through it (broken) or a move away from it (held)
      let res = null, j = i;
      for (; j < Math.min(list.length, i + o.bars + 1); j++) {
        const d = (list[j].close - L.p) / tick * side;
        if (d <= -o.breakT) { res = "broken"; break; }
        if (d >= o.holdT) { res = "held"; break; }
      }
      if (res) { ev.push({ i: j, p: L.p, text: `${L.name} ${res}`, held: res === "held" }); wait = true; i = j + 1; }
      else if (j >= list.length) { ev.push({ i, p: L.p, text: `${L.name} testing`, held: null }); break; }
      else i = j;
    }
  }
  return ev;
}
export function confluence(S, l, o, tick, LV) {
const tickOf = () => tick;
const OPT_DEFAULTS = {TV_HVN:{"bin":4,"hvnK":1.3,"lvnK":0.5,"maxHvn":8,"maxLvn":4}};
function zigzag(list, mode, val) {
  const tick = tickOf(), out = []; if (!list.length) return out;
  const far = (p, ref) => mode === "pct" ? Math.abs(p - ref) / ref * 100 >= val : Math.abs(p - ref) / tick >= val;
  let dir = 0, ext = { i: 0, p: list[0].high, hi: true }, extL = { i: 0, p: list[0].low, hi: false };
  for (let i = 1; i < list.length; i++) {
    const k = list[i];
    if (dir >= 0) { if (k.high >= ext.p) ext = { i, p: k.high, hi: true }; else if (far(ext.p, k.low)) { out.push(ext); dir = -1; extL = { i, p: k.low, hi: false }; } }
    if (dir < 0) { if (k.low <= extL.p) extL = { i, p: k.low, hi: false }; else if (far(k.high, extL.p)) { out.push(extL); dir = 1; ext = { i, p: k.high, hi: true }; } }
    if (dir === 0 && far(list[0].low, k.high)) dir = 1;
  }
  out.push(dir < 0 ? extL : ext);   // the developing swing
  return out;
}
const lastDays = (n, skip = true) => { const d = (S?.days || []).filter(x => x.eth); return (skip ? d.slice(0, -1) : d).slice(-n); };
function volumeNodes(o){ const step = tick * Math.max(1,o.bin);
  const prof = new Map();
  for (const lv of LV.values()) for (const p in lv) { const b = Math.round(+p / step) * step; prof.set(b, (prof.get(b) || 0) + lv[p][0] + lv[p][1]); }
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
function confluences(l, o) {
  const tick = tickOf(), items = [];
  for (const d of lastDays(o.days, false)) for (const s of [d.eth, d.rth]) if (s) { if (o.poc) items.push([s.poc, "POC"]); if (o.va) items.push([s.vah, "VAH"], [s.val, "VAL"]); }
  if (o.hvn && typeof volumeNodes === "function") for (const n of volumeNodes({ ...OPT_DEFAULTS.TV_HVN })) if (n.hvn) items.push([n.p, "HVN"]);
  const piv = zigzag(l, "pct", o.zzPct);
  if (o.swings) for (const p of piv.slice(-o.swingsN)) items.push([p.p, p.hi ? "SH" : "SL"]);
  if (o.fib && piv.length >= 2) { let a = piv[piv.length - 2], b = piv[piv.length - 1]; for (const f of [0.382, 0.5, 0.618, 0.75]) items.push([b.p + (a.p - b.p) * f, `${f * 100}%`]); }
  const pts = items.filter(([p]) => p != null && isFinite(p)).sort((x, y) => x[0] - y[0]), z = [];
  for (let i = 0; i < pts.length;) {
    let j = i; while (j + 1 < pts.length && (pts[j + 1][0] - pts[i][0]) / tick <= o.sens) j++;
    if (j - i + 1 >= o.minN) z.push({ lo: pts[i][0], hi: pts[j][0], n: j - i + 1, what: [...new Set(pts.slice(i, j + 1).map(x => x[1]))].join(" ") });
    i = j + 1;
  }
  return z;
}
return confluences(l,o);
}

