// Indicator-only extraction from the verified TrueVision NQ client. No application bootstrap or live actions.
import { px, fmtV, rgba, label, sessStart, levelVal, visIdx, dashOf, FONT } from "./format.js";
import { drawStudyLabel } from '../study-text';

export function footprintKernel(id, env) {
const { fpRows, tickOf, optsOf, sessStats, light, list, prepared } = env;
switch (id) {
case "TV_CLUSTER": {
// atas.js:156-190
return {
  name: "TV_CLUSTER", shortName: "Cluster Search", series: "price", calcParams: [], figures: [],
  calc: () => [],
  prepare: (bars,o) => {
    const step = tickOf() * Math.max(1, o.levels), hits = [];
    for (let i = 0; i < bars.length; i++) {
      const k = bars[i], up = k.close >= k.open;
      if ((o.candle === "bull" && !up) || (o.candle === "bear" && up)) continue;
      const rows = fpRows(k, step); let best = null;
      for (const [p, r] of rows) {
        const v = levelVal(r, o.type), av = o.type === "delta" ? (o.min >= 0 ? v : -v) : v, lim = Math.abs(o.min);
        if (av < lim || (o.max > 0 && av > o.max)) continue;
        const top = Math.max(k.open, k.close), bot = Math.min(k.open, k.close), mid = p + step / 2;
        if ((o.where === "body" && (mid > top || mid < bot)) || (o.where === "upper" && mid <= top) || (o.where === "lower" && mid >= bot)) continue;
        if (o.onlyMax) { if (!best || Math.abs(v) > Math.abs(best.v)) best = { i, p, v }; } else hits.push({ i, p, v });
      }
      if (best) hits.push(best);
    }
    return hits;
  },
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    const o=optsOf('TV_CLUSTER'), step=tickOf()*Math.max(1,o.levels), [a,b]=visIdx(kLineDataList,visibleRange);
    const scale = bounding.textScale ?? 1;
    let lo=0,hi=prepared.length;while(lo<hi){const m=(lo+hi)>>>1;if(prepared[m].i<a)lo=m+1;else hi=m}
    let end=lo,mx=1;while(end<prepared.length && prepared[end].i<b){mx=Math.max(mx,Math.abs(prepared[end].v));end++}
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let i=lo;i<end;i++) { const h=prepared[i];
      const x = xAxis.convertToPixel(h.i), y = yAxis.convertToPixel(h.p + step / 2); if (y < -20 || y > bounding.height + 20) continue;
      const r = o.sizeMode === "auto" ? o.size * (0.45 + 0.55 * Math.sqrt(Math.abs(h.v) / mx)) : o.size, c = o.byDelta ? (h.v >= 0 ? o.posColor : o.negColor) : o.color;
      ctx.fillStyle = rgba(c, o.alpha); ctx.strokeStyle = rgba(c, 1);
      ctx.beginPath();
      if (o.shape === "rect") ctx.rect(x - r, y - r * 0.6, r * 2, r * 1.2);
      else if (o.shape === "ellipse") ctx.ellipse(x, y, Math.max(r, barSpace.bar / 2), r * 0.6, 0, 0, Math.PI * 2);
      else ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      if (o.text && r >= 7) { ctx.fillStyle = o.textColor; ctx.font = `600 ${Math.min(11, r) * scale}px ${FONT}`; ctx.fillText(fmtV(h.v), x, y + 0.5); }
    }
    return false;
  },
};
}

case "TV_STACKED": {
// atas.js:193-233
function stackedZones(list, o) {
  const tick = tickOf();
  const zones = [], f = n => +n.toFixed(6);
  list.forEach((k, i) => {
    const rows = fpRows(k, tick); if (rows.size < o.stack) return;
    const get = p => rows.get(f(p)) || rows.get(p) || [0, 0], ps = [...rows.keys()].sort((x, y) => x - y);
    for (const side of ["ask", "bid"]) {
      let run = [];
      const flush = () => { if (run.length >= o.stack) zones.push({ i, side, lo: run[0], hi: run[run.length - 1] + tick, end: null }); run = []; };
      for (const p of ps) {
        const [bv, av] = get(p), imb = side === "ask" ? av >= o.minVol && av >= o.ratio * Math.max(1, get(p - tick)[0]) : bv >= o.minVol && bv >= o.ratio * Math.max(1, get(p + tick)[1]);
        if (imb && (!run.length || Math.abs(p - run[run.length - 1] - tick) < 1e-9)) run.push(p); else { flush(); if (imb) run.push(p); }
      }
      flush();
    }
  });
  for (const z of zones) for (let j = z.i + 1; j < list.length; j++) if (list[j].low < z.hi && list[j].high > z.lo) { z.end = j; break; }
  return zones;
}
return {
  prepare: (list, o) => (stackedZones(list,o)),
  name: "TV_STACKED", shortName: "Stacked Imbalance", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    if (!kLineDataList.length) return false;
    const o = optsOf("TV_STACKED"), [, b] = visIdx(kLineDataList, visibleRange);
    let zs = prepared.filter(z => z.i < b && (z.end == null || o.showTouched));
    zs = zs.slice(-o.maxZones);
    for (const z of zs) {
      const xN = o.extendBars > 0 ? xAxis.convertToPixel(z.i + o.extendBars) + barSpace.bar / 2 : bounding.width;   // extend X bars (0 = to the right edge)
      const x0 = xAxis.convertToPixel(z.i) - barSpace.bar / 2, x1 = z.end != null && o.stopAtTouch ? Math.min(xAxis.convertToPixel(z.end), o.extend ? xN : x0 + barSpace.bar) : o.extend ? xN : x0 + barSpace.bar;
      if (x1 < 0) continue;
      const y0 = yAxis.convertToPixel(z.hi), y1 = yAxis.convertToPixel(z.lo), c = z.side === "ask" ? o.askColor : o.bidColor, a = z.end != null ? o.alpha * 0.5 : o.alpha;
      ctx.fillStyle = rgba(c, a); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = rgba(c, Math.min(1, a * 3)); ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
    }
    return false;
  },
};
}

case "TV_MAXLV": {
// atas.js:236-261
return {
  name: "TV_MAXLV", shortName: "Max Levels", series: "price", calcParams: [], figures: [],
  calc: () => [],
  prepare: (bars,o) => {
    const step=tickOf()*Math.max(1,o.levels);
    const max=rows=>{let best=null;for(const [p,r] of rows){const v=levelVal(r,o.type);if(!best||v>best.v)best={p,v}}return best};
    if(o.mode==='session')return max((sessStats()?.profile??[]).map(([p,b,a])=>[p,[b,a]]));
    return bars.map(k=>max(fpRows(k,step)));
  },
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    const o = optsOf("TV_MAXLV"), step = tickOf() * Math.max(1, o.levels);
    const fs = 10 * (bounding.textScale ?? 1);
    ctx.font = `600 ${fs}px ${FONT}`; ctx.textBaseline = "middle";
    if (o.mode === "session") {
      const best=prepared; if(!best)return false;
      const y = yAxis.convertToPixel(best.p); ctx.strokeStyle = o.color; ctx.lineWidth = o.width; ctx.setLineDash(dashOf(o.style));
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      if (o.value) label(bounding, 70, y, `Max ${o.type} ${fmtV(best.v)} @ ${px(best.p)}`, rgba(o.color, 0.9), "#111");
      return false;
    }
    const [a, b] = visIdx(kLineDataList, visibleRange);
    for (let i = a; i < b; i++) {
      const best=prepared[i];
      if (!best) continue;
      const x = xAxis.convertToPixel(i), y = yAxis.convertToPixel(best.p + step / 2), w = Math.max(4, barSpace.bar / 2);
      const end = o.extendBar ? x + w + barSpace.bar : x + w;
      ctx.strokeStyle = o.color; ctx.lineWidth = o.width; ctx.beginPath(); ctx.moveTo(x - w, y); ctx.lineTo(end, y); ctx.stroke(); ctx.lineWidth = 1;
      if (o.value && barSpace.bar >= 28) {
        const anchor = bounding.rightOffset === undefined ? x + w : end;
        ctx.fillStyle = o.color; ctx.textAlign = "left"; drawStudyLabel(bounding, fmtV(best.v), anchor + 2, y, fs, anchor, y, 2);
      }
    }
    return false;
  },
};
}

case "TV_VOLFILTER": {
// atas.js:386-402
return {
  name: "TV_VOLFILTER", shortName: "Bar's Volume Filter", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, xAxis, yAxis }) => {
    const o = optsOf("TV_VOLFILTER"), [a, b] = visIdx(kLineDataList, visibleRange), half = Math.max(2, barSpace.bar / 2);
    for (let i = a; i < b; i++) {
      const k = kLineDataList[i], d = k.delta ?? 0, v = o.type === "delta" ? d : o.type === "absDelta" ? Math.abs(d) : o.type === "ask" ? (k.volume + d) / 2 : o.type === "bid" ? (k.volume - d) / 2 : k.volume;
      const av = o.type === "delta" ? (o.min >= 0 ? v : -v) : v;
      if (av < Math.abs(o.min) || (o.max > 0 && av > o.max)) continue;
      const x = xAxis.convertToPixel(i), yh = yAxis.convertToPixel(k.high), yl = yAxis.convertToPixel(k.low), c = o.byDelta ? (d >= 0 ? o.posColor : o.negColor) : o.color;
      if (o.mode === "box") { ctx.strokeStyle = c; ctx.lineWidth = o.width; ctx.strokeRect(x - half - 1, yh - 3, half * 2 + 2, yl - yh + 6); ctx.lineWidth = 1; }
      else if (o.mode === "fill") { ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(x - half, yh, half * 2, yl - yh); }
      else { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, k.close >= k.open ? yl + 7 : yh - 7, 3, 0, Math.PI * 2); ctx.fill(); }
    }
    return false;
  },
};
}

case "TV_DDIV": {
// atas.js:110-123
return {
  name: "TV_DDIV", shortName: "Delta divergence", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList: l, visibleRange, xAxis, yAxis }) => {
    const o = optsOf("TV_DDIV");
    for (let i = Math.max(0, visibleRange.from); i < Math.min(l.length, visibleRange.to); i++) {
      const k = l[i], d = k.delta ?? 0; if (!d || k.close === k.open || Math.abs(d) < o.min) continue;
      const up = k.close > k.open; if (up === d > 0) continue;
      const x = xAxis.convertToPixel(i), y = up ? yAxis.convertToPixel(k.high) - o.size - 4 : yAxis.convertToPixel(k.low) + o.size + 4;
      ctx.fillStyle = up ? o.bear : o.bull; ctx.beginPath(); ctx.arc(x, y, o.size, 0, Math.PI * 2); ctx.fill();
    }
    return false;
  },
};
}

case "TV_CSTAT": {
// orderflow2.js:72-104
// ---------- Cluster Statistic: one row per measure, a cell per bar, shaded by size ----------
const CSTAT_ROWS = [["vol", "Volume"], ["delta", "Delta"], ["dpct", "Delta %"], ["sdelta", "Session Δ"]];
return {
  name: "TV_CSTAT", shortName: "Cluster Statistic", series: "normal", calcParams: [], figures: [], minValue: 0, maxValue: 1,
  calc: list => {
    let key = null, run = 0;
    return list.map(k => {
      const s = sessStart(k.timestamp / 1000, false); if (s !== key) { key = s; run = 0; }
      const d = k.delta ?? 0; run += d;
      return { vol: k.volume, delta: d, dpct: k.volume ? d / k.volume * 100 : 0, sdelta: run };
    });
  },
  draw: ({ ctx, indicator, visibleRange, bounding, barSpace, xAxis }) => {
    const o = optsOf("TV_CSTAT"), res = indicator.result, rows = CSTAT_ROWS.filter(([k]) => o[k] !== false); if (!rows.length) return false;
    const h = bounding.height / rows.length, w = Math.max(1, barSpace.bar), from = Math.max(0, visibleRange.from), to = Math.min(res.length, visibleRange.to);
    const scale = bounding.textScale ?? 1, showValues = w >= 30 && h >= 12 * scale;
    ctx.font = `${10 * scale}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    rows.forEach(([k], r) => {
      let mx = 1e-9; for (let i = from; i < to; i++) mx = Math.max(mx, Math.abs(res[i]?.[k] ?? 0));
      for (let i = from; i < to; i++) {
        const v = res[i]?.[k] ?? 0, f = Math.min(1, Math.abs(v) / mx), x = xAxis.convertToPixel(i) - w / 2;
        ctx.fillStyle = k === "vol" ? rgba(o.volColor, 0.12 + 0.75 * f) : rgba(v >= 0 ? o.posColor : o.negColor, 0.12 + 0.75 * f);
        ctx.fillRect(x + 0.5, r * h + 1, w - 1, h - 2);
        if (showValues) {
          ctx.fillStyle = f > 0.6 ? "#111" : light ? "#333" : "#ddd";
          const text = k === "dpct" ? `${v.toFixed(0)}%` : fmtV(v);
          if (scale > 1) ctx.fillText(text, x + w / 2, r * h + h / 2, w - 1);
          else ctx.fillText(text, x + w / 2, r * h + h / 2);
        }
      }
    });
    ctx.textAlign = "left";
    rows.forEach(([, label], r) => {   // row names on a backing so they stay readable over the cells
      const tw = ctx.measureText(label).width + 8 * scale; ctx.fillStyle = light ? "rgba(255,255,255,.85)" : "rgba(22,22,22,.85)"; ctx.fillRect(2, r * h + h / 2 - 7 * scale, tw, 14 * scale);
      ctx.fillStyle = light ? "#333" : "#c1c1c1"; ctx.fillText(label, 2 + 4 * scale, r * h + h / 2);
    });
    return false;
  },
};
}

default: return undefined;
}
}
