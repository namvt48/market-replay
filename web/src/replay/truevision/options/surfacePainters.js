// Offline port of named chart functions only. No page runtime, transport, timers or storage.
import { drawStudyLabel } from '../study-text'
import { px, rgba, FONT, idxOf, gexLevels, tagLabel } from './drawing-math.js'
export function surfacePainters({S,replay,optsOf,tickOf,barSec,gexOf,gexSlices,gexSpotAt,etfRatio,TOP_TAGS,stripW,stripBar,noteFor}) {
const tagAt = (...args) => tagLabel(stripW(), ...args);
const GEX_METRIC = { gex: 0, vex: 1, cex: 2, dex: 3 };   // slice row: [gex, vex, cex, dex] in $M
const gexHm = t => new Date(t * 1000).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
const GEX_GRAD = [[0, [90, 40, 0]], [0.45, [200, 110, 20]], [0.8, [245, 170, 40]], [1, [255, 225, 120]]];
function gexColor(x, a) {
  x = Math.max(0, Math.min(1, x));
  for (let i = 1; i < GEX_GRAD.length; i++) {
    const [b, cb] = GEX_GRAD[i], [p, cp] = GEX_GRAD[i - 1];
    if (x <= b) { const f = (x - p) / (b - p), c = cp.map((v, j) => Math.round(v + (cb[j] - v) * f)); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }
  }
  return `rgba(255,225,120,${a})`;
}
// the right side of the GEX heatmap: the latest slice as a strike profile, its cumulative curve and the stamp
function gexSide(ctx, bounding, yAxis) {
  const g = gexOf(), o = optsOf("TV_GEXHEAT"), r = etfRatio(); if (!g?.slices?.length || !r) return;
  const mi = GEX_METRIC[o.metric], tick = tickOf(), val = row => row?.[mi] ?? null, th = o.thick;
  const slices = gexSlices(g), yOf = k => yAxis.convertToPixel(Math.round(+k * r / tick) * tick); if (!slices.length) return;
  const last = slices[slices.length - 1][1], ks = Object.keys(last).sort((a, b) => a - b), get = k => val(last[k]) || 0;
  const lmx = Math.max(1e-9, ...ks.map(k => Math.abs(get(k)))), W = stripW() ? stripBar() : o.profW, right = bounding.width - 2;
  if (o.profile) for (const k of ks) {
    const v = get(k), y = yOf(k); if (!v || y < -th || y > bounding.height + th) continue;
    const w = Math.abs(v) / lmx * W;
    ctx.fillStyle = o.colorMode === "sign" ? rgba(v >= 0 ? o.posColor : o.negColor, 0.85) : gexColor(0.55 + 0.45 * Math.abs(v) / lmx, 0.9);
    ctx.fillRect(right - w, y - th / 2 - 1, w, th + 2);
    if (o.values && !stripW() && Math.abs(v) / lmx >= 0.25) { ctx.fillStyle = o.textColor; ctx.font = `${10 * bounding.scale}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "bottom"; drawStudyLabel(bounding.canvas, `${+k} · ${v >= 0 ? "+" : ""}${v.toFixed(1)}M`, right - w - 4, y + 4 * bounding.scale, 10 * bounding.scale, right - w, y, 2); }
  }
  if (o.curve && !stripW()) {
    let run = 0;
    const pts = ks.map(k => [k, run += get(k)]), cmx = Math.max(1e-9, ...pts.map(p => Math.abs(p[1]))), cx = right - W - o.curveGap - o.curveW / 2;
    ctx.strokeStyle = o.curveColor; ctx.lineWidth = 1.2; ctx.beginPath();
    pts.forEach(([k, c], i) => { const x = cx + c / cmx * o.curveW / 2, y = yOf(k); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke(); ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(o.curveColor, 0.25); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, bounding.height); ctx.stroke(); ctx.setLineDash([]);
  }
  if (o.stamp) { ctx.fillStyle = rgba(o.textColor, 0.8); ctx.font = `${10 * bounding.scale}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "top"; ctx.fillText(`${g.ticker} ${o.metric.toUpperCase()} · ${g.date} ${new Date(slices[slices.length - 1][0] * 1000).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" })} NY · ×${r.toFixed(3)}`, right, 4); }
}
const GREEK_NAME = { gex: "GEX", dex: "DEX", vex: "VEX", cex: "CEX" };
function pxgWalls(snap, spot, g) {
  let gc = null, gp = null, dc = null, dp = null, cw = null, pw = null;
  const at = (k, i) => snap[k]?.[i] ?? null;
  for (const k of Object.keys(snap)) {
    const v = at(k, 0), d = at(k, 3), c = at(k, 4), p = at(k, 5);
    if (v > 0 && (gc == null || v > at(gc, 0))) gc = k;
    if (v < 0 && (gp == null || v < at(gp, 0))) gp = k;
    if (d > 0 && (dc == null || d > at(dc, 3))) dc = k;
    if (d < 0 && (dp == null || d < at(dp, 3))) dp = k;
    if (c > 0 && (cw == null || c > at(cw, 4))) cw = k;
    if (p < 0 && (pw == null || p < at(pw, 5))) pw = k;
  }
  const n = k => k == null ? null : +k;
  return { cw: n(cw), pw: n(pw), flip: spot ? gexLevels(snap, spot).flip : null, gc: n(gc), gp: n(gp), dc: n(dc), dp: n(dp) };
}
const gexLoading=()=>false;
return {
TV_GEXHEAT: ({ ctx, kLineDataList, barSpace, bounding, xAxis, yAxis }) => {
    const g = gexOf(), o = optsOf("TV_GEXHEAT"), r = etfRatio();
    if (!g?.slices?.length || !r || !kLineDataList.length) {
      ctx.fillStyle = "rgba(134,140,151,0.9)"; ctx.font = `${11 * bounding.scale}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "top";
      ctx.fillText(gexLoading() ? "GEX heatmap: loading that day's GEX (first time ~20 s)…" : replay.on && S?.gex && !g ? "GEX heatmap: no GEX archived for the day replayed" : S?.gex_err ? `GEX heatmap: ${S.gex_err}` : "GEX heatmap: waiting for the TrueVision surface", bounding.width - 8, 40);
      return false;
    }
    const mi = GEX_METRIC[o.metric], tick = tickOf(), val = row => row?.[mi] ?? null;
    const slices = gexSlices(g);
    if (!slices.length) {   // Replay before that day's first slice
      ctx.fillStyle = "rgba(134,140,151,0.9)"; ctx.font = `${11 * bounding.scale}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "top";
      ctx.fillText(`GEX heatmap: ${g.date} starts at ${g.slices[0][0]} NY`, bounding.width - 8, 40);
      return false;
    }
    let mx = 0;
    for (const [, snap] of slices) for (const k in snap) { const v = Math.abs(val(snap[k]) || 0); if (v > mx) mx = v; }
    if (!mx) return false;
    const yOf = k => yAxis.convertToPixel(Math.round(+k * r / tick) * tick), half = barSpace.bar / 2, th = o.thick;
    const xAt = t => { const i = idxOf(kLineDataList, t * 1000); if (i < 0) return -1e9; const k = kLineDataList[i], span = barSec() || 60; return xAxis.convertToPixel(i) - half + Math.min(1, (t - k.timestamp / 1000) / span) * barSpace.bar; };
    const lastX = bounding.endX ?? xAxis.convertToPixel(kLineDataList.length - 1) + half;
    if (o.heat) for (let s = 0; s < slices.length; s++) {   // time × strike bars
      const [t, snap] = slices[s], x0 = xAt(t), x1 = s + 1 < slices.length ? xAt(slices[s + 1][0]) : o.extendLast ? lastX : xAt(t + 300);
      if (x1 < 0 || x0 > bounding.width) continue;
      for (const k in snap) {
        const v = val(snap[k]); if (v == null) continue;
        const f = Math.abs(v) / mx; if (f < o.minPct / 100) continue;
        const y = yOf(k); if (y < -th || y > bounding.height + th) continue;
        ctx.fillStyle = o.colorMode === "sign" ? rgba(v >= 0 ? o.posColor : o.negColor, o.alpha * (0.25 + 0.75 * Math.pow(f, o.gamma))) : gexColor(Math.pow(f, o.gamma), o.alpha);
        ctx.fillRect(Math.max(0, x0), y - th / 2, Math.max(1, Math.min(bounding.width, x1) - Math.max(0, x0)), th);
      }
    }
    gexSide(ctx, bounding, yAxis);   // with the level strip on, TV_STRIP paints it over the candles
    return false;
  },
TV_GREEKS: ({ ctx, bounding, yAxis }) => {
    const o = optsOf("TV_GREEKS"), g = gexOf(), r = etfRatio();   // Replay: the slice at the bar played, of that day (gexOf)
    const picks = ["gex", "dex", "vex", "cex"].filter(m => o[m]);
    const sl = g?.slices?.length ? gexSlices(g) : [];
    if (!sl.length || !r) { noteFor(ctx, bounding, "TV_GREEKS", gexLoading() ? "Greeks: loading that day's exposures…" : replay.on && g?.slices?.length ? `Greeks: ${g.date} starts at ${g.slices[0][0]} NY` : replay.on && S?.gex ? "Greeks: no exposures archived for the day replayed" : "Greeks: no TrueVision exposure surface for this symbol yet"); return false; }
    noteFor(ctx, bounding, "TV_GREEKS", picks.length ? null : "Greeks: pick GEX / DEX / VEX / CEX in its settings");
    ctx.setLineDash([]);
    const [at, last] = sl[sl.length - 1], time = gexHm(at), keys = Object.keys(last).sort((a, b) => a - b), ks = keys.map(Number);   // keys are "715.0": looked up as they are
    const tick = tickOf(), yOf = k => yAxis.convertToPixel(Math.round(k * r / tick) * tick);
    // bar thickness: the strike step on screen, a pixel of air between bars
    let step = Infinity; for (let i = 1; i < ks.length; i++) step = Math.min(step, ks[i] - ks[i - 1]);
    const th = Math.max(2, Math.min(o.maxThick, Math.abs(yOf(ks[0]) - yOf(ks[0] + (isFinite(step) ? step : 1))) - 1));
    const W = Math.max(40, o.width), right = bounding.width - (typeof stripW === "function" ? stripW() : 0) - o.margin;
    picks.forEach((m, n) => {
      const mi = GEX_METRIC[m], vals = keys.map(k => last[k]?.[mi] || 0), mx = Math.max(1e-9, ...vals.map(Math.abs));
      const x0 = right - (picks.length - n) * (W + o.gap) + o.gap, zx = Math.round(x0 + W / 2) + 0.5;   // this column's zero line
      ctx.strokeStyle = rgba(o.axisColor, 0.6); ctx.beginPath(); ctx.moveTo(zx, 0); ctx.lineTo(zx, bounding.height); ctx.stroke();
      const top = vals.map((v, i) => [Math.abs(v), i]).sort((a, b) => b[0] - a[0]).slice(0, o.labelTop).map(x => x[1]);
      vals.forEach((v, i) => {
        const y = yOf(ks[i]); if (!v || Math.abs(v) / mx * 100 < o.minPct || y < -th || y > bounding.height + th) return;
        const w = Math.abs(v) / mx * (W / 2 - 4);
        ctx.fillStyle = rgba(v >= 0 ? o.posColor : o.negColor, o.opacity);
        ctx.fillRect(v >= 0 ? zx : zx - w, y - th / 2, w, th);
        if (o.labels && top.includes(i)) {
          ctx.font = `${10 * bounding.scale}px ${FONT}`; ctx.textBaseline = "middle"; ctx.fillStyle = rgba(v >= 0 ? o.posColor : o.negColor, 1);
          const end = v >= 0 ? zx + w : zx - w;
          ctx.textAlign = v >= 0 ? "left" : "right";
          drawStudyLabel(bounding.canvas, `${ks[i]} · ${v >= 0 ? "+" : ""}${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}M`,
            end + (v >= 0 ? 3 : -3), y, 10 * bounding.scale, end, y, 2);
        }
      });
      if (o.title) { ctx.font = `600 ${10 * bounding.scale}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.fillStyle = rgba(o.axisColor, 0.95); ctx.fillText(`${GREEK_NAME[m]} · ${g.ticker} ${time}`, zx, 4); }
    });
    return false;
  },
TV_PXGAMMA: ({ ctx, kLineDataList, barSpace, bounding, xAxis, yAxis }) => {
    const g = gexOf(), o = optsOf("TV_PXGAMMA"), r = etfRatio();
    const sl = g?.slices?.length ? gexSlices(g) : [];
    if (!sl.length || !r || !kLineDataList.length) {
      noteFor(ctx, bounding, "TV_PXGAMMA", gexLoading() ? "Price × Gamma: loading that day's exposures…" : replay.on && g?.slices?.length ? `Price × Gamma: ${g.date} starts at ${g.slices[0][0]} NY` : replay.on && S?.gex ? "Price × Gamma: no exposures archived for the day replayed" : S?.gex_err ? `Price × Gamma: ${S.gex_err}` : "Price × Gamma: waiting for the TrueVision surface");
      return false;
    }
    noteFor(ctx, bounding, "TV_PXGAMMA", null);
    const mi = GEX_METRIC[o.metric], tick = tickOf(), yOf = k => yAxis.convertToPixel(Math.round(+k * r / tick) * tick), half = barSpace.bar / 2;
    const last = sl[sl.length - 1][1], ks = Object.keys(last).map(Number).sort((a, b) => a - b);
    let step = Infinity; for (let i = 1; i < ks.length; i++) step = Math.min(step, ks[i] - ks[i - 1]); if (!isFinite(step)) step = 1;
    const hpx = Math.max(3, Math.abs(yOf(ks[0]) - yOf(ks[0] + step)) * o.thick);
    let mx = 0; for (const [, snap] of sl) for (const k in snap) mx = Math.max(mx, Math.abs(snap[k]?.[mi] || 0));
    const xAt = t => { const i = idxOf(kLineDataList, t * 1000); if (i < 0) return -1e9; const k = kLineDataList[i]; return xAxis.convertToPixel(i) - half + Math.min(1, (t - k.timestamp / 1000) / (barSec() || 60)) * barSpace.bar; };
    const lastX = bounding.endX ?? xAxis.convertToPixel(kLineDataList.length - 1) + half, right = bounding.width - stripW();
    if (mx) for (let s = 0; s < sl.length; s++) {   // the blobs: each slice runs to the next one (the newest to the live bar)
      const [t, snap] = sl[s], x0 = Math.max(0, xAt(t)), x1 = Math.min(right, s + 1 < sl.length ? xAt(sl[s + 1][0]) : o.extend ? lastX : xAt(t + 900));
      if (x1 <= 0 || x0 >= right || x1 - x0 < 0.5) continue;
      const top = Object.keys(snap).map(k => [k, snap[k]?.[mi] || 0]).filter(([, v]) => Math.abs(v) / mx * 100 >= o.minPct).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, o.top);
      for (const [k, v] of top) {
        const y = yOf(k); if (y < -hpx || y > bounding.height + hpx) continue;
        const a = o.alpha * (0.15 + 0.85 * Math.pow(Math.abs(v) / mx, o.gamma)), col = v >= 0 ? o.posColor : o.negColor;
        const gr = ctx.createLinearGradient(0, y - hpx, 0, y + hpx);   // soft top and bottom: a glow, not a bar
        gr.addColorStop(0, rgba(col, 0)); gr.addColorStop(0.5, rgba(col, a)); gr.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = gr; ctx.fillRect(x0, y - hpx, x1 - x0, hpx * 2);
      }
    }
    // the walls of the newest slice (in Replay: the slice at the bar played)
    const tNow = sl[sl.length - 1][0], spot = g.spot ? gexSpotAt(g, tNow) : S?.tv?.spot || (S.last ? S.last / r : null), W = pxgWalls(last, spot, g);
    const rows = [["C WALL", W.cw, o.cw, o.cwColor], ["P WALL", W.pw, o.pw, o.pwColor], ["FLIP", W.flip, o.flip, o.flipColor], ["GAMMA C", W.gc, o.gamma_c, o.gcColor],
      ["GAMMA P", W.gp, o.gamma_p, o.gpColor], ["DEX C", W.dc, o.dex_c, o.dcColor], ["DEX P", W.dp, o.dex_p, o.dpColor]].filter(x => x[1] != null && x[2]).map(([n, k, , c]) => ({ n, k, c, y: yOf(k) }));
    ctx.setLineDash(o.lineStyle === "solid" ? [] : o.lineStyle === "dashed" ? [6, 4] : [2, 3]); ctx.lineWidth = o.lineWidth;   // each wall its own colour, the tag's
    for (const l of rows) { if (l.y < 0 || l.y > bounding.height) continue; const y = Math.round(l.y) + (o.lineWidth % 2 ? 0.5 : 0); ctx.strokeStyle = rgba(l.c, o.lineAlpha); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(right, y); ctx.stroke(); }
    ctx.setLineDash([]); ctx.lineWidth = 1;
    if (o.tags) TOP_TAGS.push(() => {
      const x = bounding.endX === undefined ? right : o.extend ? lastX : xAt(tNow + 900);
      let prev = -1e9;
      for (const l of rows.sort((a, b) => a.y - b.y)) {
        if (l.y < -9 * bounding.scale || l.y > bounding.height + 9 * bounding.scale) continue;
        const y = bounding.canvas.labelSlots ? l.y : Math.max(l.y, prev + 18 * bounding.scale); prev = y;
        tagAt(bounding, y, `${l.n} ${l.k} · ${px(Math.round(l.k * r / tick) * tick)}`, rgba(l.c, 0.92), "#111", x - 2);
      }
    });
    return false;
  },
}
}
