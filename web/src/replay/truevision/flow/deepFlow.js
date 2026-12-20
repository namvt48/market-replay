// Indicator-only extraction from the verified TrueVision NQ client. No application bootstrap or live actions.
import { px, fmtV, rgba, COL, sessStart, L_, dcMarker, ma, FONT, boxCenter } from "./format.js";
import { drawStudyLabel } from '../study-text';

export function deepFlowKernel(id, env) {
const { TICKS, tf, fpSorted, tickOf, optsOf, perBar, noteFor, light, list, prepared, DC_TRANSPARENT } = env;
switch (id) {
case "DC_DELTAPCT": {
// deep.js:69-81
return {
  name: "DC_DELTAPCT", shortName: "Delta % Highlight", series: "price", calcParams: [], figures: [], zLevel: -1,
  calc: list => list.map(k => ({ p: k.volume ? (k.delta ?? 0) / k.volume * 100 : 0 })),
  draw: ({ ctx, indicator, kLineDataList, visibleRange, barSpace, xAxis, yAxis }) => {
    const o = optsOf("DC_DELTAPCT"), r = indicator.result;
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const v = r[i].p, a = Math.abs(v); if (a < o.min || (o.max > 0 && a > o.max)) continue;
      const k = kLineDataList[i], x = xAxis.convertToPixel(i), y0 = yAxis.convertToPixel(k.high), y1 = yAxis.convertToPixel(k.low), w = Math.max(2, barSpace.bar + 2);
      ctx.fillStyle = rgba(v >= 0 ? o.askColor : o.bidColor, o.opacity); ctx.fillRect(x - w / 2, y0 - 3, w, y1 - y0 + 6);
    }
    return false;
  },
};
}

case "DC_CDCANDLE": {
// deep.js:85-116
return {
  name: "DC_CDCANDLE", shortName: "Cum. Delta Candles", series: "volume", precision: 0, calcParams: [], shouldFormatBigNumber: true,
  figures: [{ key: "h", title: "", type: "line" }, { key: "l", title: "", type: "line" }, { key: "c", title: "CD: ", type: "line" }, { key: "ma", title: "MA: ", type: "line" }],
  styles: { lines: [L_(DC_TRANSPARENT), L_(DC_TRANSPARENT), L_(DC_TRANSPARENT), L_("#f5c542", 1.2)] },
  calc: list => {
    const o = optsOf("DC_CDCANDLE"); let run = 0, key = null, j = 0; const T = typeof TICKS !== "undefined" ? TICKS : [];
    const span = (typeof tf !== "undefined" && tf >= 1440 ? 86400 : (typeof tf !== "undefined" ? tf : 1) * 60);
    const out = list.map(k => {
      const t = k.timestamp / 1000, s = sessStart(t, false); if (o.reset && s !== key) { key = s; run = 0; }
      if(k.deltaPath){const op=run;run+=k.delta;return {o:op,h:op+k.deltaPath[1],l:op+k.deltaPath[0],c:run}}
      const op = run; let hi = op, lo = op, c = op;
      while (j < T.length && T[j][0] < t) j++;
      let jj = j, any = false;
      while (jj < T.length && T[jj][0] < t + span) { c += T[jj][3] ? T[jj][2] : -T[jj][2]; hi = Math.max(hi, c); lo = Math.min(lo, c); jj++; any = true; }
      run = op + (k.delta ?? 0); if (!any) { hi = Math.max(op, run); lo = Math.min(op, run); }
      return { o: op, h: Math.max(hi, run), l: Math.min(lo, run), c: run };
    });
    if (o.ma) { const m = ma(out.map(r => r.c), o.maLen, o.maType); out.forEach((r, i) => { r.ma = m[i]; }); }
    return out;
  },
  draw: ({ ctx, indicator, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_CDCANDLE"), r = indicator.result, w = Math.max(1, barSpace.gapBar ?? barSpace.bar * 0.7);
    if (o.zero) { const y = yAxis.convertToPixel(0); ctx.strokeStyle = "rgba(150,150,150,.5)"; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); }
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const d = r[i]; if (!d) continue;
      const x = xAxis.convertToPixel(i), yo = yAxis.convertToPixel(d.o), yc = yAxis.convertToPixel(d.c), up = d.c >= d.o, col = up ? o.upColor : o.downColor;
      ctx.strokeStyle = col; ctx.fillStyle = col;
      if (o.style !== "body") { ctx.beginPath(); ctx.moveTo(x + 0.5, yAxis.convertToPixel(d.h)); ctx.lineTo(x + 0.5, yAxis.convertToPixel(d.l)); ctx.stroke(); }
      ctx.fillRect(x - w / 2, Math.min(yo, yc), w, Math.max(1, Math.abs(yc - yo)));
    }
    return false;
  },
};
}

case "DC_SOTI": {
// deep.js:119-138
return {
  name: "DC_SOTI", shortName: "Speed of Tape (Instant)", series: "volume", precision: 0, calcParams: [], shouldFormatBigNumber: true,
  figures: [{ key: "v", title: "Speed: ", type: "bar", baseValue: 0, styles: d => { const o = optsOf("DC_SOTI"), x = d.current.indicatorData || {}; return { color: rgba((x.d ?? 0) >= 0 ? o.posColor : o.negColor, 0.8) }; } }],
  calc: list => {
    const o = optsOf("DC_SOTI"), T = typeof TICKS !== "undefined" ? TICKS : [], span = (typeof tf !== "undefined" && tf >= 1440 ? 86400 : (typeof tf !== "undefined" ? tf : 1) * 60), out = [];
    let j = 0;
    for (const k of list) {
      const t0 = k.timestamp / 1000; while (j < T.length && T[j][0] < t0) j++;
      let a = j, b = j, sum = 0, d = 0, best = 0, bestD = 0;
      while (b < T.length && T[b][0] < t0 + span) {
        const [t, , s, buy] = T[b]; if (s >= o.fmin && (!o.fmax || s <= o.fmax)) { const q = o.input === "trades" ? 1 : s; sum += q; d += buy ? q : -q; }
        b++;
        while (T[a][0] < t - o.secs) { const [, , s2, b2] = T[a]; if (s2 >= o.fmin && (!o.fmax || s2 <= o.fmax)) { const q = o.input === "trades" ? 1 : s2; sum -= q; d -= b2 ? q : -q; } a++; }
        if (sum > best) { best = sum; bestD = d; }
      }
      out.push(best ? { v: o.reversed ? -best : best, d: bestD } : {});
    }
    return out;
  },
};
}

case "DC_SPRINT": {
// deep.js:141-156
return {
  name: "DC_SPRINT", shortName: "Volume/Delta Sprint", series: "volume", precision: 0, calcParams: [10], shouldFormatBigNumber: true,
  figures: [{ key: "v", title: "Sprint: ", type: "bar", baseValue: 0, styles: d => { const o = optsOf("DC_SPRINT"), x = d.current.indicatorData || {}, a = o.fading ? 0.3 + 0.6 * Math.min(1, Math.abs(x.v ?? 0) / (x.mx || 1)) : 0.8; return { color: rgba((x.v ?? 0) >= 0 ? o.posColor : o.negColor, a) }; } },
    { key: "s", title: "Avg: ", type: "line" }],
  styles: { lines: [L_("#f5c542", 1.2)] },
  calc: (list, ind) => {
    const o = optsOf("DC_SPRINT"), n = Math.max(1, ind.calcParams[0]), q = [], out = []; let s = 0, mx = 1;
    for (const k of list) {
      let v = o.input === "volume" ? k.volume : (k.delta ?? 0); if (Math.abs(v) < o.fmin || (o.fmax && Math.abs(v) > o.fmax)) v = 0;
      q.push(v); s += v; if (q.length > n) s -= q.shift(); out.push({ v: s }); mx = Math.max(mx, Math.abs(s));
    }
    out.forEach(r => { r.mx = mx; });
    if (o.smooth) { const m = ma(out.map(r => r.v), o.smoothLen, o.smoothType); out.forEach((r, i) => { r.s = m[i]; }); }
    return out;
  },
};
}

case "DC_IMBREJ": {
// deep.js:160-183
function rejectorAt(list, i, o) {
  const k = list[i], L = o.lookback; if (i < L) return null;
  const bear = k.close < k.open, bull = k.close > k.open; if (!bear && !bull) return null;
  for (let j = i - L; j < i; j++) { if (bear && list[j].high >= k.high) return null; if (bull && list[j].low <= k.low) return null; }
  const rows = fpSorted(k); if (rows.length < o.diag + 1) return null;
  const pct = o.pct / 100;
  for (let d = 0; d < o.diag; d++) {
    if (bear) { const top = rows[rows.length - 1 - d], below = rows[rows.length - 2 - d]; if (!top || !below || below[1] < Math.max(1, top[2]) * pct) return null; }
    else { const bot = rows[d], above = rows[d + 1]; if (!bot || !above || above[2] < Math.max(1, bot[1]) * pct) return null; }
  }
  return bear ? "bear" : "bull";
}
return {
  name: "DC_IMBREJ", shortName: "Imbalance Rejector", series: "price", calcParams: [], figures: [],
  calc: list => { const o = optsOf("DC_IMBREJ"); return perBar("DC_IMBREJ", JSON.stringify(o), list, (k, i) => ({ s: rejectorAt(list, i, o) })); },
  draw: ({ ctx, indicator, kLineDataList, visibleRange, xAxis, yAxis }) => {
    const o = optsOf("DC_IMBREJ"), r = indicator.result, tick = tickOf();
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const s = r[i]?.s; if (!s) continue; const k = kLineDataList[i];
      dcMarker(ctx, xAxis.convertToPixel(i), yAxis.convertToPixel(s === "bear" ? k.high + o.offset * tick : k.low - o.offset * tick), o.shape, s === "bear" ? o.bearColor : o.bullColor, o.size);
    }
    return false;
  },
};
}

case "DC_STOP": {
// deep.js:187-217
function stopAt(list, i, o) {
  if (i < 6) return null;
  const k = list[i], p = list[i - 1], tick = tickOf(), d = k.delta ?? 0, up = k.close > k.open;
  if (!k.volume || Math.abs(d) / k.volume * 100 < o.dpct || Math.sign(d) !== (up ? 1 : -1) || k.volume < o.vol) return null;
  const avg = list.slice(i - 5, i).reduce((a, x) => a + x.volume, 0) / 5; if (k.volume - avg < o.volInc) return null;
  if (Math.abs(k.close - k.open) / tick < o.body) return null;
  const ref = o.mode === "close" ? k.close : up ? k.high : k.low;
  if (up ? (ref - p.high) / tick < o.priceInc : (p.low - ref) / tick < o.priceInc) return null;
  const rows = fpSorted(k); if (!rows.length) return null;
  if (!rows.some(([, b, a]) => (up ? a - b : b - a) >= o.hdelta)) return null;
  let run = 0, best = 0;
  for (let j = 1; j < rows.length; j++) {   // diagonal: ask at p vs bid one row below (buyers), bid at p vs ask one row above (sellers)
    const ok = up ? rows[j][2] >= Math.max(1, rows[j - 1][1]) * o.imb / 100 : rows[j - 1][1] >= Math.max(1, rows[j][2]) * o.imb / 100;
    run = ok ? run + 1 : 0; best = Math.max(best, run);
  }
  return best >= o.nimb ? (up ? "up" : "down") : null;
}
return {
  name: "DC_STOP", shortName: "Stop Spotter", series: "price", calcParams: [], figures: [],
  calc: list => { const o = optsOf("DC_STOP"); return perBar("DC_STOP", JSON.stringify(o), list, (k, i) => ({ s: stopAt(list, i, o) })); },
  draw: ({ ctx, indicator, kLineDataList, visibleRange, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_STOP"), r = indicator.result, tick = tickOf(), fs = 10 * (bounding.textScale ?? 1);
    ctx.font = `600 ${fs}px ${FONT}`; ctx.textAlign = "center";
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const s = r[i]?.s; if (!s) continue; const k = kLineDataList[i], x = xAxis.convertToPixel(i), up = s === "up";
      const y = yAxis.convertToPixel(up ? k.high + 3 * tick : k.low - 3 * tick), c = up ? o.upColor : o.downColor;
      dcMarker(ctx, x, y, o.shape, c, 5); ctx.fillStyle = c; ctx.textBaseline = up ? "bottom" : "top";
      drawStudyLabel(bounding, up ? "STOP ▲" : "STOP ▼", x, up ? y - 7 : y + 7, fs, x, y);
    }
    return false;
  },
};
}

case "DC_DIV": {
// deep.js:221-253
// deep.js:44-56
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
function divergences(list, o) {
  const piv = zigzag(list, o.zz, o.zzv), cum = []; let c = 0; for (const k of list) { c += k.delta ?? 0; cum.push(c); }
  const legVol = (a, b) => { let s = 0; for (let i = a + 1; i <= b; i++) s += list[i].volume; return s; };
  const out = [];
  for (let n = 2; n < piv.length; n++) {
    const cur = piv[n], prev = piv[n - 2]; if (cur.hi !== prev.hi) continue;
    const newExt = cur.hi ? cur.p > prev.p : cur.p < prev.p; if (!newExt) continue;
    const hasDelta = list.slice(prev.i, cur.i + 1).some(k => k.delta);   // history without a buy / sell split cannot show a delta divergence
    const vd = legVol(piv[n - 1].i, cur.i) < legVol(piv[n - 3]?.i ?? 0, prev.i), dv = hasDelta && (cur.hi ? cum[cur.i] <= cum[prev.i] : cum[cur.i] >= cum[prev.i]);
    const want = o.show === "volume" ? vd : o.show === "delta" ? dv : vd && dv;
    if (!want && o.show !== "any") continue;
    if (o.show === "any" && !vd && !dv) continue;
    out.push({ i: cur.i, hi: cur.hi, p: cur.p, text: vd && dv ? "VDD" : vd ? "VD" : "DV" });
  }
  return out;
}
return {
  prepare: (list, o) => ({ev:divergences(list, o)}),
  name: "DC_DIV", shortName: "Divergence Detector", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, visibleRange, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_DIV"), tick = tickOf(), scale = bounding.textScale ?? 1;
    const divMemo = prepared, half = 7.5 * scale;
    ctx.font = `600 ${o.textSize * scale}px ${FONT}`; ctx.textAlign = "center";
    for (const e of divMemo.ev) {
      if (e.i < visibleRange.from || e.i > visibleRange.to) continue;
      const x = xAxis.convertToPixel(e.i), y = yAxis.convertToPixel(e.hi ? e.p + o.offset * tick : e.p - o.offset * tick), w = ctx.measureText(e.text).width + 8 * scale;
      const bg = e.hi ? o.bearBg : o.bullBg, target = e.hi ? y - half : y + half;
      const center = boxCenter(bounding, x - w / 2, x + w / 2, target, half, x, y, bg);
      if (center === null) continue;
      const top = e.hi ? y - 2 * half : y;
      ctx.fillStyle = bg; ctx.fillRect(x - w / 2, top + (center - target), w, half * 2);
      ctx.fillStyle = o.textColor; ctx.textBaseline = "middle"; ctx.fillText(e.text, x, center);
    }
    return false;
  },
};
}

case "DC_UA": {
// deep.js:257-291
function unfinished(list, o) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const rows = fpSorted(list[i]); if (rows.length < 2) continue;
    const top = rows[rows.length - 1], bot = rows[0];
    if (top[1] >= o.minVol) out.push({ i, p: top[0], hi: true });
    if (bot[2] >= o.minVol) out.push({ i, p: bot[0], hi: false });
  }
  for (const u of out) {
    const day = sessStart(list[u.i].timestamp / 1000, false);
    for (let j = u.i + 1; j < list.length; j++) {
      if (o.dayReset && sessStart(list[j].timestamp / 1000, false) !== day) { u.end = j; u.reset = true; break; }
      if (u.hi ? list[j].high > u.p : list[j].low < u.p) { u.end = j; break; }
    }
  }
  return out;
}
return {
  prepare: (list, o) => ({z:unfinished(list, o)}),
  name: "DC_UA", shortName: "Unfinished Auction", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_UA"), l = kLineDataList, tick = tickOf();
    const uaMemo = prepared;
    for (const u of uaMemo.z) {
      if (u.i > visibleRange.to || (u.end != null && u.end < visibleRange.from)) continue;
      if (o.onlyOpen && u.end != null && !u.reset) continue;
      const x0 = xAxis.convertToPixel(u.i) - barSpace.bar / 2, x1 = o.extend ? (u.end != null && o.stopAtTouch ? xAxis.convertToPixel(u.end) : bounding.width) : x0 + barSpace.bar;
      const y0 = yAxis.convertToPixel(u.p + tick / 2), y1 = yAxis.convertToPixel(u.p - tick / 2), c = u.hi ? o.highColor : o.lowColor, y = yAxis.convertToPixel(u.p);
      if (o.rect) { ctx.fillStyle = rgba(c, o.bg ? o.opacity : 0); ctx.fillRect(x0, y0, barSpace.bar, y1 - y0); ctx.strokeStyle = c; ctx.strokeRect(x0 + 0.5, y0 + 0.5, barSpace.bar - 1, y1 - y0 - 1); }
      ctx.strokeStyle = rgba(c, u.end != null ? 0.45 : 0.95); ctx.lineWidth = o.width; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.lineWidth = 1;
    }
    return false;
  },
};
}

case "DC_AGAP": {
// deep.js:295-328
function auctionGaps(list, o) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let rows = fpSorted(list[i]); if (o.intrabar) rows = rows.slice(1, -1);
    for (const side of ["buy", "sell"]) {
      let start = -1;
      for (let j = 0; j <= rows.length; j++) {
        const r = rows[j], ok = r && (side === "buy" ? r[1] <= o.thr && r[2] >= o.minTick : r[2] <= o.thr && r[1] >= o.minTick);
        if (ok && start < 0) start = j;
        if (!ok && start >= 0) { if (j - start >= o.minRun) out.push({ i, side, lo: rows[start][0], hi: rows[j - 1][0] }); start = -1; }
      }
    }
  }
  for (const g of out) for (let j = g.i + 1; j < list.length; j++) if (list[j].low <= g.hi && list[j].high >= g.lo) { g.hit = j; break; }
  return out;
}
return {
  prepare: (list, o) => ({z:auctionGaps(list, o)}),
  name: "DC_AGAP", shortName: "Auction Gap Tracker", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, xAxis, yAxis }) => {
    const o = optsOf("DC_AGAP"), l = kLineDataList, tick = tickOf();
    const agMemo = prepared;
    for (const g of agMemo.z) {
      if (g.hit != null && !o.triggered) continue;
      if (g.i > visibleRange.to || g.i + o.ext < visibleRange.from) continue;
      const x0 = xAxis.convertToPixel(g.i) - barSpace.bar / 2, x1 = xAxis.convertToPixel(g.i + o.ext) + barSpace.bar / 2;
      const y0 = yAxis.convertToPixel(g.hi + tick / 2), y1 = yAxis.convertToPixel(g.lo - tick / 2), c = g.hit != null ? (g.side === "buy" ? o.buyTrig : o.sellTrig) : (g.side === "buy" ? o.buyColor : o.sellColor);
      ctx.fillStyle = rgba(c, g.hit != null ? 0.12 : 0.28); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = rgba(c, 0.9); ctx.lineWidth = o.width; ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1); ctx.lineWidth = 1;
    }
    return false;
  },
};
}

case "DC_VSWING": {
// deep.js:332-365
// deep.js:44-56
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
function swingLegs(list, o) {
  const piv = zigzag(list, o.zz, o.zzv), tick = tickOf(), legs = [];
  for (let n = 1; n < piv.length; n++) {
    const a = piv[n - 1], b = piv[n]; let v = 0, d = 0; for (let i = a.i + 1; i <= b.i; i++) { v += list[i].volume; d += list[i].delta ?? 0; }
    const ticks = Math.max(1, Math.round(Math.abs(b.p - a.p) / tick)); legs.push({ a, b, v, d, ticks, vpt: v / ticks });
  }
  legs.forEach((g, n) => {
    const prev = legs.slice(Math.max(0, n - 6), n); if (prev.length < 3) return;
    const avgVpt = prev.reduce((s, x) => s + x.vpt, 0) / prev.length, avgT = prev.reduce((s, x) => s + x.ticks, 0) / prev.length;
    if (g.vpt <= avgVpt * o.noe && g.ticks >= avgT) g.tag = "NOE"; else if (g.vpt >= avgVpt * o.nor && g.ticks <= avgT) g.tag = "NOR";
  });
  return legs;
}
return {
  prepare: (list, o) => ({legs:swingLegs(list, o)}),
  name: "DC_VSWING", shortName: "Volume Swing", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, visibleRange, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_VSWING"), scale = bounding.textScale ?? 1;
    const vsMemo = prepared, lh = (o.textSize + 2) * scale;
    ctx.font = `${o.textSize * scale}px ${FONT}`; ctx.textAlign = "center";
    for (const g of vsMemo.legs) {
      if (g.b.i < visibleRange.from - 1 || g.a.i > visibleRange.to) continue;
      const up = g.b.hi, xa = xAxis.convertToPixel(g.a.i), xb = xAxis.convertToPixel(g.b.i), ya = yAxis.convertToPixel(g.a.p), yb = yAxis.convertToPixel(g.b.p);
      ctx.strokeStyle = up ? o.upColor : o.downColor; ctx.lineWidth = o.width; ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke(); ctx.lineWidth = 1;
      const lines = [o.lVol && `V ${fmtV(g.v)}`, o.lDelta && `Δ ${g.d >= 0 ? "+" : ""}${fmtV(g.d)}`, o.lVpt && `${g.vpt.toFixed(0)}/t`, o.lExt && `${g.ticks}t`, g.tag].filter(Boolean);
      let shift = 0;
      if (bounding.labelSlots && lines.length) {
        // Giữ các dòng thống kê cùng một chân sóng trong một ô duy nhất.
        let width = 0;
        for (const text of lines) width = Math.max(width, ctx.measureText(text).width);
        const half = (lines.length * lh - 2 * scale) / 2, target = yb + (up ? -1 : 1) * (4 + half);
        const center = boxCenter(bounding, xb - width / 2, xb + width / 2, target, half, xb, yb, ctx.strokeStyle);
        if (center === null) continue;
        shift = center - target;
      }
      lines.forEach((t, j) => {
        ctx.fillStyle = t === g.tag ? o.tagColor : t.startsWith("Δ") ? (g.d >= 0 ? o.upColor : o.downColor) : (light ? "#333" : "#c1c1c1");
        ctx.textBaseline = up ? "bottom" : "top"; ctx.fillText(t, xb, shift + (up ? yb - 4 - (lines.length - 1 - j) * lh : yb + 4 + j * lh));
      });
    }
    return false;
  },
};
}

case "DC_RATIO": {
// deep.js:369-384
const ratios = k => { const r = fpSorted(k); if (r.length < 2) return null; const t = r[r.length - 1], t2 = r[r.length - 2], b = r[0], b2 = r[1]; return { hi: t2[2] / Math.max(1, t[2]), lo: b2[1] / Math.max(1, b[1]) }; };
return {
  name: "DC_RATIO", shortName: "Ratio Highlight", series: "price", calcParams: [], figures: [],
  calc: list => perBar("DC_RATIO", "", list, k => ratios(k) || {}),
  draw: ({ ctx, indicator, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_RATIO"), r = indicator.result, fs = 9 * (bounding.textScale ?? 1);
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const k = kLineDataList[i], q = r[i]; if (!q || q.hi == null) continue;
      const bear = k.close < k.open, v = bear ? q.hi : q.lo; if (k.close === k.open || v < o.min || (o.max > 0 && v > o.max)) continue;
      const x = xAxis.convertToPixel(i), y = yAxis.convertToPixel(bear ? k.high : k.low), w = Math.max(4, barSpace.bar);
      ctx.fillStyle = rgba(bear ? o.askColor : o.bidColor, o.opacity); ctx.fillRect(x - w / 2, y - 3, w, 6);
      if (barSpace.bar >= 24) { ctx.font = `${fs}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = bear ? "bottom" : "top"; drawStudyLabel(bounding, v.toFixed(1), x, bear ? y - 4 : y + 4, fs, x, y, 2); }
    }
    return false;
  },
};
}

case "DC_STATS": {
// deep.js:388-417
// deep.js:369-369
const ratios = k => { const r = fpSorted(k); if (r.length < 2) return null; const t = r[r.length - 1], t2 = r[r.length - 2], b = r[0], b2 = r[1]; return { hi: t2[2] / Math.max(1, t[2]), lo: b2[1] / Math.max(1, b[1]) }; };
function cot(k) {
  const T = typeof TICKS !== "undefined" ? TICKS : [], t0 = k.timestamp / 1000, span = (typeof tf !== "undefined" && tf >= 1440 ? 86400 : (typeof tf !== "undefined" ? tf : 1) * 60);
  let lo = 0, hi = T.length; while (lo < hi) { const m = (lo + hi) >> 1; T[m][0] < t0 ? lo = m + 1 : hi = m; }
  let cHi = null, cLo = null;
  for (let i = lo; i < T.length && T[i][0] < t0 + span; i++) { const [, p, s, b] = T[i]; if (p >= k.high) cHi = 0; if (p <= k.low) cLo = 0; if (cHi != null) cHi += b ? s : -s; if (cLo != null) cLo += b ? s : -s; }
  return { cHi, cLo };
}
return {
  name: "DC_STATS", shortName: "On Candle Stats", series: "price", calcParams: [], figures: [],
  calc: () => [],
  prepare:(bars,o)=>o.ratio || o.cot ? bars.map(k=>({q:o.ratio?ratios(k):null,c:o.cot?cot(k):null})) : null,
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    const o = optsOf("DC_STATS"); if (barSpace.bar < o.minBar) { noteFor(ctx, bounding, "DC_STATS", `On Candle Stats: zoom in — shown when a bar is ${o.minBar}px wide or more`); return false; }
    noteFor(ctx, bounding, "DC_STATS", null);
    const tick = tickOf(), scale = bounding.textScale ?? 1, fs = Math.max(o.minFont, Math.min(o.font, barSpace.bar / 5)) * scale;
    const lh = fs + 3 * scale, w = Math.min(barSpace.bar - 2, 74 * scale), withNames = barSpace.bar >= 56;
    ctx.font = `${fs}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let i = Math.max(0, visibleRange.from); i < Math.min(kLineDataList.length, visibleRange.to); i++) {
      const k = kLineDataList[i], d = k.delta ?? 0, q = prepared?.[i].q, c = prepared?.[i].c;
      const rows = [o.vol && ["Vol", fmtV(k.volume)], o.delta && ["Δ", (d >= 0 ? "+" : "") + fmtV(d), d], o.dpct && ["Δ%", k.volume ? (d / k.volume * 100).toFixed(0) + "%" : "—", d],
        o.ratio && q && ["R", (k.close < k.open ? q.hi : q.lo).toFixed(1)], o.ext && ["Rng", Math.round((k.high - k.low) / tick) + "t"],
        o.cot && c.cHi != null && ["COT H", fmtV(c.cHi), c.cHi], o.cot && c.cLo != null && ["COT L", fmtV(c.cLo), c.cLo]].filter(Boolean);
      if (!rows.length) continue;
      const x = xAxis.convertToPixel(i), h = rows.length * lh + 4 * scale;
      const below = o.place === "low" || (o.place === "slope" && k.close >= k.open) || (o.place === "delta" && d >= 0);
      const y0 = below ? yAxis.convertToPixel(k.low - o.offset * tick) + 2 : yAxis.convertToPixel(k.high + o.offset * tick) - h - 2;
      ctx.fillStyle = light ? "rgba(255,255,255,.86)" : "rgba(28,28,28,.86)"; ctx.fillRect(x - w / 2, y0, w, h);
      rows.forEach(([lab, v, s], j) => {
        ctx.fillStyle = s == null || !o.colorDelta ? (light ? "#333" : "#c1c1c1") : s >= 0 ? COL.up : COL.down;
        const text = withNames ? `${lab} ${v}` : v, y = y0 + 2 * scale + lh * j + lh / 2;
        if (scale > 1) ctx.fillText(text, x, y, w);
        else ctx.fillText(text, x, y);
      });
    }
    return false;
  },
};
}

case "DC_MSTAT": {
// deep.js:651-671
return {
  name: "DC_MSTAT", shortName: "Market Statistics", series: "price", calcParams: [], figures: [],
  calc: () => [],
  prepare: (_bars,o) => {
    const T=TICKS; if(!T.length)return null;
    const edges = []; for (let x = o.from; x < o.to && o.step > 0; x += o.step) edges.push(x);
    const days = new Map(), all = [];
    for (const [t, , s] of T) { const d = sessStart(t, false); let r = days.get(d); if (!r) { r = new Array(edges.length).fill(0); days.set(d, r); } const b = edges.findLastIndex(e => s >= e); if (b >= 0) r[b]++; all.push(s); }
    all.sort((a, b) => a - b);
    const pct = all[Math.min(all.length - 1, Math.floor(all.length * o.pct / 100))], nd = days.size || 1;
    const rows = edges.map((e, b) => { let sum = 0, mx = 0; for (const r of days.values()) { sum += r[b]; mx = Math.max(mx, r[b]); } return [`${e}–${e + o.step}`, (sum / nd).toFixed(0), mx]; });
    return {rows,nd,pct};
  },
  draw: ({ctx,bounding}) => {
    if(!prepared)return false;
    const {rows,nd,pct}=prepared,o=optsOf('DC_MSTAT');
    const scale = bounding.textScale ?? 1, lh = (o.font + 4) * scale, h = (rows.length + 3) * lh + 8 * scale;
    const x = 8, y = bounding.height - h - 8, tx = x + 8 * scale, ty = y + 4 * scale;
    const footer = `${o.pct}th percentile: ${pct} lots → big trades ≥ ${pct}`;
    ctx.font = `${o.font * scale}px ${FONT}`;
    const w = scale === 1 ? 190 : Math.max(190 * scale, ctx.measureText(footer).width + 16 * scale);
    bounding.labelSlots?.reserve(x, x + w, y, y + h);
    ctx.fillStyle = light ? "rgba(255,255,255,.9)" : "rgba(24,24,24,.9)"; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = light ? "#333" : "#c1c1c1"; ctx.textBaseline = "top"; ctx.textAlign = "left";
    ctx.fillText(`Prints by size · ${nd} day${nd > 1 ? "s" : ""}`, tx, ty);
    ctx.fillText("Size        AVG/day   Max", tx, ty + lh);
    rows.forEach(([r, a, m], i) => ctx.fillText(`${r.padEnd(11)} ${String(a).padStart(7)} ${String(m).padStart(6)}`, tx, ty + lh * (i + 2)));
    ctx.fillStyle = COL.amber; ctx.fillText(footer, tx, ty + lh * (rows.length + 2));
    return false;
  },
};
}

default: return undefined;
}
}
