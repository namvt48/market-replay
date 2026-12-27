// Vetted numeric and drawing expressions from the verified NQ browser capture.
// Static ESM only: no page bootstrap, global registration, network, DOM or dynamic evaluation.
import { drawStudyLabel } from '../study-text';
import { coverageText, sessionOptions, idxOf, profileMath } from './kernel.js';
import { PANELS } from './settings.js';
const px = v => v == null || !isFinite(v) ? "—" : (+v).toFixed(2);
const fmtV = v => Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + "M" : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + "K" : String(Math.round(v));
const RGBA = new Map();   // the same few colours are asked for thousands of times a frame: each string made once
const rgba = (hex, a) => { const key = hex + "|" + a; let s = RGBA.get(key); if (s) return s;
  const n = parseInt(hex.slice(1, 7), 16), x = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1; s = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${+(a * x).toFixed(3)})`;
  if (RGBA.size > 4000) RGBA.clear(); RGBA.set(key, s); return s; };   // "#rrggbbaa" (the colour picker's opacity) multiplies in
const FONT = 'Inter, Segoe UI, sans-serif';   // native chart bootstrap font stack
const COL={amber:'#f5c542'};
const TPO_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const panelFmt = v => { const a = Math.abs(v); return a >= 1e6 ? (v / 1e6).toFixed(1) + "M" : a >= 1e4 ? (v / 1e3).toFixed(0) + "K" : a >= 1e3 ? (v / 1e3).toFixed(1) + "K" : Math.round(v).toString(); };
const near0 = (d, bin) => Math.abs(d) < bin / 2;
const PANEL_ROUND = [1, 2, 4, 5, 10, 20, 25, 40, 50, 100, 200, 250, 400, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000];
const NODE_FILTERS = { light: { smooth: 1.5, prom: 8, gap: 1.5, depth: 20, ledge: 35, ledgeMass: 5 }, normal: { smooth: 2.5, prom: 15, gap: 3, depth: 35, ledge: 50, ledgeMass: 10 }, strong: { smooth: 4, prom: 25, gap: 5, depth: 50, ledge: 65, ledgeMass: 20 } };
const vpSmooth = (a, w) => {   // twice over a window: a soft bump rather than a box
  if (w < 1) return a;
  for (let pass = 0; pass < 2; pass++) { const sum = new Float64Array(a.length + 1); for (let i = 0; i < a.length; i++) sum[i + 1] = sum[i] + a[i]; const t = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { const l = Math.max(0, i - w), r = Math.min(a.length - 1, i + w); t[i] = (sum[r + 1] - sum[l]) / (r - l + 1); } a = t; }
  return a;
};

// A factory per structured-cloned result keeps geometry caches private to one chart and replay prefix.
export function createPainter(data){
 const {id,tick,options,S,sess,list:l,prepared}=data;
 const tickOf=()=>tick;
 const math=profileMath(data);
 let visCache;
 function visibleProfile(from,to,step,rth,pct){
   if(!visCache || visCache.from!==from || visCache.to!==to){visCache={from,to,P:math.visibleProfile(l,from,to-1,step,rth,pct)};}
   return visCache.P;
 }
function vpDevLine(ctx, xAxis, yAxis, dev, colour, width, from, to) {   // a step line: the POC held until it moved
  ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash([]); ctx.beginPath(); let on = false, py = 0;
  for (const [i, p] of dev) {
    if (i < from - 1 || i > to + 1) continue;
    const x = xAxis.convertToPixel(i), y = Math.round(yAxis.convertToPixel(p)) + 0.5;
    if (!on) { ctx.moveTo(x, y); on = true; } else { ctx.lineTo(x, py); ctx.lineTo(x, y); }
    py = y;
  }
  ctx.stroke(); ctx.lineWidth = 1;
}
const vpDash = s => s === "dashed" ? [6, 4] : s === "dotted" ? [1, 3] : [];

// one profile into a box: x0 = the profile's axis, room = px for the bars, dir = 1 grows right / -1 left; returns its lines
// rows thinner than `px` pixels (a 1-tick profile seen from far): merged into fewer, taller rows for the picture only (the
// lines keep the real POC / VA); returns { P, step } to draw with
const VPG = new WeakMap(), VPK = new Map();
// how many rows to merge: a round number, and the one in use is kept until it is well off (the prices rescale all the time while the chart moves; a profile must not re-cut itself each time)
const VP_ROUND = [1, 2, 4, 5, 10, 20, 25, 40, 50, 100, 200, 250, 400, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];
function vpRoundRows(unitPx, want, key) {
  const was = VPK.get(key); if (was && was * unitPx >= want * 0.7 && (was === 1 || was * unitPx <= want * 2.6)) return was;
  const k = VP_ROUND.find(m => m * unitPx >= want) ?? VP_ROUND[VP_ROUND.length - 1]; if (key != null) VPK.set(key, k); return k;
}
const vpPricePx = (yAxis, p, d) => Math.abs(yAxis.convertToPixel(p) - yAxis.convertToPixel(p + d * 1000)) / 1000;   // over a long way: the pixels come rounded
function vpGroup(P, step, yAxis, px, key) {
  const k = vpRoundRows(vpPricePx(yAxis, P.poc, step) || 0.01, px, key);
  if (k <= 1) return { P, step };
  let m = VPG.get(P); if (!m) VPG.set(P, m = new Map()); let r = m.get(k); if (r) return r;
  const st = step * k, rows = new Map(), b = p => Math.floor(p / st + 1e-9) * st;
  for (const p of P.ps) { const [x, y] = P.rows.get(p), q = b(p), o = rows.get(q) || [0, 0]; o[0] += x; o[1] += y; rows.set(q, o); }
  const ps = [...rows.keys()].sort((a, c) => a - c); let max = 1, maxD = 1;
  for (const q of ps) { const [x, y] = rows.get(q); max = Math.max(max, x + y); maxD = Math.max(maxD, Math.abs(y - x)); }
  r = { P: { ...P, ps, rows, poc: b(P.poc), val: b(P.val), vah: b(P.vah), max, maxD }, step: st }; m.set(k, r); return r;
}
function vpDraw(ctx, bounding, yAxis, P0, step0, x0, room, dir, o) {
  const scale = bounding.textScale ?? 1;
  const deep = o.style === "deep", labels = [], real = { poc: P0.poc + step0 / 2, vah: P0.vah + step0, val: P0.val };
  const { P, step } = deep && o.fixedRows ? { P: P0, step: step0 } : vpGroup(P0, step0, yAxis, deep || o.style === "delta" ? 3 : 1.5, o.gk);   // deep: rows of a set size never re-cut (a delta is a sum per row: another cut, other numbers)   // deep / delta: rows of at least 3 px, or the nodes are hairlines
  const top = p => Math.round(yAxis.convertToPixel(p + step)), bot = p => Math.round(yAxis.convertToPixel(p));   // a row covers [p, p + step)
  const maxD = Math.max(1, P.maxD);   // the delta nodes: scaled to the whole profile, so moving the chart leaves them as they are
  const named = deep && o.deltaLabels ? (P.named?.n === o.deltaLabels ? P.named : (P.named = { n: o.deltaLabels, set: new Set([...P.ps].sort((x, y) => { const [a, b] = P.rows.get(x), [c, d] = P.rows.get(y); return Math.abs(d - c) - Math.abs(b - a); }).slice(0, o.deltaLabels)) })) : null;   // its largest deltas, on screen or not
  for (const p of P.ps) {
    const y0 = top(p), y1 = bot(p); if (y1 < 0 || y0 > bounding.height) continue;
    const [b, a] = P.rows.get(p), v = a + b, d = a - b, h = Math.max(1, y1 - y0 - (y1 - y0 > 3 ? 1 : 0)), inVa = p >= P.val && p <= P.vah;
    const alpha = (inVa ? o.vaAlpha : o.outAlpha) * (o.gradient ? 0.35 + 0.65 * v / P.max : 1);
    const bar = (x, w, colour, al = alpha) => { if (w < 0.5) return; ctx.fillStyle = rgba(colour, al); ctx.fillRect(dir > 0 ? x : x - w, y0, w, h); };
    if (o.style === "bidask") { const w = v / P.max * room, wb = v ? w * b / v : 0; bar(x0, wb, o.sellColor); bar(x0 + dir * wb, w - wb, o.buyColor); }
    else if (o.style === "delta") bar(x0, Math.abs(d) / maxD * room, d >= 0 ? o.buyColor : o.sellColor, Math.min(1, alpha + 0.2));
    else if (deep) {   // volume and delta nodes start at the same point: delta on the other side of it (as DeepCharts), or over the volume (never longer than its row's volume, which stays readable past it)
      const vw = v / P.max * room, over = o.deltaSide === "same"; bar(x0, vw, inVa ? o.vaColor : o.outColor);
      const dd = over ? dir : -dir, dw = over ? Math.min(vw, Math.abs(d) / maxD * o.deltaW) : Math.abs(d) / maxD * o.deltaW, strong = Math.abs(d) >= maxD * 0.25;   // small deltas dimmed: the big nodes stand out
      ctx.fillStyle = rgba(d >= 0 ? o.buyColor : o.sellColor, strong ? 0.9 : 0.45); if (dw >= 0.5) ctx.fillRect(dd > 0 ? x0 : x0 - dw, y0, dw, h);
      if (d && named?.set.has(p)) labels.push([Math.abs(d), d, x0 + dd * (dw + 4), (y0 + y1) / 2, dd]);
    } else bar(x0, v / P.max * room, inVa ? o.vaColor : o.outColor);
    if (o.deltaText && !deep && y1 - y0 >= 8 * scale) {   // the row's delta beside its bar
      ctx.font = `600 ${Math.min(11 * scale, y1 - y0 - scale)}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = dir > 0 ? "left" : "right";
      ctx.fillStyle = d >= 0 ? o.buyColor : o.sellColor; ctx.fillText(`${d > 0 ? "+" : d < 0 ? "−" : ""}${fmtV(Math.abs(d))}`, x0 + dir * (v / P.max * room + 4), (y0 + y1) / 2);
    }
    if (p === P.poc && o.pocBar) { ctx.fillStyle = rgba(o.pocColor, 0.95); ctx.fillRect(dir > 0 ? x0 : x0 - v / P.max * room, y0, v / P.max * room, h); }
  }
  if (o.outline) {   // the silhouette of the profile
    ctx.strokeStyle = rgba(o.outlineColor, 0.8); ctx.lineWidth = 1; ctx.beginPath(); let on = false;
    for (const p of P.ps) { const v = P.rows.get(p)[0] + P.rows.get(p)[1], x = x0 + dir * v / P.max * room, y0 = top(p), y1 = bot(p); if (y1 < 0 || y0 > bounding.height) { on = false; continue; } on ? ctx.lineTo(x, y1) : ctx.moveTo(x, y1); ctx.lineTo(x, y0); on = true; }
    ctx.stroke();
  }
  vpNodesDraw(ctx, bounding, yAxis, P0, step0, o.nodeSpan?.[0] ?? x0, o.nodeSpan?.[1] ?? x0 + dir * room, o);   // across the period it measures, where the caller says
  if (deep && o.deltaLabels) {   // the largest delta nodes get their value
    const size = o.labelSize * scale;
    ctx.font = `600 ${size}px ${FONT}`; ctx.textBaseline = "middle";
    for (const [, d, x, y, dd] of labels.sort((a, b) => b[0] - a[0]).slice(0, o.deltaLabels)) {
      ctx.fillStyle = d > 0 ? o.buyColor : o.sellColor; ctx.textAlign = dd > 0 ? "left" : "right";
      drawStudyLabel(bounding, `${d > 0 ? "+" : "−"}${fmtV(Math.abs(d))}`, x, y, size, x - dd * 4, y, 2);
    }
  }
  return real;
}
// High / low volume nodes: read from the profile's shape. The volume per row is smoothed (nodeSmooth % of the profile's height); a peak that stands out by nodeProm % of
function vpNodesPlan(P, o, key) {
  const out = { key, hvn: [], lvn: [], ledge: [], shelf: [] }, rowT = Math.max(tickOf(), +o.nodeRowPts || 4), g = new Map();
  for (const p of P.ps) { const r = P.rows.get(p), k = Math.floor(p / rowT + 1e-9); g.set(k, (g.get(k) || 0) + r[0] + r[1]); }
  const ks = [...g.keys()].sort((a, b) => a - b); if (ks.length < 3) return out;
  const r0 = ks[0], n = ks[ks.length - 1] - r0 + 1; if (n > 200000) return out;
  const raw = new Float64Array(n); for (const [k, v] of g) raw[k - r0] = v;
  const sm = raw.map((_, i) => { let t = 0, c = 0; for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < n) { t += raw[j]; c++; } return t / c; });
  const mean = raw.reduce((a, b) => a + b, 0) / n, mx = sm.reduce((a, b) => Math.max(a, b), 0), at = i => (i + r0) * rowT, tk = tickOf(), snap = v => Math.round(v / tk) * tk;
  const hv = [];
  for (let i = 1; i < n - 1; i++) {
    if (!(sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && sm[i] >= mx * Math.max(1, +o.nodeHvnPct || 30) / 100)) continue;
    let a = i, b = i; while (a > 0 && sm[a - 1] >= 0.75 * sm[i]) a--; while (b < n - 1 && sm[b + 1] >= 0.75 * sm[i]) b++;
    hv.push({ a, b, i, v: sm[i] });
  }
  hv.sort((x, y) => y.v - x.v).splice(0, hv.length, ...hv.filter((h, k) => !hv.slice(0, k).some(x => h.a <= x.b && h.b >= x.a)));   // bodies that overlap: the higher peak stays
  hv.sort((x, y) => x.i - y.i);
  const box = (a, b, i) => ({ lo: snap(at(a)), hi: snap(at(b + 1)), p: snap(at(i) + rowT / 2) }), most = Math.max(1, +o.nodeMax || 4);
  out.hvn = [...hv].sort((x, y) => y.v - x.v).slice(0, most).map(h => ({ ...box(h.a, h.b, h.i), a: h.a, b: h.b }));
  const lows = [];
  for (let h = 1; h < hv.length; h++) {
    const L = hv[h - 1], R = hv[h]; let m = L.i; for (let i = L.i; i <= R.i; i++) if (sm[i] < sm[m]) m = i;
    if (!(sm[m] < 0.5 * Math.min(L.v, R.v))) continue;
    let a = m, b = m; const lim = sm[m] + 0.25 * (Math.min(L.v, R.v) - sm[m]); while (a > L.i + 1 && sm[a - 1] <= lim) a--; while (b < R.i - 1 && sm[b + 1] <= lim) b++;
    lows.push({ ...box(a, b, m), depth: Math.min(L.v, R.v) - sm[m] });
  }
  out.lvn = lows.sort((x, y) => y.depth - x.depth).slice(0, most);
  const edges = [];
  for (let i = 1; i < n; i++) {
    const hiV = Math.max(raw[i - 1], raw[i]), loV = Math.min(raw[i - 1], raw[i]);
    if (hiV <= 0 || loV / hiV > 0.45 || hiV < mean * 0.6) continue;
    const p = at(i), up = raw[i] > raw[i - 1], strong = hiV >= mean && hv.some(h => p >= at(h.a) - rowT && p <= at(h.b + 1) + rowT);
    edges.push({ p: snap(p), up, strong, heavy: hiV, thin: loV, drop: 1 - loV / hiV });
    if (strong) { const s0 = up ? i : i - 1, dir = up ? 1 : -1; let e = s0; while (e + dir >= 0 && e + dir < n && raw[e + dir] >= 0.75 * raw[s0]) e += dir; if (e !== s0) out.shelf.push({ ...box(Math.min(s0, e), Math.max(s0, e), s0), up }); }
  }
  out.ledge = edges.sort((x, y) => (y.strong - x.strong) || (y.heavy * y.drop - x.heavy * x.drop)).slice(0, most * 2);   // the strong ones first, then the biggest falls
  out.shelf = out.shelf.filter((x, i, all) => all.findIndex(y => y.lo === x.lo && y.hi === x.hi) === i).slice(0, most);
  return out;
}
function vpNodes(P, step, o) {
  if ((o.nodeRules || "plan") === "plan") {
    const key = `plan|${o.nodeRowPts}|${o.nodeHvnPct}|${o.nodeMax}`; if (P.nodes?.key === key) return P.nodes;
    return (P.nodes = vpNodesPlan(P, o, key));
  }
  const F = NODE_FILTERS[o.nodeFilter] || { smooth: +o.nodeSmooth, prom: +o.nodeProm, gap: +o.nodeGap, depth: +o.nodeDepth, ledge: +o.nodeLedge, ledgeMass: +o.nodeLedgeMass };
  const key = `${step}|${o.nodeMax}|${F.smooth}|${F.prom}|${F.gap}|${F.depth}|${F.ledge}|${F.ledgeMass}|${o.nodeZoneMax}`; if (P.nodes?.key === key) return P.nodes;
  const lo = P.ps[0], n = Math.round((P.ps[P.ps.length - 1] - lo) / step) + 1, out = { key, hvn: [], lvn: [], ledge: [], shelf: [] }; P.nodes = out;
  if (!(n >= 5) || n > 200000) return out;
  const raw = new Float64Array(n); for (const p of P.ps) { const r = P.rows.get(p), i = Math.round((p - lo) / step); raw[i] += r[0] + r[1]; }
  const w = Math.round(n * Math.max(0, F.smooth) / 400), s = vpSmooth(raw, w);
  const top = s.reduce((a, b) => Math.max(a, b), 0), mean = s.reduce((a, b) => a + b, 0) / n, need = top * Math.max(0, F.prom) / 100, peaks = [];
  for (let i = 1; i < n - 1; i++) {
    if (!(s[i] > s[i - 1] && s[i] >= s[i + 1])) continue;
    let L = s[i], R = s[i]; for (let j = i - 1; j >= 0 && s[j] <= s[i]; j--) L = Math.min(L, s[j]); for (let j = i + 1; j < n && s[j] <= s[i]; j++) R = Math.min(R, s[j]);
    const prom = s[i] - Math.max(L, R); if (prom >= need && s[i] >= mean) peaks.push({ i, prom });
  }
  const gap = n * Math.max(0, F.gap) / 100, apart = []; for (const q of peaks.sort((a, b) => b.prom - a.prom)) if (!apart.some(x => Math.abs(x.i - q.i) < gap)) apart.push(q);   // the strongest first: a weaker one beside it goes
  const kept = apart.slice(0, +o.nodeMax + 1).sort((a, b) => a.i - b.i), tk = tickOf(), snap = v => Math.round(v / tk) * tk, pocI = Math.round((P.poc - lo) / step), near = Math.max(2, 2 * w, gap);   // smoothing moves a peak a little: the POC's own one is the one nearest it
  // a node's zone: as far as the volume stays past half way between the node and what bounds it
  const reachZ = Math.max(1, Math.round(n * Math.max(1, +o.nodeZoneMax || 5) / 200));   // and never taller than nodeZoneMax % of the profile, around the node
  const zone = (at, inside, stop0, stop1) => { let a = at, b = at; while (a > stop0 && at - a < reachZ && inside(s[a - 1])) a--; while (b < stop1 && b - at < reachZ && inside(s[b + 1])) b++; return { lo: snap(lo + a * step), hi: snap(lo + (b + 1) * step), p: snap(lo + at * step + step / 2) }; };
  const lows = []; for (let k = 0; k + 1 < kept.length; k++) { let m = kept[k].i; for (let j = kept[k].i; j <= kept[k + 1].i; j++) if (s[j] < s[m]) m = j; const low = Math.min(s[kept[k].i], s[kept[k + 1].i]); if (s[m] <= mean && s[m] <= low * (1 - Math.max(0, F.depth) / 100)) lows.push({ i: m, depth: low - s[m], a: kept[k].i, b: kept[k + 1].i }); }
  out.hvn = kept.filter(x => Math.abs(x.i - pocI) > near).slice(0, +o.nodeMax).map(x => { const k = kept.indexOf(x), half = s[x.i] - x.prom / 2; return zone(x.i, v => v >= half, k > 0 ? kept[k - 1].i : 0, k + 1 < kept.length ? kept[k + 1].i : n - 1); });
  out.lvn = lows.sort((a, b) => b.depth - a.depth).slice(0, +o.nodeMax).map(x => { const half = s[x.i] + x.depth / 2; return zone(x.i, v => v <= half, x.a, x.b); });
  // ledges: a high volume node dropping straight into a low volume one, the shelf on the edge of a distribution. There is no standard number for it, so three plain tests:
  // the distribution behind it holds enough of the volume (ledgeMass), the volume falls by enough of its own local level in a short way (ledge, over 1 % of the height), and that fall is not a ripple (10 % of the tallest row).
  const sharp = vpSmooth(raw, Math.round(w / 2)), reach = Math.max(1, Math.round(n * 0.01)), tall = sharp.reduce((a, b) => Math.max(a, b), 0), total = raw.reduce((a, b) => a + b, 0), peaksUp = [...apart].sort((a, b) => a.i - b.i), cuts = [0], cands = [];
  for (let k = 0; k + 1 < peaksUp.length; k++) { let m = peaksUp[k].i; for (let j = m; j <= peaksUp[k + 1].i; j++) if (s[j] < s[m]) m = j; cuts.push(m); }
  cuts.push(n - 1);
  peaksUp.forEach((pk, k) => {
    const a = cuts[k], b = cuts[k + 1]; let mass = 0; for (let j = a; j <= b; j++) mass += raw[j];
    if (mass < total * Math.max(0, F.ledgeMass) / 100) return;
    for (const [from, to] of [[a, pk.i], [pk.i, b]]) {   // each flank of the distribution: its steepest step
      let best = null;
      for (let i = from; i + reach <= to; i++) { const x = sharp[i], y = sharp[i + reach], heavy = Math.max(x, y), thin = Math.min(x, y); if (!best || heavy - thin > best.heavy - best.thin) best = { i: i + reach / 2, heavy, thin, up: y > x, mass: mass / total }; }
      if (best && best.heavy - best.thin >= tall * 0.1 && best.heavy >= mean && best.thin <= best.heavy * (1 - Math.max(0, F.ledge) / 100)) cands.push(best);
    }
  });
  const edgeGap = Math.max(reach * 2, gap / 2), steep = []; for (const e of cands.sort((a, b) => (b.heavy - b.thin) - (a.heavy - a.thin))) if (!steep.some(x => Math.abs(x.i - e.i) < edgeGap)) steep.push(e);
  out.ledge = steep.slice(0, +o.nodeMax).map(e => ({ p: snap(lo + (e.i + 0.5) * step), up: e.up, heavy: e.heavy, thin: e.thin, mass: e.mass }));   // up: the heavy side is above it
  return out;
}
function vpNodesDraw(ctx, bounding, yAxis, P, step, x0, x1, o) {   // over the profile, x0 its axis and x1 its far end
  if (!o.nodes || !P?.ps.length) return;
  const N = vpNodes(P, step, o), a = o.nodeExtend ? 0 : Math.min(x0, x1), b = o.nodeExtend ? bounding.width : Math.max(x0, x1), edge = Math.max(x0, x1);
  const scale = bounding.textScale ?? 1;
  ctx.save(); ctx.font = `600 ${10 * scale}px Inter, sans-serif`; ctx.setLineDash([]); ctx.lineWidth = 1; ctx.textAlign = "left";
  const label = (s, y, c, base) => {
    if (!o.nodeNum) return;
    ctx.fillStyle = c; ctx.textBaseline = base;
    // Cột profile có hệ tọa độ và vùng cắt riêng.
    if (!bounding.ctx && scale > 1) {
      ctx.textAlign = "right"; ctx.fillText(s, edge - 2, y, bounding.width - 4); ctx.textAlign = "left";
    } else if (!bounding.ctx || (bounding.latestX == null && !bounding.labelSlots)) {
      ctx.fillText(s, edge - ctx.measureText(s).width - 2, y);
    } else {
      ctx.textAlign = "right";
      drawStudyLabel(bounding, s, edge - 2, y, 10 * scale, edge, base === "bottom" ? y + 1 : y, 2);
      ctx.textAlign = "left";
    }
  };
  for (const [t, list, c] of [["Shelf", o.showShelf === false ? [] : N.shelf || [], o.shelfColor || "#b48cff"], ["HVN", o.showHvn === false ? [] : N.hvn, o.hvnColor], ["LVN", o.showLvn === false ? [] : N.lvn, o.lvnColor]]) for (const z of list) {
    if (o.nodeStyle === "line" && t !== "Shelf") { const y = Math.round(yAxis.convertToPixel(z.p)) + 0.5; if (y < 0 || y > bounding.height) continue; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(b, y); ctx.stroke(); label(`${t} ${px(z.p)}`, y - 1, c, "bottom"); continue; }
    const y0 = Math.round(yAxis.convertToPixel(z.hi)) + 0.5, y1 = Math.round(yAxis.convertToPixel(z.lo)) + 0.5; if (y1 < 0 || y0 > bounding.height) continue;
    const xa = Math.round(a) + 0.5, bh = Math.max(1, y1 - y0);   // a box: filled, and its four sides
    ctx.fillStyle = rgba(c, Math.max(0, Math.min(1, +o.nodeAlpha))); ctx.fillRect(xa, y0, b - xa, bh);
    ctx.strokeStyle = rgba(c, 0.85); ctx.strokeRect(xa, y0, b - xa, bh);
    const name = o.nodeNum ? `${t} ${px(z.lo)} – ${px(z.hi)}` : t; if (bh >= 14 * scale) label(name, (y0 + y1) / 2, c, "middle"); else label(name, y0 - 1, c, "bottom");
  }
  if (o.showLedge !== false) for (const e of N.ledge) {
    const y = Math.round(yAxis.convertToPixel(e.p)) + 0.5; if (y < 0 || y > bounding.height) continue;
    ctx.strokeStyle = o.ledgeColor; ctx.lineWidth = e.strong ? 2 : 1.5; ctx.setLineDash(e.strong ? [] : [6, 3]); ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(b, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
    // always named, on a dark plate: the word says what the line is, price or no price, over the bars or the candles
    const text = `Ledge${e.strong ? "*" : ""}${o.nodeNum ? " " + px(e.p) : ""} ${e.up ? "▲" : "▼"}`;
    const fit = !bounding.ctx && scale > 1, pad = 3 * scale, height = 14 * scale;
    const measured = ctx.measureText(text).width, tw = fit ? Math.min(measured, bounding.width - 2 * pad - 2) : measured;
    const tx = edge - tw - pad - 1, ty = y + 2 + 15 * scale > bounding.height ? y - 2 - height : y + 2;
    bounding.labelSlots?.reserve(tx - pad, tx + tw + pad, ty, ty + height);
    ctx.fillStyle = "rgba(10,10,14,.78)"; ctx.fillRect(tx - pad, ty, tw + 2 * pad, height);
    ctx.fillStyle = o.ledgeColor; ctx.textBaseline = "middle";
    if (fit) ctx.fillText(text, tx, ty + 7.5 * scale, tw); else ctx.fillText(text, tx, ty + 7.5 * scale);
  }
  ctx.restore();
}
function vpLine(ctx, bounding, yAxis, p, colour, width, dash, x0, x1, text, o, place = "left", anchor = place === "right" ? x1 : x0) {
  const y = Math.round(yAxis.convertToPixel(p)) + 0.5; if (y < 0 || y > bounding.height) return;
  ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  if (o.labels && text) {
    const size = o.labelSize * (bounding.textScale ?? 1);
    ctx.fillStyle = colour; ctx.font = `${size}px ${FONT}`; ctx.textBaseline = "bottom"; ctx.textAlign = place === "right" ? "right" : "left";
    drawStudyLabel(bounding, text, anchor + (place === "right" ? -4 : 4), y - 2, size, anchor, y);
  }
}
function feDraw(ctx, bounding, xAxis, yAxis, barSpace, l, g, o, colour, W) {
  const scale = bounding.textScale ?? 1;
  const xs = xAxis.convertToPixel(g.i0) - barSpace.bar / 2, xe = xAxis.convertToPixel(g.i1) + barSpace.bar / 2;
  if (xe < 0 || xs > W) return;
  const xa = Math.max(0, xs), span = Math.max(8, Math.min(W, xe) - xa);
  const room = Math.max(6, Math.min(span * o.widthPct / 100, o.anchorLeft ? W * o.anchorMaxPct / 100 : Infinity));
  const ax = o.anchorLeft ? xa : Math.min(W, xe), dir = o.anchorLeft ? 1 : -1, p0 = dir > 0 ? ax : ax - room, p1 = dir > 0 ? ax + room : ax;
  const atX = i => i == null ? W : Math.min(W, xAxis.convertToPixel(i));
  const ext = (mode, touch) => mode === "none" ? [p0, p1] : mode === "range" ? [xa, Math.min(W, xe)] : mode === "chart" ? [xa, W] : [xa, g.live ? W : atX(touch)];   // "touch": until price comes back
  // LVN zones (behind the bars)
  if (o.lvnOn) for (const z of g.lvns) {
    const y0 = yAxis.convertToPixel(z.hi), y1 = yAxis.convertToPixel(z.lo); if (y1 < 0 || y0 > bounding.height) continue;
    const [x0, x1] = ext(o.lvnExt, z.touch); ctx.fillStyle = rgba(o.lvnColor, o.lvnAlpha); ctx.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
  }
  const opac = o.opacity / 100;
  const L = vpDraw(ctx, bounding, yAxis, g.P, g.step, ax, room, dir, {
    style: o.mode, vaColor: o.vaColors ? o.vaIn : colour, outColor: o.vaColors ? o.vaOut : colour, vaAlpha: opac, outAlpha: opac * (o.vaColors ? o.outAlpha : o.showVa ? 0.6 : 1),
    buyColor: o.askColor, sellColor: o.bidColor, gradient: o.gradient, outline: o.outline, outlineColor: o.outlineColor, deltaText: false, pocBar: false, nodes: false, labelSize: 10, gk: `${o.gk}:${g.i0}` });
  if (o.rowVals) {   // the volume of each row beside it, where rows are tall enough to read
    const h = Math.abs(yAxis.convertToPixel(g.P.poc) - yAxis.convertToPixel(g.P.poc + g.step));
    if (h >= 9 * scale) {
      ctx.font = `${Math.min(11 * scale, h - scale)}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = dir > 0 ? "left" : "right"; ctx.fillStyle = rgba("#d8dce6", 0.85);
      for (const p of g.P.ps) { const y = yAxis.convertToPixel(p + g.step / 2); if (y < 0 || y > bounding.height) continue; const r = g.P.rows.get(p), v = r[0] + r[1]; ctx.fillText(fmtV(v), ax + dir * (v / g.P.max * room + 3), y); }
    }
  }
  // ledges: a line at the edge of the shelf, a thin band into it, the strong ones solid
  if (o.ledgeOn) for (const Lg of g.ledges) {
    if (o.ledgeStrongOnly && !Lg.strong) continue;
    if (o.ledgeClosedOnly && g.live) continue;
    const y = Math.round(yAxis.convertToPixel(Lg.p)) + 0.5; if (y < 0 || y > bounding.height) continue;
    const [x0, x1] = ext(o.ledgeExt, Lg.touch), c = Lg.strong ? o.ledgeStrong : o.ledgeColor, a = Lg.strong ? o.ledgeStrongAlpha : o.ledgeAlpha;
    const band = Math.abs(yAxis.convertToPixel(Lg.p) - yAxis.convertToPixel(Lg.p + g.step * o.ledgeBand));
    ctx.fillStyle = rgba(c, a * 0.45); ctx.fillRect(x0, Lg.top ? y : y - band, x1 - x0, band);   // the band lies on the shelf side
    ctx.strokeStyle = rgba(c, Math.min(1, a + 0.35)); ctx.lineWidth = 1; ctx.setLineDash(vpDash(Lg.strong ? o.ledgeStrongStyle : o.ledgeStyle));
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
  }
  const lo = { labels: o.labels, labelSize: 10 };
  const start = mode => {
    if (bounding.latestX == null) return undefined;
    if (mode !== "none" || dir > 0) return xs;
    return xe - Math.max(6, Math.max(8, xe - xs) * o.widthPct / 100);
  };
  if (o.showVa && o.vaLines) for (const [p, t] of [[L.vah, "VAH"], [L.val, "VAL"]]) { const [x0, x1] = ext(o.vaExt, null); vpLine(ctx, bounding, yAxis, p, rgba(o.vaIn, 0.9), 1, [4, 3], x0, x1, o.pocLabel ? `${t} ${px(p)}` : "", lo, "left", start(o.vaExt)); }
  if (o.poc) { const [x0, x1] = ext(o.pocExt, g.pocTouch); vpLine(ctx, bounding, yAxis, L.poc, o.pocColor, o.pocWidth, [], x0, x1, o.pocLabel ? `POC ${px(L.poc)}` : "", lo, "left", start(o.pocExt)); }
  if (g.live && o.devInfo !== "off") {   // the running profile's numbers, over its top
    const yTop = yAxis.convertToPixel(g.P.ps[g.P.ps.length - 1] + g.step) - 6, d = g.delta;
    const txt = o.devInfo === "delta" ? `Δ ${d >= 0 ? "+" : "−"}${fmtV(Math.abs(d))}` : `Vol ${fmtV(g.P.tot)} · Δ ${d >= 0 ? "+" : "−"}${fmtV(Math.abs(d))} · POC ${px(L.poc)}`;
    ctx.font = `600 ${11 * scale}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.fillStyle = d >= 0 ? o.askColor : o.bidColor;
    drawStudyLabel(bounding, txt, xs + 2, yTop, 11 * scale, xs, yTop + 6);
  }
}

 return function paint(c){
 const ctx=c.ctx, bounding=c, W=c.width, barSpace={bar:c.barSpacing}, scale=c.textScale??1;
 const hi=l.length-1; if(hi<0 || !W || !c.height) return;
 const xAxis={convertToPixel(i){const j=Math.max(0,Math.min(i,hi)); return (c.x(l[j].timestamp/1000) ?? ((j-from)*c.barSpacing)) + (i-j)*c.barSpacing;}}, yAxis={convertToPixel(p){return c.y(p) ?? NaN;}};
 const from=Math.max(0,idxOf(l,c.visibleFrom*1000)), to=Math.min(hi+1,idxOf(l,c.visibleTo*1000)+1);
 if(to<=from)return;
 const visibleRange={from,to};
 const sourceLabel = text => { if(!text)return;ctx.save();ctx.font=`${11*scale}px sans-serif`;ctx.textBaseline='bottom';ctx.textAlign='left';ctx.fillStyle=c.light?'#404554':'#bec4d0';ctx.fillText(text,8,c.height-6);ctx.restore(); };
 if(id==='TV_HVN'){
 const o=options, nodes=prepared, half=tick*Math.max(1,o.bin)/2;
    ctx.font = `${10 * scale}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    for (const n of nodes) {
      const y0 = yAxis.convertToPixel(n.p + half * o.band), y1 = yAxis.convertToPixel(n.p - half * o.band);
      if (y1 < 0 || y0 > bounding.height) continue;
      const c = n.hvn ? o.hvnColor : o.lvnColor;
      ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(0, Math.min(y0, y1), bounding.width, Math.max(1, Math.abs(y1 - y0)));
      if (o.labels) {
        const x = bounding.latestX ?? 0, y = Math.min(y0, y1);
        ctx.fillStyle = rgba(c, 0.95); drawStudyLabel(bounding, `${n.hvn ? "HVN" : "LVN"} ${px(n.p)}`, x + 4, y - 1, 10 * scale, x, y);
      }
    }
return; }
 if(id==='TV_TPO'){
 const o=options,kLineDataList=l;const ref=data.lastClose; const tp=Math.max(.01,Math.abs(yAxis.convertToPixel(ref)-yAxis.convertToPixel(ref+tick*100))/100);
    const rowT = o.rowTicks > 0 ? o.rowTicks : Math.max(1, Math.ceil(11 / tp)), step = rowT * tick, rh = tp * rowT;
    const first = kLineDataList[Math.max(0, visibleRange.from)], lastV = kLineDataList[Math.min(kLineDataList.length - 1, visibleRange.to - 1)];
    // Giữ nguyên bước giá: chữ TPO chỉ được lớn tới chiều cao hàng hiện tại.
    const letters = o.mode === "letters" && rh >= 7 * Math.min(1, scale);
    const baseSize = Math.min(11, Math.max(7, rh - 2)), fs = letters ? Math.min(rh, baseSize * scale) : baseSize * scale;
    const cw = Math.max(3, o.charW) * (letters ? fs / baseSize : 1);
    ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.font = `600 ${fs}px ${FONT}`;
    for (const s of (prepared ?? math.tpoSessions(o,step))) {
      if (s.end * 1000 < first.timestamp || s.start * 1000 > lastV.timestamp + 86400000) continue;
      let i = idxOf(kLineDataList, s.start * 1000); if (i < 0 || kLineDataList[i].timestamp < s.start * 1000) i++;
      if (i >= kLineDataList.length) continue;
      // placement: from the session's start growing right, or from its end growing left (to face a profile on the left)
      const right = o.side === "right", iE = Math.min(kLineDataList.length - 1, idxOf(kLineDataList, s.end * 1000)), xR = xAxis.convertToPixel(iE) + barSpace.bar / 2;
      const x0 = right ? xR : xAxis.convertToPixel(i) - barSpace.bar / 2, y = j => yAxis.convertToPixel((j + 0.5) * step), sg = right ? -1 : 1;
      const maxC = Math.max(...s.cnt), single = new Set();
      s.idx.forEach((j, n) => { if (s.cnt[n] === 1 && n > 0 && n < s.idx.length - 1) single.add(j); });
      s.idx.forEach((j, n) => {
        const yy = y(j); if (yy < -rh || yy > bounding.height + rh) return;
        const inVa = j >= s.val && j <= s.vah, ps = [...s.rows.get(j)].sort((a, b) => a - b);
        ps.forEach((p, k) => {
          const x = right ? x0 - (k + 1) * cw : x0 + k * cw, c = j === s.poc && o.poc ? o.pocColor : o.color, a = inVa ? 0.85 : 0.45;
          if (letters) { ctx.fillStyle = rgba(c, a); ctx.fillText(TPO_LETTERS[p % TPO_LETTERS.length], x, yy); }
          else { ctx.fillStyle = rgba(c, a * 0.8); ctx.fillRect(x, yy - rh / 2 + 0.5, cw - 1, Math.max(1, rh - 1)); }
        });
        if (o.singles && single.has(j)) { ctx.fillStyle = rgba(COL.amber, 0.8); ctx.fillRect(right ? x0 + 4 : x0 - 7, yy - rh / 2, 3, rh); }
      });
      const wEnd = x0 + sg * (maxC * cw + 14), mk = d => x0 - sg * d;   // the side markers (VA, IB) sit just outside the letters' start
      if (o.poc) { const yy = y(s.poc); ctx.strokeStyle = o.pocColor; ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(o.extendPoc ? (right ? 0 : bounding.width) : wEnd, yy); ctx.stroke(); }
      if (o.va) { ctx.strokeStyle = rgba(o.vaColor, 0.9); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(mk(3), yAxis.convertToPixel((s.vah + 1) * step)); ctx.lineTo(mk(3), yAxis.convertToPixel(s.val * step)); ctx.stroke(); ctx.lineWidth = 1; }
      if (o.ib && s.ib) { ctx.strokeStyle = COL.amber; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(mk(11), yAxis.convertToPixel(s.ib[0])); ctx.lineTo(mk(11), yAxis.convertToPixel(s.ib[1])); ctx.stroke(); ctx.lineWidth = 1; }
      if (o.open) {
        const yy = yAxis.convertToPixel(s.open);
        ctx.fillStyle = o.textColor; ctx.textAlign = right ? "right" : "left";
        ctx.font = `600 ${baseSize * scale}px ${FONT}`; ctx.fillText(right ? "O ▸" : "◂ O", wEnd + sg * -10, yy);
        ctx.font = `600 ${fs}px ${FONT}`; ctx.textAlign = "left";
      }
      if (o.labels) {
        const top = yAxis.convertToPixel((s.idx[s.idx.length - 1] + 1) * step);
        ctx.fillStyle = o.textColor; ctx.font = `${10 * scale}px ${FONT}`; ctx.textAlign = right ? "right" : "left";
        drawStudyLabel(c, `POC ${px((s.poc + 0.5) * step)}  VA ${px(s.val * step)}–${px((s.vah + 1) * step)}`, x0, top - 8 * scale, 10 * scale, x0, top);
        ctx.textAlign = "left"; ctx.font = `600 ${fs}px ${FONT}`;
      }
    }
return; }
 if(PANELS[id]){
 const [,kind,name]=PANELS[id], o=options, auto=o.rowMode==='auto', step=auto?tick:tick*Math.max(1,o.rowTicks), w=Math.max(40,+o.width),h=c.height;
 const memo=prepared ?? math.panelProfile(id,o,l,step,visibleRange),P=memo.P;
 const gap=c.reserveGutter(o.side,w+2), left=o.side==='left'?gap:c.width-w-gap;
 if(!P)return;const g=ctx;g.save();g.translate(left,0);g.beginPath();g.rect(0,0,w,h);g.clip();
 if(o.bgMode!=='none'){g.fillStyle=o.bgMode==='custom'?o.bgColor:c.backgroundColor??(c.light?'#fdfdfd':'#161616');g.fillRect(0,0,w,h);}
  const lastC = data.lastClose, pxTick = Math.abs(yAxis.convertToPixel(lastC) - yAxis.convertToPixel(lastC + tick * 1000)) / 1000 || 0.01;   // over a long way: pixels come rounded
  // the row: fixed in ticks, or (auto) the first round number of ticks at least 3 px tall at this zoom
  const bin = auto ? tick * (PANEL_ROUND.find(m => m * pxTick >= 3 && m * tick >= memo.dataStep) ?? PANEL_ROUND.at(-1)) : memo.dataStep, rowPx = bin / tick * pxTick; memo.bin = bin;
  const rows = new Map(); for (const p of P.ps) { const k = Math.floor(p / bin + 1e-9) * bin, r = rows.get(k) || [0, 0], x = P.rows.get(p); r[0] += x[0]; r[1] += x[1]; rows.set(k, r); }
  let max = 1; for (const [, r] of rows) max = Math.max(max, kind === "vp" ? r[0] + r[1] : Math.abs(r[1] - r[0]));
  const room = w - 4, grow = o.side === "left" ? 1 : -1, x0 = o.side === "left" ? 2 : w - 2;   // from the outer edge in, like a profile on the wall
  let pocK = null, pocV = -1; for (const [k, r] of rows) if (r[0] + r[1] > pocV) { pocV = r[0] + r[1]; pocK = k; }   // the largest row as drawn
  const big = rowPx >= 10 * scale, rowFont = `${9 * scale}px Inter, sans-serif`;
  g.font = rowFont; g.textBaseline = "middle";
  for (const [k, r] of rows) {
    const yA = yAxis.convertToPixel(k), yB = yAxis.convertToPixel(k + bin), top = Math.min(yA, yB), ht = Math.max(1, Math.abs(yA - yB) - (rowPx > 3 ? 1 : 0));
    if (top + ht < 0 || top > h) continue;
    const v = kind === "vp" ? r[0] + r[1] : r[1] - r[0], len = Math.abs(v) / max * room; if (len < 0.3) continue;
    const isPoc = near0(k - pocK, bin), inVa = k + bin > P.val + 1e-9 && k <= P.vah + 1e-9;
    g.fillStyle = kind === "vp" ? (isPoc ? o.pocColor : inVa ? o.vaColor : o.outColor) : (v >= 0 ? o.posColor : o.negColor);
    g.fillRect(grow > 0 ? x0 : x0 - len, top, len, ht);
    if (kind === "dp" && isPoc) { g.strokeStyle = o.pocColor; g.strokeRect(grow > 0 ? x0 + 0.5 : x0 - len + 0.5, top + 0.5, Math.max(1, len - 1), Math.max(1, ht - 1)); }
    if (o.values && big) {
      g.fillStyle = "#e6e8ee"; g.textAlign = grow > 0 ? "left" : "right";
      if (scale > 1) g.fillText(panelFmt(v), x0 + grow * 2, top + ht / 2, w - 8);
      else g.fillText(panelFmt(v), x0 + grow * 2, top + ht / 2);
    }
  }
  if (o.vaLines) {   // the value area's edges: in the column, with their price, and on across the chart if asked
    const dash = vpDash(o.vaLineStyle), lw = Math.max(1, +o.vaLineWidth || 1);
    for (const [t, price] of [["VAH", P.vah + memo.dataStep], ["VAL", P.val]]) {
      const y = Math.round(yAxis.convertToPixel(price)) + 0.5; if (y < 0 || y > h) continue;
      g.strokeStyle = o.vaLineColor; g.lineWidth = lw; g.setLineDash(dash); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]); g.lineWidth = 1;
      if (o.vaNum) {
        g.font = `600 ${10 * scale}px Inter, sans-serif`; g.textBaseline = t === "VAH" ? "bottom" : "top"; g.textAlign = o.side === "left" ? "right" : "left"; g.fillStyle = o.vaLineColor;
        const text = `${t} ${px(price)}`, tx = o.side === "left" ? w - 3 : 3, ty = t === "VAH" ? y - 2 : y + 2;
        if (scale > 1) g.fillText(text, tx, ty, w - 6); else g.fillText(text, tx, ty);
        g.textBaseline = "middle"; g.font = rowFont;
      }
    }
  }
  if (o.nodes) {
    vpNodesDraw(g, { width: w, height: h, textScale: scale }, yAxis, P, memo.dataStep, 0, w, { ...o, nodeExtend: false });
  }
  // The native column draws its caption after restoring its private canvas state.
  g.font = `${10 * scale}px sans-serif`; g.textBaseline = 'alphabetic';
  g.fillStyle = "rgba(160,165,175,.8)"; g.textAlign = grow > 0 ? "left" : "right";
  const caption = `${name} · ${+(bin / tick).toFixed(2)}t${auto ? " auto" : ""}`, tx = grow > 0 ? 3 : w - 3;
  if (scale > 1) g.fillText(caption, tx, 8 * scale, w - 6); else g.fillText(caption, tx, 8 * scale);
 g.restore();
 if(o.vaLines && o.vaOnChart){ctx.save();ctx.strokeStyle=o.vaLineColor;ctx.lineWidth=Math.max(1,+o.vaLineWidth||1);ctx.setLineDash(vpDash(o.vaLineStyle));for(const p of [P.vah+memo.dataStep,P.val]){const y=Math.round(yAxis.convertToPixel(p))+.5;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke();}ctx.restore();}
 if(o.nodes && o.nodeExtend)vpNodesDraw(ctx,bounding,yAxis,P,memo.dataStep,0,W,{...o,nodeNum:false});
 if(o.period==='visible')sourceLabel(coverageText(memo.coverage));
 return; }
 if(id.startsWith('TV_FE_')){const o={...options,gk:id}, swing=id==='TV_FE_SWING', shown=prepared;
 for(const s of shown){const g=s.profile;if(!g)continue;
        if (s.i0 > visibleRange.to + 1) continue;
        const colour = swing ? (s.live ? o.devColor : s.dir > 0 ? o.upColor : o.downColor) : o.profColor;
        feDraw(ctx, bounding, xAxis, yAxis, barSpace, l, g, o, colour, W);
      }
      if (swing && o.zigzag) {   // the pivots joined up
        ctx.strokeStyle = rgba(o.devColor, 0.7); ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath(); let on = false;
        for (const s of shown) { const k = l[s.i1], y = yAxis.convertToPixel(s.dir > 0 ? k.high : k.low), x = xAxis.convertToPixel(s.i1); on ? ctx.lineTo(x, y) : ctx.moveTo(x, y); on = true; }
        ctx.stroke(); ctx.setLineDash([]);
      }
return; }
 const {o,step,rth,grouped}=sessionOptions(options,tick,sess,id),M={sessions:prepared.groups};
    const tagAll = o.tag ? o.tag + " " : "";   // the label prefix (RTH, Globex…)
    if (!l.length) return false;
    const labelRight = o.labelSide === "right";
    // Chỉ giới hạn phần histogram đang thấy; nhãn bám theo mốc thời gian thật của đường giá.
    const lines = (L, xFrom, xTo, start, end) => {
      const anchor = extend => labelRight ? (extend && o.range !== "visible" ? c.latestX : end) : start;
      const extended = o.pocExtend === "chart" || o.pocExtend === "right";
      if (o.poc) vpLine(ctx, bounding, yAxis, L.poc, o.pocColor, o.pocWidth, vpDash(o.pocStyle), xFrom, extended ? W : xTo, `${tagAll}POC ${px(L.poc)}`, o, o.labelSide, anchor(extended));
      if (o.showVa) for (const [p, t] of [[L.vah, "VAH"], [L.val, "VAL"]]) vpLine(ctx, bounding, yAxis, p, o.vaLineColor, 1, vpDash(o.vaStyle), xFrom, o.vaExtend ? W : xTo, `${tagAll}${t} ${px(p)}`, o, o.labelSide, anchor(o.vaExtend));
    };
    if (grouped) {   // one per period, at its own start; the profile takes `width` % of the period's width
      for (const g of M.sessions.slice(-o.sessionsMax)) {
        if (!g.P || g.i1 < visibleRange.from - 1 || g.i0 > visibleRange.to + 1) continue;
        const xs = xAxis.convertToPixel(g.i0) - barSpace.bar / 2, xb = xAxis.convertToPixel(g.i1) + barSpace.bar / 2, xa = Math.max(0, xs), room = Math.max(20, (xb - xa) * o.width / 100);   // of the part on screen   // a session that started off screen keeps its profile at the left edge
        if (o.sessionBox) { ctx.strokeStyle = rgba(o.outColor, 0.35); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(Math.round(xa) + 0.5, 0); ctx.lineTo(Math.round(xa) + 0.5, bounding.height); ctx.stroke(); ctx.setLineDash([]); }
        // on the right: grows left from the period's end (the last N days one: from the right edge, like the session profile)
        const rightSide = o.side === "right", last = g === M.sessions[M.sessions.length - 1], ax = rightSide ? (o.range === "ndays" || last ? W : Math.min(W, xb)) : xa;
        const pw = rightSide && (o.range === "ndays" || last) ? W * o.width / 100 : room;   // the profile's own width
        o.nodeSpan = [xs, xb];
        const L = vpDraw(ctx, bounding, yAxis, g.P, g.step, ax, pw, rightSide ? -1 : 1, o);
        // POC: as wide as the profile (Extend POC: no), else on to the right edge (a naked one: until price trades back to it)
        const tag = tagAll + (o.range === "ndays" ? o.nDays + "D " : o.range === "week" ? "Week " : o.range === "month" ? "Month " : ""), p0 = rightSide ? ax - pw : ax, p1 = rightSide ? ax : ax + pw;
        const projectedWidth = rightSide && (o.range === "ndays" || last) ? pw : Math.max(20, (xb - xs) * o.width / 100);
        const profileAnchor = rightSide ? xb - (labelRight ? 0 : projectedWidth) : xs + (labelRight ? projectedWidth : 0);
        if (o.poc) {
          const local = o.pocExtend === "profile", touched = o.naked && g.touch != null;
          const end = local ? p1 : touched ? xAxis.convertToPixel(g.touch) : W;
          const anchor = local ? profileAnchor : labelRight ? (touched ? end : c.latestX) : xs;
          vpLine(ctx, bounding, yAxis, L.poc, o.pocColor, o.pocWidth, vpDash(o.pocStyle), local ? p0 : xa, end, `${tag}POC ${px(L.poc)}`, o, o.labelSide, c.latestX == null ? undefined : anchor);
        }
        // VAH / VAL: across the period with "across the chart" on, else only as wide as the profile
        const vaAnchor = o.vaExtend ? (labelRight ? xb : xs) : profileAnchor;
        if (o.showVa) for (const [p, t] of [[L.vah, "VAH"], [L.val, "VAL"]]) vpLine(ctx, bounding, yAxis, p, o.vaLineColor, 1, vpDash(o.vaStyle), o.vaExtend ? xa : p0, o.vaExtend ? xb : p1, `${tag}${t} ${px(p)}`, o, o.labelSide, c.latestX == null ? undefined : vaAnchor);
        if (o.dpoc) vpDevLine(ctx, xAxis, yAxis, g.dev, o.dpocColor, o.dpocWidth, visibleRange.from, visibleRange.to);
      }
      return false;
    }
    let P, g = M.sessions[M.sessions.length - 1], x0 = 0, x1 = W;
    if (o.range === "visible") {P=visibleProfile(from,to,step,rth,o.vaPct);sourceLabel(coverageText(math.coverage()));}
    else {
      // the session on screen (the one of the last bar in view), drawn from its own start: scrolled back to last night, last
      // night's profile; the latest session from the server (every print), an older one from its bars
      let iv = Math.min(l.length, visibleRange.to) - 1; while (iv > 0 && xAxis.convertToPixel(iv) > W - 2) iv--;   // the last bar really on screen (not one half past the edge)
      const on = M.sessions.find(x => x.i0 <= iv && x.i1 >= iv) || [...M.sessions].reverse().find(x => x.i1 <= iv);
      if (!on) return false;
      g = on;
      if (on === M.sessions[M.sessions.length - 1] && !on.merged && prepared.snapshot) P = prepared.snapshot;
      else if (on === M.sessions[M.sessions.length - 1] && !on.merged && prepared.reconstructed) { P = prepared.reconstructed; sourceLabel(prepared.source); }
      else { P = on.P; sourceLabel('From loaded session bars · ' + coverageText(on.coverage)); }
      x0 = Math.max(0, xAxis.convertToPixel(on.i0) - barSpace.bar / 2); x1 = Math.min(W, xAxis.convertToPixel(on.i1) + barSpace.bar / 2);
      if (x0 >= W) return false;
    }
    if (!P) return false;
    const room = (o.range === "visible" ? W : Math.max(W * 0.12, Math.min(W, x1 - x0))) * o.width / 100, right = o.side === "right";   // a share of the session's width on screen
    const axis = right ? x1 : x0;
    o.nodeSpan = o.range === "visible" ? [x0, x1] : [xAxis.convertToPixel(g.i0) - barSpace.bar / 2, xAxis.convertToPixel(g.i1) + barSpace.bar / 2];
    const L = vpDraw(ctx, bounding, yAxis, P, step, axis, room, right ? -1 : 1, o);
    const projected = c.latestX != null && o.range !== "visible";
    const projectedWidth = Math.max(W * 0.12, Math.min(W, o.nodeSpan[1] - o.nodeSpan[0])) * o.width / 100;
    const start = projected ? (right && o.pocExtend !== "chart" ? o.nodeSpan[1] - projectedWidth : o.nodeSpan[0]) : undefined;
    const end = projected ? (right ? o.nodeSpan[1] : o.nodeSpan[0] + projectedWidth) : undefined;
    lines(L, right && o.pocExtend !== "chart" ? x1 - room : x0, right ? x1 : x0 + room, start, end);
    if (o.dpoc && g && o.range === "session") vpDevLine(ctx, xAxis, yAxis, g.dev, o.dpocColor, o.dpocWidth, visibleRange.from, visibleRange.to);

 };
}
