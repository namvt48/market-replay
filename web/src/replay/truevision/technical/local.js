// Selected pure callbacks from TrueVision app.js:776-818 and deep.js:32-55, 674-808, 938-945.
const wmaAt = (a, n, i) => { if (i < n - 1) return null; let s = 0, w = 0; for (let j = 0; j < n; j++) { s += a[i - j] * (n - j); w += n - j; } return s / w; };
const trueRange = (list, i) => i ? Math.max(list[i].high - list[i].low, Math.abs(list[i].high - list[i - 1].close), Math.abs(list[i].low - list[i - 1].close)) : list[i].high - list[i].low;
const ma = (arr, n, type = "sma") => {   // moving average of an array (nulls skipped at the start)
  const out = new Array(arr.length).fill(null); let s = 0, e = null, q = [];
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]; if (v == null) continue;
    if (type === "ema") { e = e == null ? v : e + (v - e) * 2 / (n + 1); out[i] = e; continue; }
    q.push(v); s += v; if (q.length > n) s -= q.shift();
    if (q.length === n) out[i] = type === "wma" ? q.reduce((a, x, j) => a + x * (j + 1), 0) / (n * (n + 1) / 2) : s / n;
  }
  return out;
};
const midHL = (list, i, n) => { if (i < n - 1) return null; let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, list[j].high); l = Math.min(l, list[j].low); } return (h + l) / 2; };
export const linreg = (ys) => { const n = ys.length, sx = n * (n - 1) / 2, sxx = (n - 1) * n * (2 * n - 1) / 6; let sy = 0, sxy = 0; ys.forEach((y, x) => { sy += y; sxy += x * y; }); const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; return [a, b]; };
// Translate the x origin by one on every slide. Use this recurrence only when all
// sums and integer-weighted products are exact on a binary grid; otherwise keep
// the source's addition order (not just a numerically close regression).
function regressionEndpoints(list, {calcParams: [n]}) {
  if (list.length < n) return list.map(() => ({}));
  const sx = n * (n - 1) / 2, sxx = (n - 1) * n * (2 * n - 1) / 6;
  const denom = n * sxx - sx * sx, limit = Number.MAX_SAFE_INTEGER / n / n;
  const exact = list.every(({close}) => Number.isInteger(close * 1024) && Math.abs(close * 1024) < limit);
  let sy = 0, sxy = 0;
  return list.map(({close}, i) => {
    if (exact) {
      if (i >= n) { sy -= list[i - n].close; sxy -= sy; }
      sy += close; sxy += Math.min(i, n - 1) * close;
    }
    if (i < n - 1) return {};
    if (!exact) {
      sy = sxy = 0;
      for (let x = 0; x < n; x++) { const y = list[i - n + 1 + x].close; sy += y; sxy += x * y; }
    }
    const b = (n * sxy - sx * sy) / denom, a = (sy - b * sx) / n;
    return {v: a + b * (n - 1)};
  });
}
export function zigzag(list, mode, val, tick) {
  const out = []; if (!list.length) return out;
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
export const local = [
{ id: 'WMA', main: true, params: [21], calc: (list, ind) => { const c = list.map(k => k.close), n = ind.calcParams[0]; return list.map((_, i) => ({ wma: wmaAt(c, n, i) })); } },
{ id: 'HMA', main: true, params: [21], calc: (list, ind) => {
    const c = list.map(k => k.close), n = ind.calcParams[0], h = Math.max(1, Math.round(n / 2)), r = Math.max(1, Math.round(Math.sqrt(n)));
    const raw = c.map((_, i) => { const a = wmaAt(c, h, i), b = wmaAt(c, n, i); return a == null || b == null ? null : 2 * a - b; });
    return raw.map((_, i) => { const seg = raw.slice(Math.max(0, i - r + 1), i + 1); return { hma: seg.length < r || seg.some(v => v == null) ? null : wmaAt(seg, r, r - 1) }; });
  } },
{ id: 'VWMA', main: true, params: [20], calc: (list, ind) => { const n = ind.calcParams[0]; return list.map((_, i) => { if (i < n - 1) return {}; let pv = 0, v = 0; for (let j = i - n + 1; j <= i; j++) { pv += list[j].close * list[j].volume; v += list[j].volume; } return { v: v ? pv / v : null }; }); } },
{ id: 'ATR', main: false, params: [14], calc: (list, ind) => { const n = ind.calcParams[0]; let a = null; return list.map((_, i) => { const tr = trueRange(list, i); a = a == null ? tr : (a * (n - 1) + tr) / n; return { atr: i >= n - 1 ? a : null }; }); } },
{ id: 'DONCHIAN', main: true, params: [20], calc: (list, ind) => { const n = ind.calcParams[0]; return list.map((_, i) => { if (i < n - 1) return {}; let hi = -Infinity, lo = Infinity; for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, list[j].high); lo = Math.min(lo, list[j].low); } return { up: hi, dn: lo, mid: (hi + lo) / 2 }; }); } },
{ id: 'SUPERTREND', main: true, params: [10, 3], calc: (list, ind) => {
    const [n, m] = ind.calcParams; let atr = null, upper = null, lower = null, dir = 1;
    return list.map((k, i) => {
      const tr = trueRange(list, i); atr = atr == null ? tr : (atr * (n - 1) + tr) / n;
      const mid = (k.high + k.low) / 2, bu = mid + m * atr, bl = mid - m * atr, pc = i ? list[i - 1].close : k.close;
      upper = upper == null || bu < upper || pc > upper ? bu : upper; lower = lower == null || bl > lower || pc < lower ? bl : lower;
      if (k.close > upper) dir = 1; else if (k.close < lower) dir = -1;
      return { st: i < n ? null : dir > 0 ? lower : upper };
    });
  } },
{ id: 'DC_VWAPENV', main: true, params: [60], calc: (list, ind) => {
  const o = ind.options, n = Math.max(2, ind.calcParams[0]), q = []; let pv = 0, v = 0, pv2 = 0;
  return list.map(k => {
    const p = (k.high + k.low + k.close) / 3; q.push([p, k.volume]); pv += p * k.volume; pv2 += p * p * k.volume; v += k.volume;
    if (q.length > n) { const [pp, vv] = q.shift(); pv -= pp * vv; pv2 -= pp * pp * vv; v -= vv; }
    if (!v || q.length < n) return {};
    const m = pv / v, sd = Math.sqrt(Math.max(0, pv2 / v - m * m)), band = j => o.mode === "pct" ? m * o["m" + j] / 100 : sd * o["m" + j], r = { v: m };
    for (const j of [1, 2, 3]) if (o["b" + j]) { r["u" + j] = m + band(j); r["d" + j] = m - band(j); }
    return r;
  });
} },
{ id: 'DC_KELTNER', main: true, params: [20, 10, 2], calc: (list, ind) => {
  const [n, an, mult] = ind.calcParams, e = ma(list.map(k => k.close), n, "ema"), tr = list.map((k, i) => i ? Math.max(k.high - k.low, Math.abs(k.high - list[i - 1].close), Math.abs(k.low - list[i - 1].close)) : k.high - k.low), atr = ma(tr, an, "ema");
  return list.map((_, i) => e[i] == null || atr[i] == null ? {} : { m: e[i], u: e[i] + mult * atr[i], l: e[i] - mult * atr[i] });
} },
{ id: 'DC_ICHI', main: true, params: [9, 26, 52], calc: (list, ind) => {
    const [tn, kn, sn] = ind.calcParams;
    return list.map((k, i) => {
      const r = { t: midHL(list, i, tn), k: midHL(list, i, kn) }, j = i - kn;
      if (j >= 0) { const t = midHL(list, j, tn), kk = midHL(list, j, kn); if (t != null && kk != null) r.a = (t + kk) / 2; r.b = midHL(list, j, sn); }
      if (i + kn < list.length) r.c = list[i + kn].close;
      return r;
    });
  } },
{ id: 'DC_AROON', main: false, params: [25], calc: (list, ind) => {
  const n = ind.calcParams[0];
  return list.map((_, i) => { if (i < n) return {}; let hi = i, lo = i; for (let j = i - n; j <= i; j++) { if (list[j].high >= list[hi].high) hi = j; if (list[j].low <= list[lo].low) lo = j; } const u = 100 * (n - (i - hi)) / n, d = 100 * (n - (i - lo)) / n; return { u, d, o: u - d }; });
} },
{ id: 'DC_LINREG', main: true, params: [50], calc: regressionEndpoints },
{ id: 'DC_T3', main: true, params: [5, 7], calc: (list, ind) => {
  const [n, vf10] = ind.calcParams, vf = vf10 / 10, c = list.map(k => k.close), e1 = ma(c, n, "ema"), e2 = ma(e1, n, "ema"), e3 = ma(e2, n, "ema"), e4 = ma(e3, n, "ema"), e5 = ma(e4, n, "ema"), e6 = ma(e5, n, "ema");
  const c1 = -(vf ** 3), c2 = 3 * vf * vf + 3 * vf ** 3, c3 = -6 * vf * vf - 3 * vf - 3 * vf ** 3, c4 = 1 + 3 * vf + vf ** 3 + 3 * vf * vf;
  return list.map((_, i) => e6[i] == null ? {} : { v: c1 * e6[i] + c2 * e5[i] + c3 * e4[i] + c4 * e3[i] });
} },
{ id: 'DC_STDIFF', main: false, params: [10, 3], calc: (list, ind) => {
  const [n, mult] = ind.calcParams, tr = list.map((k, i) => i ? Math.max(k.high - k.low, Math.abs(k.high - list[i - 1].close), Math.abs(k.low - list[i - 1].close)) : k.high - k.low), atr = ma(tr, n, "ema");
  let up = null, dn = null, trend = 1;
  return list.map((k, i) => {
    if (atr[i] == null) return {};
    const m = (k.high + k.low) / 2, bu = m - mult * atr[i], bd = m + mult * atr[i], pc = list[i - 1]?.close ?? k.close;
    up = up == null || pc < up ? bu : Math.max(bu, up); dn = dn == null || pc > dn ? bd : Math.min(bd, dn);
    trend = k.close > dn ? 1 : k.close < up ? -1 : trend;
    return { v: k.close - (trend > 0 ? up : dn) };
  });
} },
{ id: 'DC_MOM', main: false, params: [10], calc: (list, ind) => list.map((k, i) => i >= ind.calcParams[0] ? { v: k.close - list[i - ind.calcParams[0]].close } : {}) },
{ id: 'DC_KST', main: false, params: [], calc: list => {
  const c = list.map(k => k.close), roc = n => c.map((v, i) => i >= n ? (v / c[i - n] - 1) * 100 : null);
  const r1 = ma(roc(10), 10), r2 = ma(roc(15), 10), r3 = ma(roc(20), 10), r4 = ma(roc(30), 15);
  const k = c.map((_, i) => r4[i] == null ? null : r1[i] + 2 * r2[i] + 3 * r3[i] + 4 * r4[i]), s = ma(k, 9);
  return c.map((_, i) => k[i] == null ? {} : { k: k[i], s: s[i] });
} },
{ id: 'DC_ICC', main: false, params: [7], calc: (list, ind) => {
  const a = ind.calcParams[0] / 100, p = list.map(k => (k.high + k.low) / 2), sm = p.map((_, i) => i >= 3 ? (p[i] + 2 * p[i - 1] + 2 * p[i - 2] + p[i - 3]) / 6 : p[i]), cyc = [];
  for (let i = 0; i < p.length; i++) cyc[i] = i < 7 ? (p[i] - 2 * (p[i - 1] ?? p[i]) + (p[i - 2] ?? p[i])) / 4 : (1 - a / 2) ** 2 * (sm[i] - 2 * sm[i - 1] + sm[i - 2]) + 2 * (1 - a) * cyc[i - 1] - (1 - a) ** 2 * cyc[i - 2];
  const v = cyc.map((c, i) => { if (i < 10) return null; const mx = Math.max(...cyc.slice(i - 9, i + 1).map(Math.abs)) || 1; return Math.tanh(c / mx * 3); });   // inverse Fisher = tanh
  return v.map((x, i) => x == null ? {} : { v: x, t: v[i - 1] ?? null });
} },
{ id: 'DC_STDEV', main: false, params: [20], calc: (list, ind) => {
  const n = ind.calcParams[0];
  return list.map((_, i) => { if (i < n - 1) return {}; const w = list.slice(i - n + 1, i + 1).map(k => k.close), m = w.reduce((a, b) => a + b, 0) / n; return { v: Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / n) }; });
} },
{ id: 'DC_STOCH', main: false, params: [14, 3, 3], calc: (list, ind) => {
  const [n, sk, sd] = ind.calcParams, raw = list.map((k, i) => { if (i < n - 1) return null; let h = -Infinity, l = Infinity; for (let j = i - n + 1; j <= i; j++) { h = Math.max(h, list[j].high); l = Math.min(l, list[j].low); } return h > l ? (k.close - l) / (h - l) * 100 : 50; });
  const K = ma(raw, sk), D = ma(K, sd); return list.map((_, i) => K[i] == null ? {} : { k: K[i], d: D[i] });
} },
{ id: 'DC_CHAIKIN', main: false, params: [], calc: list => { let ad = 0; return list.map(k => { const r = k.high - k.low; ad += r ? ((k.close - k.low) - (k.high - k.close)) / r * k.volume : 0; return { v: ad }; }); } },
{ id: 'VOL', main: false, params: [20], calc: (list, ind) => {
    const n = Math.max(1, ind.calcParams[0] || 20), m = ma(list.map(k => k.volume), n, ind.options.maType);
    return list.map((k, i) => { const d = k.delta ?? 0, buy = Math.max(0, (k.volume + d) / 2); return { v: k.volume, buy, sell: k.volume - buy, d, ma: ind.options.ma ? m[i] : null }; });
  } },
];
