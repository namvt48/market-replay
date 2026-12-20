// Offline port of named chart functions only. No page runtime, transport, timers or storage.
import { drawStudyLabel } from '../study-text'
import { px, rgba, tagLabel } from './drawing-math.js'
export function ivPainters({optsOf,tickOf,TOP_TAGS,ivwEtf,ivwOf,eodOf,ivwRatio,smileOf,smileRefOf,nyOffset,stripW,noteFor,wallLegend}) {
function wallTags(bounding, tags, end, fg) {
  if (!tags.length) return;
  TOP_TAGS.push(() => {
    let prev = -1e9;
    for (const g of tags.sort((a, b) => a.y - b.y)) {
      const y = bounding.canvas.labelSlots ? g.y : Math.max(g.y, prev + 18 * bounding.scale);
      prev = y;
      const alpha = g.fade === undefined ? 0.95 : 0.9 * g.fade + 0.1;
      tagLabel(stripW(), bounding, y, g.t, rgba(g.c, alpha), fg, end - 2);
    }
  });
}
const wkPrev = ds => { const d = new Date(ds + "T12:00Z"); do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6); return d.toISOString().slice(0, 10); };
const EODS = new Map();
const eodSrc = t => {   // the close whose walls rule bar t (cached per NY day and side of 16:00 — no Intl call per bar)
  const l = t + nyOffset(t), day = Math.floor(l / 86400), after = (l % 86400) >= 57600, k = day * 2 + after;
  let v = EODS.get(k); if (v) return v;
  const ds = new Date(day * 86400000).toISOString().slice(0, 10), wd = new Date(day * 86400000).getUTCDay();
  v = wd === 0 || wd === 6 || !after ? wkPrev(ds) : ds; EODS.set(k, v); return v;
};
function ivwPaint(ctx, bounding, Y, d, o, x0, x1, fill, tags, P) {
  const drawLines = x0 !== null;
  const sets = [[+o.expiry, 1]].concat(o.second ? [[+o.expiry2, 0.55]] : []);
  sets.forEach(([ei, fade], n) => {
    const e = d.exps[Math.min(ei, d.exps.length - 1)]; if (!e) return; const w = e.walls;
    if (n === 0 && fill) {   // the ±1σ band, then 1σ → 2σ on each side
      const y1 = Y(w["1"]), y_1 = Y(w["-1"]), y2 = Y(w["2"]), y_2 = Y(w["-2"]);
      ctx.fillStyle = rgba(o.c1, o.alpha1); ctx.fillRect(x0, y1, x1 - x0, y_1 - y1);
      ctx.fillStyle = rgba(o.c2, o.alpha2); ctx.fillRect(x0, y2, x1 - x0, y1 - y2); ctx.fillRect(x0, y_1, x1 - x0, y_2 - y_1);
    }
    for (const z of ["2", "1", "-1", "-2"]) {
      const two = z.includes("2"), col = two ? o.c2 : o.c1, y = Math.round(Y(w[z])) + 0.5; if (y < -2 || y > bounding.height + 2) continue;
      if (drawLines) {
        ctx.strokeStyle = rgba(col, fade * 0.9); ctx.lineWidth = o.width; ctx.setLineDash(two ? [6, 4] : n ? [2, 3] : []);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      }
      if (tags) tags.push({ y, t: `${+z > 0 ? "+" : "−"}${Math.abs(+z)}σ ${e.exp.slice(5)} · ${px(P(w[z]))}`, c: col, fade });
    }
  });
  if (drawLines) { ctx.setLineDash([]); ctx.lineWidth = 1; }
}
const atrSess = t => { const l = (t + nyOffset(t)) % 86400; return l >= 34200 && l < 57600; };   // 09:30–16:00 NY
// Chỉ lưu chỉ số nến theo payload, không lưu tọa độ hay canvas của lần vẽ trước.
let lastRTH;
function finalZone(L, o, etf, last) {
  const b = o.rthOnly ? (lastRTH ??= L.findLastIndex(k => atrSess(k.timestamp / 1000))) : L.length - 1;
  if (last?.b === b) return last;
  if (b < 0) return null;
  const d = eodOf(etf, eodSrc(L[b].timestamp / 1000));
  const e = d?.exps[0], r = d && ivwRatio(d);
  return e && r ? { b, z: atrZones(d, e, r, o.useHV ? d.hv20 : null) } : null;
}
const fridayOnOrBefore = ds => { const d = new Date(ds + "T12:00Z"); while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const addDays = (ds, n) => { const d = new Date(ds + "T12:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function atrZones(d, e, r, hv) {   // future prices of one expiry's zones: {up:[lo,hi], dn:[lo,hi], iv:{up,dn}}
  const S = d.spot, T = Math.max(e.dte, 1) / 365, P = k => k * r, minW = S * r * 0.0008;
  const uIV = P(e.walls["1"]), dIV = P(e.walls["-1"]);
  const uHV = hv ? P(S * Math.exp(hv * Math.sqrt(T))) : null, dHV = hv ? P(S * Math.exp(-hv * Math.sqrt(T))) : null;
  const band = (a, b) => (b == null || Math.abs(a - b) < minW) ? [a - minW / 2, a + minW / 2] : [Math.min(a, b), Math.max(a, b)];
  return { up: band(uIV, uHV), dn: band(dIV, dHV), iv: { up: uIV, dn: dIV } };
}
function smileYears(d, e) {   // time to that expiry's 16:00 New York close, in years (0DTE: the minutes left today, 10 at least)
  const [h, m] = String(d.ts || "16:00").split(":").map(Number), left = Math.max(10, (e.dte * 1440) + 960 - (h * 60 + m));
  return left / 525600;
}
const ivwRatioSm = ivwRatio;
const smPath = (ctx, xs, ys) => { ctx.beginPath(); xs.forEach((x, i) => i ? ctx.lineTo(x, ys[i]) : ctx.moveTo(x, ys[i])); };
function smilePoly(pts, S, deg = 4) {
  const n = pts.length; if (n < deg + 2) return null;
  const xs = pts.map(p => Math.log(p[0] / S)), sc = Math.max(1e-6, ...xs.map(Math.abs)), u = xs.map(x => x / sc), y = pts.map(p => p[1]);
  let w = new Array(n).fill(1), c = null;
  for (let it = 0; it < 5; it++) {
    const m = deg + 1, A = Array.from({ length: m }, () => new Array(m + 1).fill(0));
    for (let i = 0; i < n; i++) { const pw = [1]; for (let j = 1; j < m; j++) pw.push(pw[j - 1] * u[i]); for (let r = 0; r < m; r++) { for (let q = 0; q < m; q++) A[r][q] += w[i] * pw[r] * pw[q]; A[r][m] += w[i] * pw[r] * y[i]; } }
    for (let r = 0; r < m; r++) {   // Gaussian elimination with partial pivoting
      let p = r; for (let q = r + 1; q < m; q++) if (Math.abs(A[q][r]) > Math.abs(A[p][r])) p = q; [A[r], A[p]] = [A[p], A[r]];
      if (Math.abs(A[r][r]) < 1e-12) return null;
      for (let q = r + 1; q < m; q++) { const f = A[q][r] / A[r][r]; for (let k = r; k <= m; k++) A[q][k] -= f * A[r][k]; }
    }
    c = new Array(m).fill(0); for (let r = m - 1; r >= 0; r--) { let s = A[r][m]; for (let k = r + 1; k < m; k++) s -= A[r][k] * c[k]; c[r] = s / A[r][r]; }
    const f = x => c.reduce((a, ci, j) => a + ci * x ** j, 0), res = u.map((x, i) => y[i] - f(x)), mad = 1.4826 * res.map(Math.abs).sort((a, b) => a - b)[n >> 1] || 1e-6;
    w = res.map(r => { const z = Math.abs(r) / mad; return z <= 1.5 ? 1 : z >= 5 ? 0 : 1.5 / z; });   // Huber, cut beyond 5 MAD
  }
  const f = x => c.reduce((a, ci, j) => a + ci * (x / sc) ** j, 0);   // x = ln(K / S)
  return { at: k => f(Math.log(k / S)), atX: f };
}
return {
TV_IVWALL: ({ ctx, bounding, yAxis, xAxis, kLineDataList, visibleRange, barSpace }) => {
    const o = optsOf("TV_IVWALL"), etf = ivwEtf(), tick = tickOf(), right = bounding.width - stripW(), tags = [];
    if (!etf) { noteFor(ctx, bounding, "TV_IVWALL", "IV Walls: NQ / ES / GC or QQQ / SPY / GLD only"); return false; }
    const { canvas, scale, endX } = bounding;
    if (o.mode === "eod") {
      const L = kLineDataList; if (!L.length) return false;
      const from = Math.max(0, (visibleRange?.from ?? 0) - 1), to = Math.min(L.length, (visibleRange?.to ?? L.length) + 1), half = barSpace.bar / 2;
      const segs = []; for (let i = from; i < to; i++) { const src = eodSrc(L[i].timestamp / 1000), g = segs[segs.length - 1]; if (g && g.src === src) g.b = i; else segs.push({ src, a: i, b: i }); }
      let wait = false, shown = null;
      for (let s = 0; s < segs.length; s++) {
        const g = segs[s], d = eodOf(etf, g.src); if (d === undefined) { wait = true; continue; } if (!d) continue;
        const r = ivwRatio(d); if (!r) continue;
        const P = k => Math.round(k * r / tick) * tick, Y = k => yAxis.convertToPixel(P(k));
        const x0 = Math.max(0, xAxis.convertToPixel(g.a) - half), x1 = Math.min(right, xAxis.convertToPixel(g.b) + half), last = s === segs.length - 1;
        if (x1 - x0 < 1) continue;
        ivwPaint(ctx, bounding, Y, d, o, x0, x1, o.fill, last && o.tags && (endX === undefined || g.b === L.length - 1) ? tags : null, P);
        if (o.dayTag) {
          const x = xAxis.convertToPixel(g.a) - half;
          const span = endX === undefined ? x1 - x0 : xAxis.convertToPixel(g.b) + half - x;
          if (span > 60 * scale && (!g.a || eodSrc(L[g.a - 1].timestamp / 1000) !== g.src)) {
            const y = Y(d.exps[Math.min(+o.expiry, d.exps.length - 1)].walls["1"]);
            ctx.font = `${10 * scale}px Inter, sans-serif`; ctx.fillStyle = rgba(o.c1, 0.75);
            drawStudyLabel(canvas, `EOD ${d.date.slice(5)} → ±1σ`, x + 4, y - 4, 10 * scale, x, y);
          }
        }
        if (last) shown = d;
      }
      // Khi chỉ thấy một phần nhãn, vẫn dùng ngày của nến cuối thay vì ngày cuối viewport.
      if (o.tags && endX !== undefined && !tags.length) {
        const d = eodOf(etf, eodSrc(L[L.length - 1].timestamp / 1000)), r = d && ivwRatio(d);
        if (r) {
          const P = k => Math.round(k * r / tick) * tick, Y = k => yAxis.convertToPixel(P(k));
          ivwPaint(ctx, bounding, Y, d, o, null, endX, false, tags, P);
        }
      }
      noteFor(ctx, bounding, "TV_IVWALL", wait && !shown ? "IV Walls: loading the closes…" : null);
      wallTags(bounding, tags, endX ?? right, "#111");
      return wallLegend(shown, +o.expiry, true);
    }
    const d = ivwOf();
    if (!d) { noteFor(ctx, bounding, "TV_IVWALL", IVW.busy ? "IV Walls: loading…" : "IV Walls: no IV surface for this moment"); return false; }
    noteFor(ctx, bounding, "TV_IVWALL", null);
    const r = ivwRatio(d); if (!r) return false;
    const P = k => Math.round(k * r / tick) * tick, Y = k => yAxis.convertToPixel(P(k));
    ivwPaint(ctx, bounding, Y, d, o, 0, right, o.fill, o.tags ? tags : null, P); wallTags(bounding, tags, endX ?? right, "#111");
    return false;
  },
TV_ATRAIN: ({ ctx, bounding, yAxis, xAxis, kLineDataList: L, visibleRange, barSpace }) => {
    const o = optsOf("TV_ATRAIN"), etf = ivwEtf(), right = bounding.width - stripW(), half = barSpace.bar / 2, tags = [];
    if (!etf) { noteFor(ctx, bounding, "TV_ATRAIN", "ATrain IV Walls: NQ / ES / GC or QQQ / SPY / GLD only"); return false; }
    if (!L.length) return false;
    const from = Math.max(0, (visibleRange?.from ?? 0) - 1), to = Math.min(L.length, (visibleRange?.to ?? L.length) + 1);
    const Y = v => yAxis.convertToPixel(v), X0 = i => xAxis.convertToPixel(i) - half, X1 = i => xAxis.convertToPixel(i) + half;
    const box = (x0, x1, a, b, col, alpha, dash) => {
      x0 = Math.max(0, x0); x1 = Math.min(right, x1); if (x1 - x0 < 1) return; const y0 = Y(b), y1 = Y(a);
      ctx.fillStyle = rgba(col, alpha); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = rgba(col, 0.85); ctx.lineWidth = 1; ctx.setLineDash(dash || []); ctx.strokeRect(Math.round(x0) + .5, Math.round(y0) + .5, Math.round(x1 - x0), Math.round(y1 - y0)); ctx.setLineDash([]);
    };
    const { canvas, scale, endX } = bounding;
    const label = (x, y, t, col) => {
      ctx.font = `${10 * scale}px Inter, sans-serif`; ctx.fillStyle = rgba(col, 0.95);
      drawStudyLabel(canvas, t, x + 4, y - 3, 10 * scale, x, y);
    };
    let wait = false, last = null;
    if (o.weekly) {   // the weekly normal range: bars grouped by the Friday close that opened their week
      const wk = [];
      for (let i = from; i < to; i++) { const w = fridayOnOrBefore(eodSrc(L[i].timestamp / 1000)), g = wk[wk.length - 1]; if (g && g.w === w) g.b = i; else wk.push({ w, a: i, b: i }); }
      for (const g of wk) {
        const d = eodOf(etf, g.w); if (d === undefined) { wait = true; continue; } if (!d) continue;
        const e = d.exps.find(x => x.exp === addDays(g.w, 7)) || d.exps.find(x => x.dte >= 5 && x.dte <= 9); if (!e) continue;
        const r = ivwRatio(d); if (!r) continue; const z = atrZones(d, e, r, null);
        box(X0(g.a), X1(g.b), z.iv.dn, z.iv.up, o.wkColor, o.wkAlpha, [5, 4]);
        if (X1(g.b) - X0(g.a) > 90 * scale && (!g.a || fridayOnOrBefore(eodSrc(L[g.a - 1].timestamp / 1000)) !== g.w)) {
          label(X0(g.a), Y(z.iv.up), `Weekly Normal Range · ${e.exp.slice(5)} · ${px(z.iv.dn)}–${px(z.iv.up)}`, o.wkColor);
        }
      }
    }
    // the daily zones over the session's bars (RTH, or the whole futures session)
    const segs = [];
    for (let i = from; i < to; i++) { const t = L[i].timestamp / 1000; if (o.rthOnly && !atrSess(t)) continue; const src = eodSrc(t), g = segs[segs.length - 1]; if (g && g.src === src && i - g.b <= 3) g.b = i; else segs.push({ src, a: i, b: i }); }
    for (let s = 0; s < segs.length; s++) {
      const g = segs[s], d = eodOf(etf, g.src); if (d === undefined) { wait = true; continue; } if (!d) continue;
      const e = d.exps[0], r = ivwRatio(d); if (!e || !r) continue;
      const z = atrZones(d, e, r, o.useHV ? d.hv20 : null), x0 = X0(g.a), x1 = X1(g.b);
      box(x0, x1, z.up[0], z.up[1], o.upColor, o.alpha); box(x0, x1, z.dn[0], z.dn[1], o.dnColor, o.alpha);
      if (o.mid) for (const v of [z.iv.up, z.iv.dn]) { const y = Math.round(Y(v)) + .5; ctx.strokeStyle = rgba("#ffffff", 0.35); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(Math.min(right, x1), y); ctx.stroke(); ctx.setLineDash([]); }
      const prev = g.a && L[g.a - 1].timestamp / 1000;
      if (x1 - x0 > 70 * scale && (!prev || eodSrc(prev) !== g.src || (o.rthOnly && !atrSess(prev)))) {
        label(x0, Y(z.up[1]), `IV Wall ↑ ${e.exp.slice(5)}`, o.upColor); label(x0, Y(z.dn[1]), `IV Wall ↓ ${e.exp.slice(5)}`, o.dnColor);
      }
      if (o.signals) {   // into the zone, then a close back outside it (once per zone until price leaves by 0.1 %)
        let armU = true, armD = true; const away = z.up[0] * 0.001;
        for (let i = g.a; i <= g.b; i++) {
          const k = L[i];
          if (!armU && k.high < z.up[0] - away) armU = true;
          if (!armD && k.low > z.dn[1] + away) armD = true;
          if (armU && k.high >= z.up[0] && k.close < z.up[0]) { armU = false; const x = xAxis.convertToPixel(i), y = Y(k.high) - 6; ctx.fillStyle = o.upColor; ctx.beginPath(); ctx.moveTo(x - 5, y - 8); ctx.lineTo(x + 5, y - 8); ctx.lineTo(x, y); ctx.fill(); }
          if (armD && k.low <= z.dn[1] && k.close > z.dn[1]) { armD = false; const x = xAxis.convertToPixel(i), y = Y(k.low) + 6; ctx.fillStyle = o.dnColor; ctx.beginPath(); ctx.moveTo(x - 5, y + 8); ctx.lineTo(x + 5, y + 8); ctx.lineTo(x, y); ctx.fill(); }
        }
      }
      if (s === segs.length - 1) last = { d, e, z, b: g.b };
    }
    // Phiên RTH cuối có thể kết thúc trước nến cuối.
    const zone = o.tags && (endX === undefined ? last : finalZone(L, o, etf, last));
    if (zone) {
      const { z } = zone;
      tags.push({ y: Y((z.up[0] + z.up[1]) / 2), t: `IV↑ ${px(z.up[0])}–${px(z.up[1])}`, c: o.upColor }, { y: Y((z.dn[0] + z.dn[1]) / 2), t: `IV↓ ${px(z.dn[0])}–${px(z.dn[1])}`, c: o.dnColor });
      const end = endX === undefined ? right : zone.b === L.length - 1 ? endX : X1(zone.b);
      wallTags(bounding, tags, end, "#fff");
    }
    noteFor(ctx, bounding, "TV_ATRAIN", wait && !last ? "ATrain IV Walls: loading the closes…" : !last && o.rthOnly ? "ATrain IV Walls: the zones show in the session (09:30–16:00 NY)" : null);
    if (!last) return 'no session in view';
    const { d, e, z } = last;
    return `${d.ticker} close ${d.date.slice(5)} → ${e.exp.slice(5)} · IV ${e.atm ?? '–'}% · HV20 ${d.hv20 ? (d.hv20 * 100).toFixed(1) + '%' : '–'} · ↑ ${px(z.up[0])}–${px(z.up[1])} · ↓ ${px(z.dn[0])}–${px(z.dn[1])}`;
  },
TV_SMILE: ({ ctx, bounding }) => {
    const { scale, width: W, height: H } = bounding;
    const o = optsOf("TV_SMILE"), d = smileOf(), F = `${11 * scale}px Inter, "Segoe UI", sans-serif`;
    const small = `${10 * scale}px Inter, "Segoe UI", sans-serif`;
    if (!ivwEtf()) { noteFor(ctx, bounding, "TV_SMILE", "Smile: NQ / ES / GC or QQQ / SPY / GLD only"); return false; }
    if (!d) { noteFor(ctx, bounding, "TV_SMILE", SMI.busy ? "Smile: loading the IV surface…" : "Smile: no IV surface for this moment"); return false; }
    noteFor(ctx, bounding, "TV_SMILE", null);
    const e = d.exps[Math.min(+o.expiry, d.exps.length - 1)]; if (!e) return false;
    const N = x => 0.5 * (1 + Math.sign(x) * Math.sqrt(1 - Math.exp(-2 * x * x / Math.PI)));
    const side = (ex, S, T) => {   // an expiry's smooth smile and each listed strike's place on the delta axis (x = 1 − call delta)
      const atm = ex.pts.reduce((a, p) => Math.abs(p[0] - S) < Math.abs(a[0] - S) ? p : a, ex.pts[0])[1];
      const span = Math.min(0.25, Math.max(0.03, 4.2 * atm / 100 * Math.sqrt(T))), pts = ex.pts.filter(p => Math.abs(p[0] / S - 1) <= span);
      const fit = pts.length > 6 ? smilePoly(pts, S) : null; if (!fit) return null;
      const xOf = k => { const s = Math.max(0.01, fit.at(k) / 100), d1 = (Math.log(S / k) + 0.5 * s * s * T) / (s * Math.sqrt(T)); return 1 - N(d1); };
      const ks = []; for (let i = 0; i <= 240; i++) ks.push(pts[0][0] + (pts[pts.length - 1][0] - pts[0][0]) * i / 240);
      const curve = ks.map(k => [xOf(k), fit.at(k), k]).filter(c => c[0] >= 0.03 && c[0] <= 0.97).sort((a, b) => a[0] - b[0]);
      return { fit, pts, xOf, curve, atm };
    };
    const S = d.spot, T = smileYears(d, e), now = side(e, S, T); if (!now || now.curve.length < 5) { noteFor(ctx, bounding, "TV_SMILE", "Smile: too few strikes for that expiry"); return false; }
    const ref = o.compare ? smileRefOf(d) : null, re = ref?.exps?.find(x => x.exp === e.exp), was = re ? side(re, ref.spot, smileYears(ref, re)) : null;
    const wasAt = x => { if (!was?.curve.length) return null; const c = was.curve; if (x < c[0][0] || x > c[c.length - 1][0]) return null; let i = 1; while (i < c.length - 1 && c[i][0] < x) i++; const a = c[i - 1], b = c[i], t = (x - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * t; };
    const ivAtX = x => { const c = now.curve; let i = 1; while (i < c.length - 1 && c[i][0] < x) i++; const a = c[i - 1], b = c[i], t = (x - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, t)); };
    // layout: header, the smile on the delta axis, the rich / cheap strip by strike, a footnote
    const strip = o.rich && H > Math.max(190, 130 * scale)
      ? Math.min(78 * scale, Math.max(H * 0.27, 51 * scale)) : 0;
    const top = 26 * scale, bot = H - strip - (strip ? 34 : 22) * scale, L = 46 * scale, R = W - 12;
    const X = x => L + (x - 0.03) / 0.94 * (R - L);
    const vals = now.curve.map(c => c[1]).concat(was ? was.curve.map(c => c[1]) : []), lo = Math.floor(Math.min(...vals) / 2) * 2 - 1, hi = Math.ceil(Math.max(...vals) / 2) * 2 + 1;
    const Y = v => bot - (v - lo) / (hi - lo || 1) * (bot - top);
    ctx.save(); ctx.font = F; ctx.lineWidth = 1;
    const stepY = [1, 2, 4, 5, 10, 20, 25, 50].find(s => (hi - lo) / s <= 7) || 50;
    for (let v = Math.ceil(lo / stepY) * stepY; v <= hi; v += stepY) { const y = Math.round(Y(v)) + .5; ctx.strokeStyle = "rgba(255,255,255,.05)"; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke(); ctx.fillStyle = "#8a8e99"; ctx.textAlign = "right"; ctx.fillText(v + "%", L - 6 * scale, y + 4 * scale); }
    // the change since the open: green where IV is higher now, red where lower (segment by segment)
    if (was) for (let i = 1; i < now.curve.length; i++) {
      const a = now.curve[i - 1], b = now.curve[i], wa = wasAt(a[0]), wb = wasAt(b[0]); if (wa == null || wb == null) continue;
      ctx.fillStyle = (a[1] + b[1]) / 2 >= (wa + wb) / 2 ? "rgba(62,207,142,.28)" : "rgba(240,97,109,.28)";
      ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.lineTo(X(b[0]), Y(wb)); ctx.lineTo(X(a[0]), Y(wa)); ctx.closePath(); ctx.fill();
    }
    if (was) { ctx.strokeStyle = "rgba(220,224,232,.8)"; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.2; smPath(ctx, was.curve.map(c => X(c[0])), was.curve.map(c => Y(c[1]))); ctx.stroke(); ctx.setLineDash([]); }
    if (o.second) {   // another maturity laid on top (lines only)
      const e2 = d.exps[Math.min(+o.expiry2, d.exps.length - 1)], s2 = e2 && e2 !== e ? side(e2, S, smileYears(d, e2)) : null;
      if (s2?.curve.length) { ctx.strokeStyle = rgba(o.color2, 0.9); ctx.lineWidth = 1.6; smPath(ctx, s2.curve.map(c => X(c[0])), s2.curve.map(c => Y(c[1]))); ctx.stroke(); const c = s2.curve[s2.curve.length - 1]; ctx.fillStyle = o.color2; ctx.textAlign = "right"; ctx.fillText(`${e2.exp.slice(5)} · ${e2.dte}d`, R - 4, Y(c[1]) - 6 * scale); }
    }
    ctx.strokeStyle = o.fitColor; ctx.lineWidth = 2.4; smPath(ctx, now.curve.map(c => X(c[0])), now.curve.map(c => Y(c[1]))); ctx.stroke(); ctx.lineWidth = 1;
    ctx.fillStyle = o.fitColor; for (const p of now.pts) { const x = now.xOf(p[0]); if (x < 0.03 || x > 0.97) continue; ctx.beginPath(); ctx.arc(X(x), Y(now.fit.at(p[0])), 2, 0, 7); ctx.fill(); }   // the listed strikes
    // the delta axis
    const xa = Math.round(X(0.5)) + .5; ctx.strokeStyle = "rgba(245,166,35,.8)"; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(xa, top); ctx.lineTo(xa, bot); ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = "center"; for (const [x, lab] of [[0.10, "10Δ put"], [0.25, "25Δ put"], [0.5, "ATM"], [0.75, "25Δ call"], [0.90, "10Δ call"]]) { ctx.fillStyle = x === 0.5 ? "#f5a623" : "#b2b5be"; ctx.fillText(lab, X(x), bot + 14 * scale); }
    ctx.fillStyle = "#6b7080"; ctx.font = small; ctx.fillText("←  downside (puts) · upside (calls)  →", X(0.5), bot + 26 * scale); ctx.font = F;
    if (strip && now.pts.some(p => { const x = now.xOf(p[0]); return x >= 0.03 && x <= 0.97; })) {   // rich / cheap: each listed strike's quote minus the fit, by strike
      const sp = now.pts.filter(p => { const x = now.xOf(p[0]); return x >= 0.03 && x <= 0.97; }), res = sp.map(p => p[1] - now.fit.at(p[0]));
      const absr = res.map(Math.abs).sort((a, b) => a - b), noise = Math.max(0.1, 1.4826 * (absr[absr.length >> 1] || 0.1));
      const k0 = sp[0][0], k1 = sp[sp.length - 1][0], XS = k => L + (k - k0) / (k1 - k0 || 1) * (R - L);
      const y0 = H - strip + 6 * scale, y1 = H - 30 * scale, mid = (y0 + y1) / 2 + 6 * scale, mx = Math.max(noise * 3, ...res.map(Math.abs)), sc = (y1 - y0 - 12 * scale) / 2 / mx, bw = Math.max(1.5, (R - L) / sp.length * 0.62);
      ctx.textAlign = "left"; ctx.font = `600 ${F}`; ctx.fillStyle = "#e6e9ef"; ctx.fillText("Rich / cheap vs the fit", L, y0 + 4 * scale);
      ctx.font = F; ctx.fillStyle = "#4cc9f0"; ctx.fillText("● Above fit (rich)", L + 152 * scale, y0 + 4 * scale); ctx.fillStyle = "#f23645"; ctx.fillText("● Below fit (cheap)", L + 268 * scale, y0 + 4 * scale);
      ctx.fillStyle = "#8a8e99"; ctx.fillText(`vol pts · shaded band = everyday noise (±${noise.toFixed(2)})`, L + 392 * scale, y0 + 4 * scale);
      ctx.fillStyle = "rgba(255,255,255,.05)"; ctx.fillRect(L, mid - noise * sc, R - L, noise * sc * 2);
      res.forEach((r, i) => { const h = Math.max(1, Math.abs(r) * sc); ctx.fillStyle = r > noise ? "#4cc9f0" : r < -noise ? "#f23645" : "rgba(160,165,175,.5)"; ctx.fillRect(XS(sp[i][0]) - bw / 2, r > 0 ? mid - h : mid, bw, h); });
      const xs = Math.round(XS(S)) + .5; ctx.strokeStyle = "rgba(245,166,35,.7)"; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(xs, y0 + 10 * scale); ctx.lineTo(xs, y1 + 4 * scale); ctx.stroke(); ctx.setLineDash([]);
      const rt = o.fut ? ivwRatioSm(d) : null, step = [1, 2, 5, 10, 20, 25, 50].find(s => (k1 - k0) / s <= (rt ? 6 : 9) / scale) || 50; ctx.textAlign = "center"; ctx.fillStyle = "#8a8e99";
      for (let k = Math.ceil(k0 / step) * step; k <= k1; k += step) ctx.fillText(rt ? `${k} · ${px(Math.round(k * rt / tickOf()) * tickOf())}` : String(k), XS(k), y1 + 16 * scale);
      ctx.font = small; ctx.fillStyle = "#6b7080"; ctx.textAlign = "left"; ctx.fillText("By call delta (put delta = call delta − 1) · each strike's out-of-the-money IV against its own expiry", L, H - 3 * scale);
    }
    // header: the expiry, ATM, the 25Δ put / call and the put premium over the call
    const p25 = ivAtX(0.25), c25 = ivAtX(0.75), atm = ivAtX(0.5), dW = was ? atm - wasAt(0.5) : null; ctx.font = F;
    let hx = L; const seg = (t, col, bold) => { ctx.font = (bold ? "600 " : "") + F; ctx.fillStyle = col; ctx.textAlign = "left"; ctx.fillText(t, hx, 15 * scale); hx += ctx.measureText(t).width; };
    seg("Smile  ", "#e6e9ef", true); seg(`${e.exp.slice(5).replace("-", "/")} · ${e.dte ? e.dte + "d" : "0DTE"} · ATM `, "#8a8e99"); seg(`${atm.toFixed(1)}%`, "#e6e9ef", true);
    seg(" · put −25Δ ", "#8a8e99"); seg(`${p25.toFixed(1)}%`, "#f0a6a6", true); seg(" · call +25Δ ", "#8a8e99"); seg(`${c25.toFixed(1)}%`, "#9fd8c9", true);
    seg(" · premium ", "#8a8e99"); seg(`${p25 - c25 >= 0 ? "+" : "−"}${Math.abs(p25 - c25).toFixed(1)} pts`, "#f5c542", true);
    if (dW != null) { seg(" · ATM since 09:30 ", "#8a8e99"); seg(`${dW >= 0 ? "+" : "−"}${Math.abs(dW).toFixed(1)}`, dW >= 0 ? "#3ecf8e" : "#f0616d", true); }
    seg(`  ${d.ts} NY`, "#6b7080");
    ctx.restore();
    return false;
  },
TV_SMILEBOX: ({ ctx, bounding }) => {
    const o = optsOf("TV_SMILEBOX"), d = smileOf();
    if (!ivwEtf()) { noteFor(ctx, bounding, "TV_SMILEBOX", "Smile panel: NQ / ES / GC or QQQ / SPY / GLD only"); return false; }
    if (!d) { noteFor(ctx, bounding, "TV_SMILEBOX", SMI.busy ? "Smile panel: loading the IV surface…" : "Smile panel: no IV surface for this moment"); return false; }
    noteFor(ctx, bounding, "TV_SMILEBOX", null);
    const e = d.exps[Math.min(+o.expiry, d.exps.length - 1)]; if (!e) return false;
    const S = d.spot, T = smileYears(d, e), atm0 = e.pts.reduce((a, p) => Math.abs(p[0] - S) < Math.abs(a[0] - S) ? p : a, e.pts[0])[1];
    const span = Math.min(0.15, Math.max(0.03, 3.5 * atm0 / 100 * Math.sqrt(T))), pts = e.pts.filter(p => Math.abs(p[0] / S - 1) <= span);
    const fit = smilePoly(pts, S); if (!fit) return false;
    // the 10Δ strikes bound the card; 25Δ / ATM are the read-outs
    const N = x => 0.5 * (1 + Math.sign(x) * Math.sqrt(1 - Math.exp(-2 * x * x / Math.PI)));
    const lo = pts[0][0], hi = pts.at(-1)[0], step = (hi - lo) / 200, rootT = Math.sqrt(T);
    if (!(step > 0)) return false;
    const strikes = [lo, lo, lo, lo], errors = [Infinity, Infinity, Infinity, Infinity], targets = [-0.1, 0.1, -0.25, 0.25];
    // Repeated addition is significant: an index-derived grid changes the
    // source's final sampled strike on real input. Fit each strike only once.
    for (let k = lo, i = 0; i <= 200 && k <= hi; i++, k += step) {
      const s = fit.at(k) / 100, call = N((Math.log(S / k) + 0.5 * s * s * T) / (s * rootT));
      for (let j = 0; j < 4; j++) {
        const error = Math.abs((j % 2 ? call : call - 1) - targets[j]);
        if (error < errors[j]) { errors[j] = error; strikes[j] = k; }
      }
    }
    const [kp10, kc10, kp25, kc25] = strikes;
    const ref = o.compare ? smileRefOf(d) : null, re = ref?.exps?.find(x => x.exp === e.exp), rfit = re ? smilePoly(re.pts.filter(p => Math.abs(p[0] / ref.spot - 1) <= span * 1.3), ref.spot) : null;
    const refAt = k => rfit ? rfit.atX(Math.log(k / S)) : null;   // the open's smile at the same moneyness
    // the card
    const { scale } = bounding, right = bounding.width - stripW();
    const cw = Math.min(o.w * scale, bounding.width - 20);
    const ch = Math.min(o.h * scale, bounding.height - (scale > 1 && !o.corner.includes("b") ? 44 : 20));
    const x0 = o.corner.includes("r") ? right - cw - 10 : 10, y0 = o.corner.includes("b") ? bounding.height - ch - 10 : 34;
    TOP_TAGS.push(() => {
      ctx.save();
      ctx.fillStyle = "rgba(16,18,26,.92)"; ctx.strokeStyle = "rgba(150,170,220,.22)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x0 + .5, y0 + .5, cw, ch, 10); ctx.fill(); ctx.stroke();
      bounding.canvas.labelSlots?.reserve(x0, x0 + cw, y0, y0 + ch);
      ctx.font = `600 ${12 * scale}px Inter, 'Segoe UI', sans-serif`; ctx.fillStyle = "#c9d3ea"; ctx.textAlign = "left"; ctx.letterSpacing = `${scale}px`;
      ctx.fillText(`${d.ticker} ${e.dte ? e.dte + "D" : "0DTE"} · SMILE`, x0 + 14 * scale, y0 + 21 * scale); ctx.letterSpacing = "0px";
      const L = x0 + 44 * scale, R = x0 + cw - 12 * scale, top = y0 + 50 * scale, bot = y0 + ch - 26 * scale, X = k => L + (k - kp10) / (kc10 - kp10 || 1) * (R - L);
      const kk = []; for (let i = 0; i <= 80; i++) kk.push(kp10 + (kc10 - kp10) * i / 80);
      const now = kk.map(fit.at), was = rfit ? kk.map(refAt) : null, vals = now.concat(was || []), lo = Math.floor(Math.min(...vals) / 2) * 2 - 1, hi = Math.ceil(Math.max(...vals) / 2) * 2 + 1;
      const Y = v => bot - (v - lo) / (hi - lo || 1) * (bot - top);
      const step = [1, 2, 4, 5, 10, 20].find(s => (hi - lo) / s <= 4) || 20; ctx.font = `${10.5 * scale}px Inter, 'Segoe UI', sans-serif`;
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Math.round(Y(v)) + .5; ctx.strokeStyle = "rgba(255,255,255,.06)"; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = "#8a8e99"; ctx.textAlign = "right"; ctx.fillText(v + "%", L - 6 * scale, y + 4 * scale); }
      if (was) {   // the change since the open, hatched
        ctx.save(); ctx.beginPath(); kk.forEach((k, i) => i ? ctx.lineTo(X(k), Y(was[i])) : ctx.moveTo(X(k), Y(was[i]))); for (let i = kk.length - 1; i >= 0; i--) ctx.lineTo(X(kk[i]), Y(now[i])); ctx.closePath(); ctx.clip();
        const down = now.reduce((a, v, i) => a + v - was[i], 0) < 0; ctx.fillStyle = down ? "rgba(242,54,69,.10)" : "rgba(34,171,148,.10)"; ctx.fillRect(L, top, R - L, bot - top);
        ctx.strokeStyle = down ? "rgba(242,54,69,.5)" : "rgba(34,171,148,.5)"; ctx.lineWidth = 1; for (let x = L; x <= R; x += 4) { ctx.beginPath(); ctx.moveTo(x + .5, top); ctx.lineTo(x + .5, bot); ctx.stroke(); }
        ctx.restore();
        ctx.strokeStyle = "rgba(220,224,232,.75)"; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.2; ctx.beginPath(); kk.forEach((k, i) => i ? ctx.lineTo(X(k), Y(was[i])) : ctx.moveTo(X(k), Y(was[i]))); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.strokeStyle = o.color; ctx.lineWidth = 2.2; ctx.beginPath(); kk.forEach((k, i) => i ? ctx.lineTo(X(k), Y(now[i])) : ctx.moveTo(X(k), Y(now[i]))); ctx.stroke();
      const xa = Math.round(X(S)) + .5; ctx.strokeStyle = "rgba(245,166,35,.7)"; ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xa, top - 8); ctx.lineTo(xa, bot); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#8a8e99"; ctx.textAlign = "left"; ctx.fillText("10Δ put", L, bot + 16 * scale); ctx.textAlign = "center"; ctx.fillText("ATM", xa, bot + 16 * scale); ctx.textAlign = "right"; ctx.fillText("10Δ call", R, bot + 16 * scale);
      // the read-outs: change since the open in vol points (or the level when there is no open to compare with)
      const read = (k, lab, al, x) => { const v = fit.at(k), r = refAt(k), t = r != null ? `${lab} ${v - r >= 0 ? "+" : "−"}${Math.abs(v - r).toFixed(1)}` : `${lab} ${v.toFixed(1)}%`;
        ctx.fillStyle = r == null ? "#c9d3ea" : v - r >= 0 ? "#3ecf8e" : "#f0616d"; ctx.textAlign = al; ctx.fillText(t, x, top - 12 * scale); };
      ctx.font = `${11 * scale}px Inter, 'Segoe UI', sans-serif`; read(kp25, "put", "left", L); read(S, "ATM", "center", Math.min(R - 60 * scale, Math.max(L + 60 * scale, xa))); read(kc25, "call", "right", R);
      ctx.restore();
    });
    return false;
  },
}
}
