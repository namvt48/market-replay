// Indicator-only extraction from the verified TrueVision NQ client. No application bootstrap or live actions.
import { rgba, weekKey, sessStart, L_, niceBar } from "./format.js";

export function panesKernel(id, env) {
const { TICKS, barSec, optsOf, light, endTime, list } = env;
switch (id) {
case "TV_DELTA": {
// atas.js:54-73
return {
  name: "TV_DELTA", shortName: "Delta", series: "volume", precision: 0, calcParams: [], shouldFormatBigNumber: true,
  figures: [{ key: "d", title: "Δ: ", type: "line" }, { key: "s", title: "", type: "line" }, { key: "z", title: "", type: "line" }], styles: { lines: [0, 1, 2].map(() => ({ color: "rgba(0,0,0,0)", size: 1, style: "solid", smooth: false, dashedValue: [2, 2] })) },   // drawn below; "d" gives the legend its value, "z" keeps 0 in the scale
  calc: list => { const o = optsOf("TV_DELTA"); return list.map(k => { const d = k.delta ?? 0; const v = o.mode === "percent" ? (k.volume ? Math.round(d / k.volume * 100) : 0) : d; return { d: v, s: o.style === "simple" ? Math.abs(v) : v, z: 0 }; }); },
  // bars up / down from a zero line; the strength of the colour follows the size of the delta (small ones dimmed)
  draw: ({ ctx, indicator, visibleRange, barSpace, xAxis, yAxis, bounding }) => {
    const o = optsOf("TV_DELTA"), r = indicator.result, y0 = Math.round(yAxis.convertToPixel(0)) + 0.5, w = Math.max(1, (barSpace.gapBar ?? barSpace.bar * 0.8) * 0.82);
    let mx = 1; for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) mx = Math.max(mx, Math.abs(r[i]?.d || 0));
    const simple = o.style === "simple", kl = list;
    ctx.strokeStyle = light ? "rgba(0,0,0,.18)" : "rgba(255,255,255,.14)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(bounding.width, y0); ctx.stroke();
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const d = r[i]?.d || 0; if (!d) continue;
      const small = Math.abs(d) < o.min, a = small ? 0.22 : o.alpha * (0.45 + 0.55 * Math.abs(d) / mx), k = kl[i];
      const div = o.div && k && k.close !== k.open && (k.close > k.open) !== (d > 0);   // the candle closed one way, the delta went the other
      const col = div ? o.divColor : d >= 0 ? o.up : o.down;
      niceBar(ctx, xAxis.convertToPixel(i) - w / 2, w, yAxis.convertToPixel(simple ? Math.abs(d) : d), y0, col, div ? Math.max(a, 0.85) : a, o);
    }
    return false;
  },
};
}

case "TV_CVD": {
// atas.js:74-107
return {
  name: "TV_CVD", shortName: "CVD", series: "volume", precision: 0, calcParams: [], shouldFormatBigNumber: true,
  figures: [{ key: "cvd", title: "CVD: ", type: "line" }, { key: "hi", title: "", type: "line", noStyle: true }, { key: "lo", title: "", type: "line", noStyle: true }], styles: { lines: [L_("#f5c542", 1.4), L_("rgba(0,0,0,0)", 1), L_("rgba(0,0,0,0)", 1)] },   // hi, lo: the wicks in the scale
  calc: list => {
    const o = optsOf("TV_CVD"), candles = o.style === "candles";
    let run = 0, key = null;
    return list.map(k => {
      const t = k.timestamp / 1000, kk = o.reset === "session" ? sessStart(t, false) : o.reset === "rth" ? sessStart(t, true) : o.reset === "week" ? weekKey(t) : 0;
      if (kk !== key) { key = kk; run = 0; }
      const open = run; run += k.delta ?? 0;
      if (!candles) return { cvd: run };
      // The replay branch never enables live intra-bar CVD wicks (atas.js:81).
      return { cvd: run, open, hi: Math.max(open, run), lo: Math.min(open, run) };
    });
  },
  draw: ({ ctx, indicator, visibleRange, barSpace, xAxis, yAxis }) => {
    const o = optsOf("TV_CVD"), r = indicator.result; if (o.style !== "candles") return false;
    const w = Math.max(1, Math.round(barSpace.gapBar ?? barSpace.bar * 0.8));
    for (let i = Math.max(0, visibleRange.from); i < Math.min(r.length, visibleRange.to); i++) {
      const b = r[i]; if (b?.open == null) continue;
      const x = Math.round(xAxis.convertToPixel(i)), y0 = yAxis.convertToPixel(b.open), y1 = yAxis.convertToPixel(b.cvd), top = Math.round(Math.min(y0, y1));
      ctx.fillStyle = b.cvd >= b.open ? o.up : o.down;
      ctx.fillRect(x, Math.round(yAxis.convertToPixel(b.hi)), 1, Math.max(1, Math.round(yAxis.convertToPixel(b.lo) - yAxis.convertToPixel(b.hi))));
      ctx.fillRect(x - (w >> 1), top, w | 1, Math.max(1, Math.round(Math.max(y0, y1)) - top));
    }
    return true;
  },
};
}

case "TV_TAPE": {
// atas.js:334-356
return {
  name: "TV_TAPE", shortName: "Speed of Tape", series: "normal", precision: 1, calcParams: [20],
  figures: [{ key: "s", title: "Speed: ", type: "bar", baseValue: 0, styles: data => { const o = optsOf("TV_TAPE"), d = data.current.indicatorData || {}; return { color: d.hot ? o.hotColor : rgba(o.color, 0.6) }; } },
    { key: "avg", title: "Avg: ", type: "line" }],
  styles: { lines: [L_("#9699a5", 1)] },
  calc: (list, ind) => {
    const o = optsOf("TV_TAPE"), n = ind.calcParams[0], ticks = typeof TICKS !== "undefined" ? TICKS : [], out = [];
    let j = 0;
    list.forEach((k, i) => {
      const t0 = k.timestamp / 1000, t1 = Math.min(list[i + 1] ? list[i + 1].timestamp / 1000 : Math.max(t0 + 1, endTime), barSec() ? t0 + barSec() : Infinity);
      while (j < ticks.length && ticks[j][0] < t0) j++;
      let c = 0, v = 0; for (let q = j; q < ticks.length && ticks[q][0] < t1; q++) { c++; v += ticks[q][2]; }
      if (!c) { out.push({}); return; }
      const dur = Math.max(1, Math.min(t1 - t0, barSec() || t1 - t0));
      out.push({ s: (o.type === "volume" ? v : c) / dur });
    });
    return out.map((r, i) => {
      if (r.s == null) return r;
      const w = out.slice(Math.max(0, i - n), i).filter(x => x.s != null), avg = w.length ? w.reduce((a, b) => a + b.s, 0) / w.length : r.s;
      return { ...r, avg, hot: r.s >= avg * o.mult };
    });
  },
};
}

case "TV_BIDASK": {
// atas.js:359-364
return {
  name: "TV_BIDASK", shortName: "Bid Ask", series: "volume", precision: 0, calcParams: [], shouldFormatBigNumber: true,
  figures: [{ key: "ask", title: "Ask: ", type: "bar", baseValue: 0, styles: () => ({ color: rgba(optsOf("TV_BIDASK").askColor, 0.8) }) },
    { key: "bid", title: "Bid: ", type: "bar", baseValue: 0, styles: () => ({ color: rgba(optsOf("TV_BIDASK").bidColor, 0.8) }) }],
  calc: list => list.map(k => { const d = k.delta ?? 0, ask = (k.volume + d) / 2, bid = (k.volume - d) / 2; return { ask: Math.round(ask), bid: -Math.round(bid) }; }),
};
}

default: return undefined;
}
}
