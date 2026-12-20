// Audited, static per-study Canvas drawing branches; no chart globals or registrations.
// Range 69 and CB MOR © Shane_ICT. See fixtures/provenance.json.
import { dayMin, twLabel, GB_CE } from './kernels.js';
import { lowerBound } from './timeline';
import { drawStudyLabel } from '../study-text';
const FONT = 'Inter, Segoe UI, sans-serif';
const RGBA = new Map();   // the same few colours are asked for thousands of times a frame: each string made once
const rgba = (hex, a) => { const key = hex + "|" + a; let s = RGBA.get(key); if (s) return s;
  const n = parseInt(hex.slice(1, 7), 16), x = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1; s = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${+(a * x).toFixed(3)})`;
  if (RGBA.size > 4000) RGBA.clear(); RGBA.set(key, s); return s; };   // "#rrggbbaa" (the colour picker's opacity) multiplies in
const erMono = size => `${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
function erTable(ctx, b, o, cells) {
  const size = 11 * (b.textScale ?? 1), pad = 6, rowH = size + 9, cols = cells[0].length, w = Array(cols).fill(0); ctx.font = erMono(size);
  for (const r of cells) r.forEach((c, i) => { w[i] = Math.max(w[i], ctx.measureText(c.t).width + pad * 2); });
  const tw = w.reduce((a, x) => a + x, 0), th = rowH * cells.length, right = /right/.test(o.tablePos), top = /top/.test(o.tablePos);
  const x0 = right ? b.width - tw - 8 : 8, y0 = top ? 30 : b.height - th - 8;
  b.labelSlots?.reserve(x0, x0 + tw, y0, y0 + th);
  cells.forEach((r, j) => { let x = x0; r.forEach((c, i) => { ctx.fillStyle = c.hi ? o.tHi : o.tBg; ctx.fillRect(x, y0 + j * rowH, w[i], rowH); ctx.font = erMono(size); ctx.fillStyle = o.tTxt; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(c.t, x + pad, y0 + j * rowH + rowH / 2); x += w[i]; }); });
  ctx.strokeStyle = o.tBorder; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, tw - 1, th - 1);
}
const LIGHT_CONTRAST = new Map();
// On light chart backgrounds, darken overly bright colors so lines & labels remain legible without any pill backdrop.
function lightSafe(colour, light) {
  if (!light || typeof colour !== "string" || !colour.startsWith("#") || (colour.length !== 7 && colour.length !== 9)) return colour;
  let cached = LIGHT_CONTRAST.get(colour);
  if (cached) return cached;
  const r = parseInt(colour.slice(1, 3), 16), g = parseInt(colour.slice(3, 5), 16), b = parseInt(colour.slice(5, 7), 16);
  const alpha = colour.length === 9 ? colour.slice(7, 9) : "";
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum <= 0.40) { LIGHT_CONTRAST.set(colour, colour); return colour; }
  const factor = lum > 0.85 ? 0.22 : lum > 0.65 ? 0.42 : 0.62;
  const hex2 = v => Math.max(0, Math.min(255, Math.round(v * factor))).toString(16).padStart(2, "0");
  cached = `#${hex2(r)}${hex2(g)}${hex2(b)}${alpha}`;
  if (LIGHT_CONTRAST.size > 500) LIGHT_CONTRAST.clear();
  LIGHT_CONTRAST.set(colour, cached);
  return cached;
}

function placeLabelsNonOverlapping(items, minGap) {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.y - b.y);
  let prevY = -Infinity;
  for (const item of sorted) {
    if (item.y - prevY < minGap) item.y = prevY + minGap;
    prevY = item.y;
  }
  return sorted;
}

const ixrTxt = (ctx, text, x, y, colour, size, align = "left", base = "middle", bold = false) => {
  ctx.font = `${bold ? 600 : 400} ${size}px ${FONT}`; ctx.fillStyle = colour; ctx.textAlign = align; ctx.textBaseline = base; ctx.fillText(text, x, y);
};
const PRIMARY = 0, NORMAL = 1, DETAIL = 2;
// Chỉ dời chữ theo trục giá. Giữ X ở đầu đường và nối về giá gốc.
function levelText(pane, text, x, y, colour, size, anchorX, priority, anchorY = y, bold = false) {
  const { ctx } = pane;
  ctx.font = `${bold ? 600 : 400} ${size}px ${FONT}`;
  ctx.fillStyle = colour;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  drawStudyLabel(pane, text, x, y, size, anchorX, anchorY, priority);
}
const LINE_DASH = { solid: [], dotted: [1, 3], dashed: [5, 4] };
function ixrLine(ctx, x0, x1, y, colour, width = 1, style = "solid") {
  y = Math.round(y) + 0.5; ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(LINE_DASH[style] || []);
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
}
const FONT_SZ = { tiny: 9, small: 11, normal: 13, large: 15 };
const CBM_R = [["r1", 0.004375], ["r2", 0.00875], ["r3", 0.0175], ["r4", 0.035], ["r5", 0.07]];
function rgTable(ctx, b, pos, rows, s) {
  const size = 11 * (b.textScale ?? 1), pad = 6, rowH = size + 8, cols = Math.max(...rows.map(r => r.length)), w = Array(cols).fill(0); ctx.font = erMono(size);
  for (const r of rows) r.forEach((c, i) => { w[i] = Math.max(w[i], ctx.measureText(c.t).width + pad * 2); });
  const tw = w.reduce((a, x) => a + x, 0), th = rowH * rows.length, x0 = /right/.test(pos) ? b.width - tw - 8 : 8, y0 = /top/.test(pos) ? 30 : b.height - th - 8;
  b.labelSlots?.reserve(x0, x0 + tw, y0, y0 + th);
  rows.forEach((r, j) => { let x = x0; r.forEach((c, i) => {
    ctx.fillStyle = c.bg || s.bg; ctx.fillRect(x, y0 + j * rowH, w[i], rowH); ctx.strokeStyle = s.border; ctx.strokeRect(x + 0.5, y0 + j * rowH + 0.5, w[i], rowH);
    ctx.font = erMono(size); ctx.fillStyle = c.c || s.txt; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(c.t, x + pad, y0 + j * rowH + rowH / 2); x += w[i];
  }); });
}
// a mark over / under a bar: a small dot and a text (Pine's plotshape / label at abovebar / belowbar)
function rgMark(ctx, x, y, above, dot, text, tc, size = 10) {
  const r = dot ? 4 : 0, cy = above ? y - 6 - r : y + 6 + r;
  if (dot) { ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(x, cy, r, 0, Math.PI * 2); ctx.fill(); }
  if (text) ixrTxt(ctx, text, x, above ? cy - r - 2 : cy + r + 2, tc, size, "center", above ? "bottom" : "top", true);
}
const rgFmt = v => (Math.round(v * 100) / 100).toString();
function ixrX(times,axis,ms){ const n=times.length, t=ms/1000, bar=n>1?times[n-1]-times[n-2]:60; const i=Math.max(0,lowerBound(times,t+0.000001)-1);return axis.convertToPixel(i+(t-times[i])/bar); }
function gbrSD(ctx, l, xAxis, bounding, g, dev, o, Y, labelRight, xe, bar, symbol, ixrAuto) {
  if (g.bEnd == null) return;
  const x0 = ixrX(l, xAxis, g.bEnd), xEnd = Math.max(xe, x0 + o.sdBars * bar), eq = (g.rh + g.rl) / 2, lw = Math.min(xEnd + 6, labelRight - 40);
  const ink = ixrAuto(o.sdLine, "#d1d4dc", "#131722"), fs = (FONT_SZ[o.r69Size] || 9) * (bounding.textScale ?? 1), ms = (o.sdLevels || "").split(/[,\s]+/).map(Number).filter(v => v > 0 && isFinite(v));
  const lvl = (p, c, style, txt, from = x0, w = 1, priority = DETAIL) => {
    const y = Y(p);
    if (y < -30 || y > bounding.height + 30) return;
    ixrLine(ctx, from, xEnd, y, c, w, style);
    if (txt && o.labels) levelText(bounding, txt, lw, y, c, fs, xEnd, priority);
  };
  if (o.sdZone) for (const s of [1, -1]) {   // the 1.33 - 1.66 exhaustion zones
    const a = Y(s > 0 ? g.rh + dev * 1.33 : g.rl - dev * 1.33), b = Y(s > 0 ? g.rh + dev * 1.66 : g.rl - dev * 1.66);
    ctx.fillStyle = o.sdZoneColor; ctx.fillRect(x0, Math.min(a, b), xEnd - x0, Math.abs(b - a)); ctx.strokeStyle = rgba(o.sdZoneBorder, 0.9); ctx.strokeRect(x0 + 0.5, Math.min(a, b) + 0.5, xEnd - x0, Math.abs(b - a));
  }
  for (const m of ms) {
    if (o.sdUp) lvl(g.rh + dev * m, o.sdUpColor, "dotted", `+${m}`);
    if (o.sdDn) lvl(g.rl - dev * m, o.sdDnColor, "dotted", `-${m}`);
  }
  ctx.strokeStyle = ink; ctx.setLineDash([1, 3]); ctx.beginPath(); ctx.moveTo(Math.round(x0) + 0.5, Y(g.rh)); ctx.lineTo(Math.round(x0) + 0.5, Y(g.rl)); ctx.stroke(); ctx.setLineDash([]);
  lvl(g.rh, ink, "solid", "H", Math.min(x0, ixrX(l, xAxis, g.hT)), 1.5, NORMAL);
  lvl(g.rl, ink, "solid", "L", Math.min(x0, ixrX(l, xAxis, g.lT)), 1.5, NORMAL);
  if (o.eq) lvl(eq, o.sdEqColor, "solid", "EQ", x0, 1, PRIMARY);
  if (o.open && g.bOpen != null) lvl(g.bOpen, o.sdOpenColor, "solid", "O", x0, 1, PRIMARY);
  if (o.sdTable) {
    const sym = String(symbol || "").replace(/^[^|]*\|/, ""), b = o.baseSess.replace(/(\d\d)(\d\d)/g, "$1:$2"), [hh, mm] = ((mm)=>[Math.floor(mm/60),mm%60])(dayMin(g.bEnd, "America/New_York").mm);
    erTable(ctx, bounding, { tablePos: o.sdTablePos, tBg: o.sdTBg, tTxt: o.sdTTxt, tBorder: o.sdTBorder, tHi: o.sdTBg },
      [[{ t: "Range 69" }, { t: "" }, { t: "" }], [{ t: "Ticker" }, { t: b }, { t: "Session" }], [{ t: sym || "—" }, { t: `${((g.rh - g.rl) / eq * 100).toFixed(2)}%` }, { t: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")} NY` }]]);
  }
}

export function drawRange({ctx,barSpace,bounding,labelRight,xAxis,yAxis,visibleRange,light,labelScale=1},p){
  const {id, times:l, state:r, o, tick}=p;
  const scale = bounding.textScale ?? 1;
  const ixrAuto=(c,darkC,lightC)=>c||(light?lightC:darkC);
  switch(id){
  case "IXR_NWOG": {
    const all=r;
    let show = all.slice(0, o.count);
    if (o.custom && o.customDate) { const c = Date.parse(o.customDate) / 1000, g = all.find(g => c >= g.t0 && (g.tEnd == null || c <= g.tEnd)); if (g && !show.includes(g)) show = show.concat(g); }
    const xLast = xAxis.convertToPixel(l.length - 1), xLab = xAxis.convertToPixel(l.length - 1 + o.labelOffset);
    const line = (x0, p, colour, width, dash, text, priority = DETAIL) => {
      const y = Math.round(yAxis.convertToPixel(p)) + 0.5; if (y < -20 || y > bounding.height + 20) return;
      ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(xLast, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      if (!o.labels || xLab >= bounding.width && !Number.isFinite(labelRight)) return;
      let x = xLab;
      if (Number.isFinite(labelRight)) {
        ctx.font = `400 ${o.textSize * scale}px ${FONT}`;
        x = Math.min(xLab, labelRight - bounding.reserveGutter('right', 0) - 4 - ctx.measureText(text).width);
      }
      levelText(bounding, text, x, y - 7 * scale, colour, o.textSize * scale, xLast, priority, y);
    };
    show.forEach((g, n) => {
      const cur = n === 0, pre = cur ? "Current NWOG" : "NWOG", x0 = ixrX(l, xAxis, g.t0 * 1000), xc = ixrX(l, xAxis, g.tClose * 1000), dist = o.metric === "ticks" ? (g.top - g.btm) / tick : g.top - g.btm;
      if (x0 > bounding.width) return;
      if (o.box) { const yt = yAxis.convertToPixel(g.top), yb = yAxis.convertToPixel(g.btm); ctx.fillStyle = rgba(o.boxColor, o.boxAlpha); ctx.fillRect(Math.max(0, x0), yt, xLast - Math.max(0, x0), yb - yt); }
      const hiC = ixrAuto(o.highColor, "#c2185b", "#800000"), loC = ixrAuto(o.lowColor, "#c2185b", "#800000");
      const priority = cur ? PRIMARY : NORMAL;
      line(g.openTop ? x0 : xc, g.top, hiC, 2, [], `${pre} high , ${g.date}`, priority);
      line(g.openTop ? xc : x0, g.btm, loC, 2, [], `${pre} low , ${g.date}`, priority);
      const lv = p => g.btm + (g.top - g.btm) * p;
      line(x0, lv(0.5), o.midColor, 1, [6, 4], `0.5 (${lv(0.5).toFixed(2)})`);
      if (dist >= o.threshold) for (const q of [0.25, 0.75]) line(x0, lv(q), o.quarterColor, 1, [1, 3], `${q} (${lv(q).toFixed(2)})`);
    });
    break;
  }
  case "IXR_TIMEWIN": {
    
    const lc = ixrAuto(o.lineColor, "#d1d4dc", "#131722"), tc = ixrAuto(o.textColor, "#d1d4dc", "#131722"), bw = (xAxis.convertToPixel(1) - xAxis.convertToPixel(0)) / 2;
    for (const w of r) {
      if (w.i1 < visibleRange.from - 1 || w.i0 > visibleRange.to + 1) continue;
      const x0 = xAxis.convertToPixel(w.i0) - bw, x1 = xAxis.convertToPixel(w.i1) + bw, y = Math.round(yAxis.convertToPixel(w.top + w.off)) + 0.5;
      ctx.strokeStyle = lc; ctx.lineWidth = o.lineWidth; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.lineWidth = 1;
      ctx.font = `400 ${o.textSize * scale}px ${FONT}`;
      ctx.fillStyle = tc; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
      drawStudyLabel(bounding, twLabel(w.txt), x1, y - 3, o.textSize * scale, x1, y);
    }
    break;
  }
  case "IXR_GBT": {
    
    const bw = (xAxis.convertToPixel(1) - xAxis.convertToPixel(0)) / 2;
    for (const b of r.boxes) {
      if (b.i1 < visibleRange.from || b.i0 > visibleRange.to) continue;
      const x0 = xAxis.convertToPixel(b.i0) - bw, x1 = xAxis.convertToPixel(b.i1) + bw, y0 = yAxis.convertToPixel(Math.max(b.top, b.bot)), y1 = yAxis.convertToPixel(Math.min(b.top, b.bot));
      ctx.fillStyle = rgba(b.colour, b.alpha); ctx.fillRect(x0, y0, x1 - x0, Math.max(1, y1 - y0));
      if (y1 - y0 >= 7 * scale) ixrTxt(ctx, b.text, x1 - 3, (y0 + y1) / 2, b.tc, 9 * scale, "right");
    }
    const step = tick * o.lineSpacing * o.power, offH = tick * o.offHigh * o.power, offL = tick * o.offLow * o.power;
    for (const m of r.marks) {
      if (m.i < visibleRange.from || m.i > visibleRange.to) continue;
      const x = xAxis.convertToPixel(m.i);
      m.hits.forEach((h, j) => {
        const p = m.high ? m.p + offH + step * j : m.p - offL - step * j;
        ixrTxt(ctx, String(h), x, yAxis.convertToPixel(p), GB_CE.includes(h) ? o.ceColor : o.textColor, o.fontSize * scale, "center", "middle", true);
      });
    }
    break;
  }
  case "IXR_CBMOR": {
    const days=r;
    const lastT = l[l.length - 1] * 1000, xLast = xAxis.convertToPixel(l.length - 1);
    const show = o.todayOnly ? days.slice(-1) : days.slice(-Math.max(1, o.days));
    const lv = d => [["open", d.base, "Base Open", ixrAuto(o.openColor, "#ffffff", "#131722"), o.openWidth],
      ...CBM_R.flatMap(([k, p]) => o[k] ? [[k, d.base * (1 + p), "+" + k.toUpperCase(), lightSafe(o[k + "Color"], light), o.lvlWidth], [k, d.base * (1 - p), "-" + k.toUpperCase(), lightSafe(o[k + "Color"], light), o.lvlWidth]] : [])]
      .filter(([k]) => k !== "open" || o.open);
    const cbmFs = Math.round(11 * labelScale) * scale;
    const pendingLabels = [];
    for (const d of show) {
      const i = days.indexOf(d), isLast = i === days.length - 1;
      const x0 = ixrX(l, xAxis, d.t), x1 = isLast ? xLast : ixrX(l, xAxis, Math.min(days[i + 1].t, lastT));
      if (x1 < 0 || x0 > bounding.width) continue;
      for (const [key, p, txt, c, w] of lv(d)) {
        const y = yAxis.convertToPixel(p); if (y < -20 || y > bounding.height + 20) continue;
        ixrLine(ctx, x0, x1, y, c, w);
        if (isLast && o.labels) {
          if (bounding.labelSlots) levelText(bounding, txt, xLast + 8, y, c, cbmFs, xLast, key === "open" ? PRIMARY : NORMAL, y, true);
          else if (labelScale !== 1 || light) pendingLabels.push({ txt, x: xLast + 8, y, c });
          else ixrTxt(ctx, txt, xLast + 8, y, c, cbmFs, "left", "middle", true);
        }
      }
    }
    if (pendingLabels.length) {
      for (const item of placeLabelsNonOverlapping(pendingLabels, cbmFs + 3)) {
        ixrTxt(ctx, item.txt, item.x, item.y, item.c, cbmFs, "left", "middle", true);
      }
    }
    break;
  }
  case "IXR_GBR69": {
    const g=r, dev=p.dev;
    ctx.setLineDash([]);
    if (p.candles) { const c = o.preCol, w = Math.max(1,barSpace.bar*0.7);
      for(let j=lowerBound(p.candles, visibleRange.from, k=>k.i);j<p.candles.length;j++){
        const k=p.candles[j], i=k.i; if(i>=visibleRange.to)break;
        const x = xAxis.convertToPixel(i), yo = yAxis.convertToPixel(k.open), yc = yAxis.convertToPixel(k.close);
        ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, yAxis.convertToPixel(k.high)); ctx.lineTo(Math.round(x) + 0.5, yAxis.convertToPixel(k.low)); ctx.stroke();
        ctx.fillStyle = c; ctx.fillRect(x - w / 2, Math.min(yo, yc), w, Math.max(1, Math.abs(yc - yo)));
      }
    }
    if(!g || g.anchor == null)return;
    const bar = barSpace.bar, xLast = xAxis.convertToPixel(l.length - 1), xs = Math.max(ixrX(l, xAxis, g.anchor), xLast - 490 * bar), xe = xLast + 12 * bar;
    const lx = Math.min(xe + 4, labelRight - (labelScale !== 1 ? 110 : 96));
    const fs = Math.round((FONT_SZ[o.r69Size] || 9) * labelScale) * scale, gfs = Math.round((FONT_SZ[o.gbSize] || 9) * labelScale) * scale;
    const eq = g.rl + (g.rh - g.rl) / 2, Y = p => yAxis.convertToPixel(p);
    const pendingLabels = [];
    const L = (p, c, style, txt, size = fs, priority = NORMAL) => {
      if (p == null || !isFinite(p)) return; const y = Y(p); if (y < -30 || y > bounding.height + 30) return;
      const col = lightSafe(c, light);
      if (o.lines) ixrLine(ctx, xs, xe, y, col, 1, style);
      if (o.labels && txt && lx < bounding.width) {
        if (bounding.labelSlots) levelText(bounding, txt, lx, y, col, size, xe, priority);
        else if (labelScale !== 1 || light) pendingLabels.push({ txt, x: lx, y, c: col, size });
        else ixrTxt(ctx, txt, lx, y, col, size, "left", "middle");
      }
    };
    if (o.box || o.border) {
      const y0 = Y(g.rh), y1 = Y(g.rl);
      if (o.box) { ctx.fillStyle = o.boxColor; ctx.fillRect(xs, y0, xLast - xs, y1 - y0); }
      if (o.border) { ctx.strokeStyle = o.borderColor; ctx.strokeRect(xs + 0.5, y0 + 0.5, xLast - xs, y1 - y0); }
    }
    const cyanCol = lightSafe(o.cyanColor, light);
    if (o.cyan && o.cyanStyle === "box") {
      ctx.strokeStyle = cyanCol;
      ctx.strokeRect(xs + 0.5, Y(g.rh + dev * 0.5) + 0.5, xLast - xs, Y(g.rh) - Y(g.rh + dev * 0.5));
      ctx.strokeRect(xs + 0.5, Y(g.rl) + 0.5, xLast - xs, Y(g.rl - dev * 0.5) - Y(g.rl));
    } else if (o.cyan && o.cyanStyle === "lines" && o.lines) { ixrLine(ctx, xs, xe, Y(g.rh + dev * 0.5), cyanCol); ixrLine(ctx, xs, xe, Y(g.rl - dev * 0.5), cyanCol); }
    if (o.open) L(g.nOpen, o.openColor, "dotted", "• NY OPEN (9:30)", fs, PRIMARY);
    if (o.eq) L(eq, o.eqColor, "solid", "▶ NY EQ", fs, PRIMARY);
    if (o.poc) L(g.poc, o.pocColor, "solid", "— POC");
    if (o.vah) L(g.vah, o.vahColor, "solid", "— VAH");
    if (o.val) L(g.val, o.valColor, "solid", "— VAL");
    if (o.prthH && g.prth) L(g.prth.h, o.prthColor, "dotted", "— pRTH High");
    if (o.prthL && g.prth) L(g.prth.l, o.prthColor, "dotted", "— pRTH Low");
    for (const [on, m] of [[o.sd133, 1.33], [o.sd166, 1.66]]) {
      if (!on) continue;
      if (o.sdUp) L(g.rh + dev * m, o.sdUpColor, "dashed", `▼ ${m} SD`);
      if (o.sdDn) L(g.rl - dev * m, o.sdDnColor, "dashed", `▲ ${m} SD`);
    }
    const REL = [[1.111, "EXIT"], [1, "HIGH"], [0.83, "GIP"], [0.5, "EQ"], [0.17, "GIP"], [0, "LOW"], [-0.111, "EXIT"]];
    for (const [on, size, shift, tag] of [[o.gb1, +o.gb1Size, +o.gb1Shift, "GB1"], [o.gb2, +o.gb2Size, +o.gb2Shift, "GB2"]]) {
      if (!on) continue;
      const lo = eq + shift * size - size / 2;
      for (const [rel, name] of REL) {
        const mid = rel === 0.5;
        const colour = mid ? o.gbMid : rel === 0.17 || rel === 0.83 ? o.gbGip : o.gbHL;
        L(lo + size * rel, colour, mid ? "dotted" : "solid", `${tag}-${name}`, gfs, mid ? PRIMARY : DETAIL);
      }
    }
    if (pendingLabels.length) {
      for (const item of placeLabelsNonOverlapping(pendingLabels, Math.max(13, fs + 3))) {
        ixrTxt(ctx, item.txt, item.x, item.y, item.c, item.size, "left", "middle");
      }
    }
    break;
  }
  case "IXR_SDR69": {
    const g=r;
if(!g)return;
    const bar = barSpace.bar, xLast = xAxis.convertToPixel(l.length - 1);
    gbrSD(ctx, l, xAxis, bounding, g, g.rh - g.rl, o, p => yAxis.convertToPixel(p), labelRight, xLast + 12 * bar, bar, p.symbol, ixrAuto);
    break;
  }
  case "TV_ASIA": {
    
    const X = i => xAxis.convertToPixel(i), Y = p => yAxis.convertToPixel(p), xLast = X(l.length - 1), vis = i => i >= visibleRange.from - 6 && i < visibleRange.to + 1;
    if (o.ndog && r.ndog) {
      const g = r.ndog, x0 = X(g.i), gap = g.hi - g.lo, ce = g.lo + gap / 2;
      ixrLine(ctx, x0, xLast, Y(g.hi), o.ndogHL, 2); ixrLine(ctx, x0, xLast, Y(g.lo), o.ndogHL, 2); ixrLine(ctx, x0, xLast, Y(ce), o.ndogCE, 1, "dashed");
      if (gap >= o.ndogSplit) { ixrLine(ctx, x0, xLast, Y(g.lo + gap * 0.25), o.ndogQ, 1, "dotted"); ixrLine(ctx, x0, xLast, Y(g.lo + gap * 0.75), o.ndogQ, 1, "dotted"); }
      if (o.ndogLabels) for (const [p, t, c] of [[g.hi, "NDOG H", o.ndogHL], [ce, "NDOG CE", o.ndogCE], [g.lo, "NDOG L", o.ndogHL]]) levelText(bounding, `${t} ${rgFmt(p)}`, xLast + 6, Y(p), c, 10 * scale, xLast, NORMAL);
    }
    if (o.root) for (const b of r.roots) {
      if (!vis(b.i) && !vis(b.i + o.rootBars)) continue;
      const c = b.body ? o.rootBodyColor : o.rootWickColor, x0 = X(b.i) - barSpace.bar / 2, x1 = X(b.i + o.rootBars) + barSpace.bar / 2, y0 = Y(b.hi), y1 = Y(b.lo);
      ctx.fillStyle = rgba(c, 0.15); ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
    }
    if (o.t29) for (const m of r.t29) {
      if (!vis(m.i)) continue;
      rgMark(ctx, X(m.i), Y(m.price), !m.up, m.up ? o.t29Up : o.t29Down, "29", ixrAuto(o.t29Txt, "#9699a5", "#787b86"), 10 * scale);
    }
    if (o.table && r.c7.length) {
      const head = { bg: o.tHead }, rows = [["7:00 AM Candle", "Open", "High", "Low", "Close", "Range"].map(t => ({ t, ...head }))];
      r.c7.forEach((k, i) => rows.push([{ t: i ? `Day -${i}` : "Latest (Today)" }, { t: rgFmt(k.open) }, { t: rgFmt(k.high) }, { t: rgFmt(k.low) }, { t: rgFmt(k.close), c: k.close >= k.open ? "#22ab94" : "#f23645" }, { t: rgFmt(k.high - k.low) }]));
      rgTable(ctx, bounding, o.tablePos, rows, { bg: o.tBg, txt: o.tTxt, border: "#787b8680" });
    }
    break;
  }
  case "TV_DTT": {
    
    const X = i => xAxis.convertToPixel(i), Y = p => yAxis.convertToPixel(p), vis = i => i >= visibleRange.from - 2 && i < visibleRange.to + 1;
    for (const c of r.lines) {
      const col = c.side > 0 ? o.bullColor : o.bearColor, x1 = X(c.i + o.ext), y = Y(c.p);
      if (x1 < 0 || X(c.from) > bounding.width) continue;
      ixrLine(ctx, X(c.from), x1, y, col, o.width, o.style);
      levelText(bounding, c.text, x1 + 3, y, col, 10 * scale, x1, NORMAL);
    }
    const tc = ixrAuto(o.markColor, "#d1d4dc", "#131722");
    for (const m of r.marks) if (vis(m.i)) rgMark(ctx, X(m.i), Y(m.price), m.side < 0, null, m.num, tc, 11 * scale);
    for (const m of r.ones) if (vis(m.i)) rgMark(ctx, X(m.i), Y(m.price), m.side < 0, null, "1", o.oneColor, 12 * scale);
    break;
  }
  }
}
