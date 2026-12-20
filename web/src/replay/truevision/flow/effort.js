// Indicator-only extraction from the verified TrueVision NQ client. No application bootstrap or live actions.
import { rgba, COL, ma, FONT } from "./format.js";
import { drawStudyLabel } from '../study-text';

export function effortKernel(id, env) {
const { S, tickOf, optsOf, list, prepared } = env;
switch (id) {
case "DC_EFFORT": {
// deep.js:980-1080
function effortCalc(l, o) {
  const tick = tickOf(), n = Math.max(3, o.len), out = [], sc = [];
  let sb = 0, ss = 0, su = 0, sd = 0; const q = [];
  for (let i = 0; i < l.length; i++) {
    const k = l[i], v = k.volume || 0, d = k.delta ?? 0, mv = i ? (k.close - l[i - 1].close) / tick : 0;
    const row = [Math.max(0, (v + d) / 2), Math.max(0, (v - d) / 2), Math.max(0, mv), Math.max(0, -mv)];
    q.push(row); sb += row[0]; ss += row[1]; su += row[2]; sd += row[3];
    if (q.length > n) { const r = q.shift(); sb -= r[0]; ss -= r[1]; su -= r[2]; sd -= r[3]; }
    const cu = sb / Math.max(1, su), cd = ss / Math.max(1, sd);
    out.push(q.length >= n && sb + ss > 0 ? Math.log((cd + 1) / (cu + 1)) : 0);
  }
  const a = 2 / (Math.max(1, o.smooth) + 1); let e = 0;   // EMA of the score
  out.forEach((x, i) => { e = i ? e + a * (x - e) : x; sc.push(e); });
  const z = [], state = sc.map(s => s > o.th ? 1 : s < -o.th ? -1 : 0);
  if (o.zoneMode === "run") {   // the whole run of bars past the threshold (the first version)
    let cur = null;
    state.forEach((st, i) => {
      if (cur && st === cur.st) { cur.end = i; cur.hi = Math.max(cur.hi, l[i].high); cur.lo = Math.min(cur.lo, l[i].low); }
      else { if (cur) z.push(cur); cur = st ? { st, start: i, end: i, hi: l[i].high, lo: l[i].low } : null; }
    });
    if (cur) z.push(cur);
  } else {   // a clean box where the path flips: the bodies of the base bars just before it, carried right until price comes back to it
    const nb = Math.max(1, o.baseBars);
    for (let i = 1; i < l.length; i++) {
      if (!state[i] || state[i] === state[i - 1]) continue;
      const a = Math.max(0, i - nb + 1); let hi = -Infinity, lo = Infinity;
      for (let j = a; j <= i; j++) { hi = Math.max(hi, l[j].open, l[j].close); lo = Math.min(lo, l[j].open, l[j].close); }
      if (hi - lo < tick) { hi += tick / 2; lo -= tick / 2; }
      const g = { st: state[i], start: a, end: null, hi, lo };
      let left = false;
      for (let j = i + 1; j < l.length; j++) {
        const k = l[j];
        if (o.extend === "bars") { if (j - i >= o.extendBars) { g.end = j; break; } continue; }
        if (o.extend === "break") { if (g.st > 0 ? k.close < lo : k.close > hi) { g.end = j; break; } continue; }
        const out = k.low > hi || k.high < lo;   // "until hit": price has to leave the box, then the first touch ends it
        if (!left) { left = out; continue; }
        if (!out) { g.end = j; break; }
      }
      z.push(g);
    }
  }
  const am = 2 / (Math.max(1, o.maLen) + 1), mav = []; let m = 0;
  l.forEach((k, i) => { m = i ? m + am * (k.close - m) : k.close; mav.push(m); });
  const div = [], P = Math.max(1, o.pivot);   // pivots; the push into each = buying (highs) / selling (lows) since the last opposite pivot
  let lastH = null, lastL = null, lastHi = -1, lastLi = -1;
  for (let i = P; i < l.length - P; i++) {
    let isH = true, isL = true;
    for (let j = i - P; j <= i + P; j++) { if (j === i) continue; if (l[j].high >= l[i].high) isH = false; if (l[j].low <= l[i].low) isL = false; }
    const push = (from, side) => { let s = 0; for (let j = Math.max(0, from + 1); j <= i; j++) { const v = l[j].volume || 0, d = l[j].delta ?? 0; s += side > 0 ? Math.max(0, (v + d) / 2) : Math.max(0, (v - d) / 2); } return s; };
    if (isH) {
      const eff = push(lastLi, 1);
      if (lastH && l[i].high > lastH.p && eff < lastH.eff * (1 - o.minDrop / 100)) div.push({ i, up: true, p: l[i].high, eff, prev: lastH.eff });
      lastH = { p: l[i].high, eff }; lastHi = i;
    }
    if (isL) {
      const eff = push(lastHi, -1);
      if (lastL && l[i].low < lastL.p && eff < lastL.eff * (1 - o.minDrop / 100)) div.push({ i, up: false, p: l[i].low, eff, prev: lastL.eff });
      lastL = { p: l[i].low, eff }; lastLi = i;
    }
  }
  return { z, sc, ma: mav, div };
}
return {
  prepare: (list, o) => (effortCalc(list,o)),
  name: "DC_EFFORT", shortName: "Deep Effort", series: "price", calcParams: [], figures: [], zLevel: -1,
  calc: () => [],
  draw: ({ ctx, kLineDataList: l, visibleRange, barSpace, bounding, xAxis, yAxis, indicator }) => {
    if (!l.length) return false;
    const o = optsOf("DC_EFFORT");
    const effMemo = prepared;
    const { z, ma: mav, div } = effMemo, half = barSpace.bar / 2, from = visibleRange.from, to = visibleRange.to;
    ctx.setLineDash([]);   // solid, whatever the study drawn before left set
    const zs = o.zoneMode === "run" ? z : z.slice(-Math.max(1, o.maxZones));
    if (o.zones) for (const g of zs) {
      const end = g.end ?? l.length - 1;
      if (end < from || g.start > to) continue;
      const x0 = xAxis.convertToPixel(g.start) - half, x1 = xAxis.convertToPixel(end) + half, y0 = yAxis.convertToPixel(g.hi), y1 = yAxis.convertToPixel(g.lo), c = g.st > 0 ? o.bullColor : o.bearColor;
      ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      if (o.border > 0) { ctx.strokeStyle = rgba(c, Math.min(1, o.alpha * 3)); ctx.lineWidth = o.border; ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1); ctx.lineWidth = 1; }
    }
    if (o.ma) {   // the average, coloured by price above / below it (or by its slope)
      ctx.lineWidth = o.maWidth;
      for (let i = Math.max(1, from); i < Math.min(l.length, to + 1); i++) {
        const up = o.maColorBy === "slope" ? mav[i] >= mav[i - 1] : l[i].close >= mav[i];
        ctx.strokeStyle = up ? o.maUp : o.maDown; ctx.beginPath();
        ctx.moveTo(xAxis.convertToPixel(i - 1), yAxis.convertToPixel(mav[i - 1])); ctx.lineTo(xAxis.convertToPixel(i), yAxis.convertToPixel(mav[i])); ctx.stroke();
      }
      ctx.lineWidth = 1;
    }
    if (o.divs) {
      const fs = 10 * (bounding.textScale ?? 1);
      ctx.font = `700 ${fs}px ${FONT}`; ctx.textAlign = "center";
      for (const d of div) {
        if (d.i < from || d.i > to) continue;
        const x = xAxis.convertToPixel(d.i), y = yAxis.convertToPixel(d.p) + (d.up ? -12 : 12), c = d.up ? o.divHigh : o.divLow;
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
        if (o.divLabels) { ctx.textBaseline = d.up ? "bottom" : "top"; drawStudyLabel(bounding, `E ${Math.round((d.eff / d.prev - 1) * 100)}%`, x, y + (d.up ? -6 : 6), fs, x, y); }
      }
    }
    return false;
  },
};
}

case "TV_EFFAT": {
// deep.js:1168-1229
function effatCalc(l, o) {
  const tick = tickOf(), zones = [], ema = [];
  let cons = 0, lastPos = true, sHi = -Infinity, sLo = Infinity, sStart = 0, e = 0;
  const k2 = 2 / (Math.max(1, o.avgLen) + 1);
  const drawZone = (start, hi, lo, isTop) => {
    if (!o.zones) return;
    const h = Math.abs(hi - lo) * o.rangePct / 100;
    const full = cons <= o.fullRangeMaxBars, top = full ? hi : isTop ? hi : lo + h, bot = full ? lo : isTop ? hi - h : lo;
    zones.push({ top, bot, support: !isTop, start, maxEnd: o.maxExt > 0 ? start + o.maxExt : start + 100000, end: start, hit: false });
  };
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    e = i ? k2 * c.close + (1 - k2) * e : c.close; ema.push(e);
    if (!c.volume) continue;
    for (const z of zones) {   // touched / too old: the zone stops; else it runs on to this bar
      if (z.hit) continue;
      if (z.support ? c.low <= z.top : c.high >= z.bot) { z.end = i; z.hit = true; }
      else if (o.maxExt > 0 && i - z.start >= o.maxExt) { z.end = z.start + o.maxExt; z.hit = true; }
      else z.end = i;
    }
    const d = c.delta ?? 0, pct = Math.abs(d) / c.volume * 100, rangeT = Math.abs(c.high - c.low) / tick, eff = d / (rangeT + 1);
    const secs = i ? (c.timestamp - l[i - 1].timestamp) / 1000 : 0, agrees = d >= 0 ? c.close >= c.open : c.close < c.open;
    const ok = agrees && (!o.minDeltaPct || pct >= o.minDeltaPct) && (!o.maxDeltaPct || pct <= o.maxDeltaPct)
      && (!o.maxEffort || Math.abs(eff) <= o.maxEffort) && (!o.maxSecs || secs <= o.maxSecs);
    if (ok) {
      const pos = d >= 0;
      if (pos !== lastPos) { if (cons >= o.minBars && o.minBars > 0) drawZone(sStart, sHi, sLo, !lastPos); cons = 0; }
      if (!cons) { sStart = i; sHi = c.high; sLo = c.low; } else { sHi = Math.max(sHi, c.high); sLo = Math.min(sLo, c.low); }
      lastPos = pos; cons++;
    } else {
      if (cons >= o.minBars && o.minBars > 0) drawZone(sStart, sHi, sLo, !lastPos);
      cons = 0; sHi = -Infinity; sLo = Infinity;
    }
  }
  return { zones, ema };
}
return {
  prepare: (list, o) => (effatCalc(list,o)),
  name: "TV_EFFAT", shortName: "Effort 2.0", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList: l, visibleRange, barSpace, bounding, xAxis, yAxis, indicator }) => {
    if (!l.length) return false;
    const o = optsOf("TV_EFFAT"), last = l[l.length - 1];
    const effatMemo = prepared;
    ctx.setLineDash([]);
    const half = barSpace.bar / 2, a = Math.max(0, Math.min(255, o.opacity)) / 255;
    for (const z of effatMemo.zones) {
      // a set length from its first bar (default), or as ATAS: until touched / its maximum, a live zone drawn ahead to that maximum
      const end = o.extendMode === "length" ? z.start + Math.max(1, o.zoneLen) - 1 : z.hit ? z.end : Math.min(z.maxEnd, l.length - 1 + 500);
      if (end < visibleRange.from || z.start > visibleRange.to + 500) continue;
      const x0 = xAxis.convertToPixel(z.start) - half, x1 = xAxis.convertToPixel(end) + half, y0 = yAxis.convertToPixel(z.top), y1 = yAxis.convertToPixel(z.bot);
      if (x1 < 0 || x0 > bounding.width) continue;
      ctx.fillStyle = rgba(z.support ? o.askColor : o.bidColor, a); ctx.fillRect(x0, Math.min(y0, y1), x1 - x0, Math.max(1, Math.abs(y1 - y0)));
    }
    if (o.avg) {
      ctx.strokeStyle = o.avgColor; ctx.lineWidth = 1; ctx.beginPath();
      for (let i = Math.max(0, visibleRange.from); i < Math.min(l.length, visibleRange.to); i++) { const x = xAxis.convertToPixel(i), y = yAxis.convertToPixel(effatMemo.ema[i]); i === Math.max(0, visibleRange.from) ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
      ctx.stroke();
    }
    return false;
  },
};
}

case "TV_EXSIG": {
// deep.js:1240-1302
function exsigCalc(l, o) {
  const sig = [], paint = new Map(), N = Math.max(1, o.avgPeriod);
  const up = c => c.close > c.open, dn = c => c.close < c.open, B = c => c.close - c.open;
  for (let i = N + 3; i <= l.length - 2; i++) {   // as OnCalculate(bar) works on bar - 1: the live bar is never judged
    const c0 = l[i], c1 = l[i - 1], c2 = l[i - 2], c3 = l[i - 3], v0 = c0.volume, v1 = c1.volume, v2 = c2.volume, v3 = c3.volume;
    const dr = v0 ? (c0.delta ?? 0) / v0 : 0;
    if (o.paint && v0 >= o.minPaintVol) { if (dr < -o.deltaRatio) paint.set(i, o.red); else if (dr > o.deltaRatio) paint.set(i, o.green); }
    if (o.maxDots && l.length - i > o.maxDots) continue;
    let avg = 0, n = 0; for (let j = 1; j <= N && i - j >= 0; j++) { avg += l[i - j].volume; n++; } avg = n ? avg / n : 0;
    const spike = avg * o.spikeMult, b0 = B(c0), b1 = B(c1), b2 = B(c2), b3 = B(c3), rng = c0.high - c0.low, strong = rng > 0 && Math.abs(b0) / rng >= o.bodyRatio;
    const add = (type, above) => sig.push({ i, type, above });
    if (up(c2) && dn(c1) && up(c0) && v2 > v0 && b0 < b2 && v0 < spike) add("eBuy", true);
    if (dn(c2) && up(c1) && dn(c0) && v2 > v1 && -b0 < -b2 && v0 < spike) add("eSell", false);
    if (up(c1) && up(c0) && v1 > v0 && b0 <= b1 && v0 < spike) add("twoEBuy", true);
    if (dn(c1) && dn(c0) && v1 > v0 && -b0 < -b1 && v0 < spike) add("twoESell", false);
    if (up(c2) && up(c1) && v2 > v1 && b1 <= b2 && v1 < spike && dn(c0) && strong) add("sell2EBuy", true);
    if (up(c3) && dn(c2) && up(c1) && v3 > v1 && b1 < b3 && v1 < spike && dn(c0) && strong) add("sellEBuy", true);
    if (dn(c3) && up(c2) && dn(c1) && v3 > v1 && -b1 < -b3 && v1 < spike && up(c0) && strong) add("buyESell", false);
    if (dn(c2) && dn(c1) && v2 > v1 && -b1 < -b2 && v1 < spike && up(c0) && strong) add("buy2ESell", false);
  }
  return { sig, paint };
}
return {
  prepare: (list, o) => (exsigCalc(list,o)),
  name: "TV_EXSIG", shortName: "Ex Signal V2", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList: l, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    if (l.length < 6) return false;
    const o = optsOf("TV_EXSIG"), last = l[l.length - 2];
    const exsigMemo = prepared;
    ctx.setLineDash([]);
    const tick = tickOf(), off = o.offsetTicks * tick, w = Math.max(1, barSpace.bar * 0.7);
    for (const [i, c] of exsigMemo.paint) {   // paint bars: the candle redrawn in the delta colour
      if (i < visibleRange.from || i > visibleRange.to) continue;
      const k = l[i], x = xAxis.convertToPixel(i), yo = yAxis.convertToPixel(k.open), yc = yAxis.convertToPixel(k.close);
      ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, yAxis.convertToPixel(k.high)); ctx.lineTo(Math.round(x) + 0.5, yAxis.convertToPixel(k.low)); ctx.stroke();
      ctx.fillStyle = c; ctx.fillRect(x - w / 2, Math.min(yo, yc), w, Math.max(1, Math.abs(yc - yo)));
    }
    const COLS = { eBuy: o.eBuyColor, eSell: o.eSellColor, twoEBuy: o.twoEBuyColor, twoESell: o.twoESellColor };
    for (const s of exsigMemo.sig) {
      if (s.i < visibleRange.from || s.i > visibleRange.to) continue;
      const k = l[s.i], x = xAxis.convertToPixel(s.i), y = yAxis.convertToPixel(s.above ? k.high + off : k.low - off);
      if (COLS[s.type]) {   // the exhaustion dots
        ctx.fillStyle = COLS[s.type]; ctx.beginPath(); ctx.arc(x, y + (s.above ? -o.dotSize : o.dotSize), o.dotSize, 0, Math.PI * 2); ctx.fill();
      } else if (o.fails) {   // the failures: an arrow the way of the new trade
        const c = s.above ? o.failSellColor : o.failBuyColor, sz = o.dotSize * 2, yy = y + (s.above ? -sz - 2 : sz + 2);
        ctx.fillStyle = c; ctx.beginPath();
        if (s.above) { ctx.moveTo(x - sz, yy - sz); ctx.lineTo(x + sz, yy - sz); ctx.lineTo(x, yy + sz * 0.4); }
        else { ctx.moveTo(x - sz, yy + sz); ctx.lineTo(x + sz, yy + sz); ctx.lineTo(x, yy - sz * 0.4); }
        ctx.fill();
      }
    }
    return false;
  },
};
}

case "TV_EFFORT": {
// studies.js:159-181
return {
  name: "TV_EFFORT", shortName: "Effort", series: "volume", precision: 0, calcParams: [20, 1.5], shouldFormatBigNumber: true,
  figures: [
    { key: "v", title: "Effort: ", type: "bar", baseValue: 0, styles: (data) => {
      const d = data.current.indicatorData || {}, k = data.current.kLineData || {}, up = k.close >= k.open;
      if (d.cls === 'unknown') return {color:'#858585'};
      const c = d.cls === "abs" ? COL.amber : d.cls === "push" ? (up ? COL.up : COL.down) : d.cls === "ease" ? "#6b7280" : up ? COL.up : COL.down;
      return { color: rgba(c, d.cls === "norm" ? 0.35 : d.cls === "ease" ? 0.45 : 0.9) };
    } },
    { key: "avg", title: "Avg: ", type: "line" },
  ],
  styles: { lines: [{ style: "solid", smooth: false, size: 1, color: "#9699a5", dashedValue: [2, 2] }] },
  calc: (list, ind) => {
    const [n, thr] = ind.calcParams, tick = S?.tick || 0.25, eff = list.map(k => k.volume / Math.max(1, Math.abs(k.close - k.open) / tick));
    return list.map((k, i) => {
      const from = Math.max(0, i - n), win = eff.slice(from, i), vols = list.slice(from, i).map(x => x.volume);
      if (win.length < 5) return { v: k.volume, cls: "norm" };
      const m = win.reduce((a, b) => a + b, 0) / win.length, sd = Math.sqrt(win.reduce((a, b) => a + (b - m) ** 2, 0) / win.length) || 1, z = (eff[i] - m) / sd;
      const dir = Math.sign(k.close - k.open), against = dir && (k.delta ?? 0) * dir < 0;
      const cls = z >= thr && (against || Math.abs(k.close - k.open) <= tick) ? "abs" : z >= thr ? (k.delta == null ? "unknown" : "push") : z <= -1 && dir ? "ease" : "norm";
      return { v: k.volume, avg: vols.reduce((a, b) => a + b, 0) / vols.length, cls, z };
    });
  },
};
}

default: return undefined;
}
}
