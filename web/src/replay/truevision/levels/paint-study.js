// Vetted drawing-only bodies from the named source studies. Calculations run on the worker,
// viewport geometry at paint time. No application registration, network or page-script execution.
import { drawStudyLabel } from '../study-text';
import {idxOf,isRTH,nyMinute} from './clock.js';
import {FONT,px,rgba,ixrTxt,drawLevelLine,dashOf2,dashOf,visIdx} from './paint-helpers.js';
import {qtX} from './projection.js';
const SESS_DEF = [["asia", "Asia", 1080], ["europe", "Europe", 180], ["us", "US open", 570], ["close", "US close", 960]];
const erMono = size => `${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
const erVixStat = v => v < 14 ? "LOW" : v <= 20 ? "NORMAL" : v <= 28 ? "HIGH" : "EXTREME";
const erDoneStat = p => p < 50 ? "LOW" : p < 80 ? "NORMAL" : p < 100 ? "HIGH" : "EXTREME";
function erTable(ctx, b, o, cells) {
  const scale = b.textScale ?? 1;
  const size = 11 * scale, pad = 6 * scale, rowH = 20 * scale, cols = cells[0].length, w = Array(cols).fill(0); ctx.font = erMono(size);
  for (const r of cells) r.forEach((c, i) => { w[i] = Math.max(w[i], ctx.measureText(c.t).width + pad * 2); });
  const tw = w.reduce((a, x) => a + x, 0), th = rowH * cells.length, right = /right/.test(o.tablePos), top = /top/.test(o.tablePos);
  const x0 = right ? b.width - tw - 8 : 8, y0 = top ? 30 : b.height - th - 8;
  b.labelSlots?.reserve(x0, x0 + tw, y0, y0 + th);
  cells.forEach((r, j) => { let x = x0; r.forEach((c, i) => { ctx.fillStyle = c.hi ? o.tHi : o.tBg; ctx.fillRect(x, y0 + j * rowH, w[i], rowH); ctx.font = erMono(size); ctx.fillStyle = o.tTxt; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(c.t, x + pad, y0 + j * rowH + rowH / 2); x += w[i]; }); });
  ctx.strokeStyle = o.tBorder; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, tw - 1, th - 1);
}
const SMT_AUTO = { cMonth: ["#0b0b0a", "#d1d4dc"], cMicro: ["#311b92", "#7c8cff"], hcMonth: ["#100607", "#d1d4dc"], hcMicro: ["#006064", "#26c6da"], text: ["rgba(54,58,69,.54)", "#b2b5be"] };   // empty colour: the script's on a light chart, one that shows on a dark one
const SMT_DASH = { solid: [], dotted: [1, 3], dashed: [5, 4] };
const OFP_C = { A: "#f2c14e", B: "#3f8fe0", Target: "#8b1a1a", TK: "#9598a1", R: "#9598a1", CORE: "#9598a1", "ĐƠN": "#6b7280", C: "#6b7280" };
// draw2.js:377–381, studies.js:122: the plan exposes its constituent levels
// on hover near the right edge, not everywhere within a horizontal zone.
function zoneHover(ctx, pane, shown, o, light) {
  const p=pane.pointer;
  if (!p || p.x<=pane.width-130) return;
  const z=shown.find(r=>p.y>=r.y-3 && p.y<=r.y+r.h+3)?.z;
  if (!z) return;
  const rows=[`Zone ★${z.score}  ${px(z.lo)}${z.hi>z.lo?' – '+px(z.hi):''}`,
    ...z.items.map(l=>`${l.name}  ${px(l.p)}  +${l.w}`)];
  if (z.vwap) rows.push(`${z.vwap}  +${o.vwapBonus}`);
  const scale = pane.textScale ?? 1, size = 11 * scale;
  ctx.font=`${size}px ${FONT}`;
  const w=Math.max(...rows.map(s=>ctx.measureText(s).width))+12*scale, h=(rows.length*15+8)*scale;
  const x=Math.max(0,Math.min(p.x+14,pane.width-w-8)), y=Math.max(4,p.y-h-10);
  pane.labelSlots?.reserve(x, x + w, y, y + h);
  ctx.fillStyle=light?'#f5f5f5':'#252934';ctx.fillRect(x,y,w,h);
  rows.forEach((s,i)=>ixrTxt(ctx,s,x+6*scale,y+(5+i*15)*scale,light?'#252934':'#d1d4dc',size,'left','top'));
}
export function paintStudy({ctx,bounding,xAxis,yAxis,list,o,id,data,tick,barSpace,visibleRange,BT,light}) {
const kLineDataList=list, l=list, S=data, tickOf=()=>tick;
const scale = bounding.textScale ?? 1, size = 10 * scale;
// Các đường phủ toàn khung không mang trục thời gian; neo nhãn vào nến cuối của biểu đồ.
const leftX = bounding.latestX ?? 0, rightX = bounding.latestX ?? bounding.width;
const smtCol = (o, k) => o[k] || SMT_AUTO[k]?.[light ? 0 : 1] || "#868c97";
const noteFor=(_ctx,_box,_id,text)=>{ if(text) ixrTxt(ctx,text,8,bounding.height-6,light?'rgba(90,90,90,.85)':'rgba(150,150,160,.85)',11*scale,'left','bottom'); };
switch(id) {
case "TV_IB": {
const {t0, hi, lo, prev}=data;
    const i0 = Math.max(0, idxOf(kLineDataList, t0 * 1000)), start = xAxis.convertToPixel(i0);
    const x0 = o.fromStart ? start : 0, anchorX = bounding.latestX == null ? x0 : start, rng = hi - lo;
    if (o.shade) { const y1 = yAxis.convertToPixel(hi), y2 = yAxis.convertToPixel(lo); ctx.fillStyle = rgba(o.color, o.alpha); ctx.fillRect(x0, y1, bounding.width - x0, y2 - y1); }
    const line = (p, t, dash, a = 0.9) => {
      const y = yAxis.convertToPixel(p); if (y < 0 || y > bounding.height) return;
      ctx.strokeStyle = rgba(o.color, a); ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]);
      if (o.labels) {
        ctx.fillStyle = o.color; ctx.font = `${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
        drawStudyLabel(bounding, `${t} ${px(p)}`, anchorX + 4, y - 2, size, anchorX, y, dash.length ? 1 : 0);
      }
    };
    const tag = prev ? "Prev IB" : "IB";
    line(hi, `${tag} High`, []); line(lo, `${tag} Low`, []);
    if (o.mid) line((hi + lo) / 2, "IB Mid", [2, 3], 0.6);
    for (const m of [o.x1 && 0.5, o.x2 && 1, o.x3 && 1.5, o.x4 && 2].filter(Boolean)) { line(hi + rng * m, `IB +${m}×`, [4, 4], 0.5); line(lo - rng * m, `IB −${m}×`, [4, 4], 0.5); }
    return false;
}
case "TV_PLAN": {
const {levels,zones}=data;
    if (!levels.length) { ctx.fillStyle = "rgba(134,140,151,0.9)"; ctx.font = `${11 * scale}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "top"; ctx.fillText("Level plan: waiting for day history from the server", bounding.width - 8, 22); return false; }
    if (o.lines) {
      ctx.setLineDash([2, 4]); ctx.font = `${9.5 * scale}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
      for (const l of levels) {
        const y = yAxis.convertToPixel(l.p); if (y < 0 || y > bounding.height) continue;
        ctx.strokeStyle = rgba(o.lineColor, 0.55); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounding.width, y); ctx.stroke();
        ctx.fillStyle = rgba(o.lineColor, 0.9);
        drawStudyLabel(bounding, l.name, leftX + 4, y - 1, 9.5 * scale, leftX, y, 2);
      }
      ctx.setLineDash([]);
    }
    const strong = zones.filter(z => z.score >= o.minScore).sort((a, b) => b.score - a.score).slice(0, o.maxZones), top = Math.max(...strong.map(z => z.score), 1);
    const PLAN_SHOWN = [];
    for (const z of strong) {
      const y1 = yAxis.convertToPixel(z.hi), y0 = yAxis.convertToPixel(z.lo), y = Math.min(y0, y1) - 2, h = Math.max(4, Math.abs(y0 - y1) + 4);
      if (y > bounding.height || y + h < 0) continue;
      const a = 0.05 + 0.13 * (z.score - o.minScore) / Math.max(1, top - o.minScore);
      ctx.fillStyle = rgba(o.zoneColor, a); ctx.fillRect(0, y, bounding.width, h);
      ctx.strokeStyle = rgba(o.zoneColor, 0.25 + a * 2); ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(bounding.width, y + 0.5); ctx.moveTo(0, y + h - 0.5); ctx.lineTo(bounding.width, y + h - 0.5); ctx.stroke();
      PLAN_SHOWN.push({ y, h, z });
    }
    if (o.labels) {
      const rowH = 14 * scale, right = rightX - 4;
      ctx.font = `600 ${size}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "middle";
      let prev = -99;
      for (const { y, h, z } of [...PLAN_SHOWN].sort((a, b) => a.y - b.y)) {
        const cy = y + h / 2; if (cy - prev < rowH) continue; prev = cy;
        const t = `★${z.score}`, w = ctx.measureText(t).width + 8 * scale;
        const left = right - w, top = cy - rowH / 2;
        if (bounding.latestX != null && (right <= 0 || left >= bounding.width)) continue;
        bounding.labelSlots?.reserve(left, right, top, top + rowH);
        ctx.fillStyle = rgba(o.zoneColor, 0.9); ctx.fillRect(left, top, w, rowH);
        ctx.fillStyle = "#111"; ctx.fillText(t, right - 4 * scale, cy);
      }
    }
    zoneHover(ctx,bounding,PLAN_SHOWN,o,light);
    return false;
}
case "TV_DAILY": {
    const days = S?.days || [], weeks = S?.weeks || [], td = days[days.length - 1], pd = days[days.length - 2], pw = weeks[weeks.length - 2];
    if (!td) return false;
    const L = [];
    if (o.prevHL && pd?.eth) L.push([pd.eth.h, "PDH", o.prevColor], [pd.eth.l, "PDL", o.prevColor]);
    if (o.prevC && pd?.eth) L.push([pd.eth.c, "PD close", o.prevColor]);
    if (o.prevRth && pd?.rth) L.push([pd.rth.h, "P-RTH H", o.rthColor], [pd.rth.l, "P-RTH L", o.rthColor], [pd.rth.c, "P-RTH close", o.rthColor]);
    if (o.todayOpen && td.eth) L.push([td.eth.o, "Day open", o.openColor]);
    if (o.rthOpen && td.rth) L.push([td.rth.o, "RTH open", o.openColor]);
    if (o.on && td.ovn) L.push([td.ovn.h, "ON high", o.onColor], [td.ovn.l, "ON low", o.onColor]);
    if (o.prevWeek && pw) L.push([pw.h, "PWH", o.weekColor], [pw.l, "PWL", o.weekColor]);
    const left = o.labelPos === "left", size = o.textSize * scale;
    const start = xAxis.convertToPixel(Math.max(0, idxOf(kLineDataList, td.t * 1000)));
    const x0 = o.fromToday ? start : 0, anchorX = left ? (bounding.latestX == null ? x0 : start) : rightX;
    ctx.font = `${size}px ${FONT}`; ctx.textBaseline = "bottom";
    for (const [p, t, c] of L) {
      const y = yAxis.convertToPixel(p); if (y < 0 || y > bounding.height) continue;
      ctx.strokeStyle = c; ctx.lineWidth = o.width; ctx.setLineDash(dashOf(o.style)); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      if (o.labels) {
        ctx.fillStyle = c; ctx.textAlign = left ? "left" : "right";
        const offset = left ? 4 : bounding.latestX == null ? -70 : -6;
        drawStudyLabel(bounding, `${t} ${px(p)}`, anchorX + offset, y - 2, size, anchorX, y);
      }
    }
    return false;
}
case "TV_SESSIONS": {
    const [a, b] = visIdx(kLineDataList, visibleRange), half = barSpace.bar / 2;
    if (BT.k === "m" && BT.n >= 1440) return false;
    let prevRth = null;
    for (let i = a; i < b; i++) {
      const t = kLineDataList[i].timestamp / 1000, rth = isRTH(t), { m } = nyMinute(t), x = xAxis.convertToPixel(i);
      const c = rth ? (o.ib && m < 570 + o.ibMin ? o.ibColor : o.rthColor) : o.on ? o.onColor : null;
      if (c) { ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(x - half, 0, barSpace.bar + 0.5, bounding.height); }
      if (o.openLines && prevRth === false && rth) { ctx.strokeStyle = rgba(o.rthColor, 0.8); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x - half, 0); ctx.lineTo(x - half, bounding.height); ctx.stroke(); ctx.setLineDash([]); }
      prevRth = rth;
    }
    return false;
}
case "TV_TIMER": {
const k=data;
    let t;
    if (BT.k === "m" || BT.k === "s") { const span = BT.k === "m" ? BT.n * 60 : BT.n, left = Math.max(0, k.timestamp / 1000 + span - Date.now() / 1000), h = Math.floor(left / 3600), mm = Math.floor(left % 3600 / 60), ss = Math.floor(left % 60); t = (h ? h + ":" + String(mm).padStart(2, "0") : mm) + ":" + String(ss).padStart(2, "0"); }
    else if (BT.k === "V") t = `${Math.max(0, BT.n - k.volume)} vol left`;
    else if (BT.k === "R") t = `${Math.max(0, BT.n - Math.round((k.high - k.low) / tickOf()))} ticks left`;
    else if (BT.k === "T") t = `${BT.n} tick bars`;
    else t = `brick ${BT.n}t`;
    ctx.font = `600 ${o.size * scale}px ${FONT}`;
    const w = ctx.measureText(t).width + 10 * scale, h = (o.size + 8) * scale;
    const x = o.pos === "corner" ? bounding.width - w - 72 : (bounding.latestX ?? xAxis.convertToPixel(kLineDataList.length - 1)) + barSpace.bar / 2 + 6;
    const y = o.pos === "corner" ? bounding.height - h - 6 : yAxis.convertToPixel(k.close) + 12;
    if (x < bounding.width && x + w > 0 && y < bounding.height && y + h > 0) bounding.labelSlots?.reserve(x, x + w, y, y + h);
    ctx.fillStyle = rgba(o.bg, 0.85); ctx.fillRect(x, y, w, h); ctx.fillStyle = o.color; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(t, x + 5 * scale, y + h / 2);
    return false;
}
case "TV_REACT": {
const ev=data;
    const size = o.textSize * scale;
    ctx.font = `${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    // Khung tĩnh tự xếp các lần chạm; biểu đồ dùng chung Smart price labels.
    const taken = bounding.latestX == null && !bounding.labelSlots ? [] : null;
    for (const e of ev) {
      if (e.i < visibleRange.from - 1 || e.i > visibleRange.to) continue;
      const x = xAxis.convertToPixel(e.i), y = yAxis.convertToPixel(e.p);
      if (y < 0 || y > bounding.height) continue;
      let yy = 0;
      if (taken) {
        for (const t of taken) if (Math.abs(t.x - x) < 80 * scale && Math.abs(t.y - y) < 12 * scale) yy += 12 * scale;
        taken.push({ x, y });
      }
      const c = e.held == null ? o.testColor : e.held ? o.heldColor : o.brokenColor;
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 7); ctx.fill();
      drawStudyLabel(bounding, e.text, x + 4, y - 2 - yy, size, x, y);
    }
    return false;
}
case "DC_SWING": {
    ctx.font = `${o.textSize}px ${FONT}`; ctx.textAlign = "left";
    for (const x of data) {
      if (x.i > visibleRange.to || (x.end != null && x.end < visibleRange.from)) continue;
      if (o.onlyOpen && x.end != null) continue;
      const y = yAxis.convertToPixel(x.p), x0 = xAxis.convertToPixel(x.i), x1 = x.end != null ? xAxis.convertToPixel(x.end) : bounding.width, c = x.hi ? o.highColor : o.lowColor;
      ctx.strokeStyle = c; ctx.lineWidth = o.width; ctx.setLineDash(dashOf2(o.style)); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      if (o.labels) {
        ctx.fillStyle = c; ctx.textBaseline = x.hi ? "bottom" : "top";
        const textY = yAxis.convertToPixel(x.hi ? x.p + o.textOffset * tick : x.p - o.textOffset * tick);
        drawStudyLabel(bounding, px(x.p), x0 + 3, textY, size, x0, y);
      }
    }
    return false;
}
case "DC_FVG": {
    for (const g of data) {
      if (g.i > visibleRange.to || (g.end != null && (g.end < visibleRange.from || !o.showFilled))) continue;
      const x0 = xAxis.convertToPixel(g.i) - barSpace.bar / 2, x1 = g.end != null ? xAxis.convertToPixel(g.end) : bounding.width, y0 = yAxis.convertToPixel(g.hi), y1 = yAxis.convertToPixel(g.lo), c = g.up ? o.upColor : o.downColor;
      ctx.fillStyle = rgba(c, g.end != null ? o.alpha * 0.4 : o.alpha); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    return false;
}
case "DC_GAPS": {
    noteFor(ctx, bounding, "DC_GAPS", data.length ? null : `Gap Detector: no ${o.sessionOnly ? "session " : ""}gap of ${o.min}+ ticks in the loaded bars`);
    ctx.font = `${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    for (const g of data) {
      if (g.i > visibleRange.to || (g.end != null && (g.end < visibleRange.from || !o.showFilled))) continue;
      const x0 = xAxis.convertToPixel(g.i) - barSpace.bar / 2, x1 = g.end != null ? xAxis.convertToPixel(g.end) : bounding.width, y0 = yAxis.convertToPixel(g.hi), y1 = yAxis.convertToPixel(g.lo), c = g.up ? o.upColor : o.downColor;
      ctx.fillStyle = rgba(c, g.end != null ? o.alpha * 0.4 : o.alpha); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.fillStyle = c; drawStudyLabel(bounding, `gap ${Math.round((g.hi - g.lo) / tick)}t`, x0 + 3, y0 - 1, size, x0, y0);
    }
    return false;
}
case "DC_IMPORTANT": {
const lastDays=(n,skip=true)=>(skip ? S.days.slice(0,-1):S.days).slice(-n);
    const L = [];
    const add = (r, tag, alpha) => { if (!r) return;
      if (o.hl) { L.push([r.h, `${tag}H`, o.hiColor, alpha], [r.l, `${tag}L`, o.loColor, alpha]); }
      if (o.oc) { L.push([r.o, `${tag}O`, o.openColor, alpha], [r.c, `${tag}C`, o.closeColor, alpha]); }
      if (o.mid && r.h != null) L.push([(r.h + r.l) / 2, `${tag}Mid`, o.midColor, alpha]);
      if (o.poc && r.poc != null) L.push([r.poc, `${tag}POC`, o.pocColor, alpha]);
      if (o.va && r.vah != null) L.push([r.vah, `${tag}VAH`, o.vaColor, alpha], [r.val, `${tag}VAL`, o.vaColor, alpha]);
    };
    lastDays(o.days, o.skipLast).reverse().forEach((d, n) => add(o.session === "rth" ? d.rth : d.eth, n ? `D-${n + 1} ` : "PD", Math.max(0.35, 1 - n * 0.25)));
    if (o.week) { const w = S?.weeks || []; add(w[w.length - 2], "PW", 0.9); }
    for (const [p, t, c, a] of L) if (p != null) drawLevelLine(ctx, bounding, yAxis, p, rgba(c, a), o.labels ? `${t} ${px(p)}` : "", dashOf2(o.style), 0, o.width);
    return false;
}
case "DC_PML": {
    const days = S?.days || [], td = days[days.length - 1], base = o.base === "rthOpen" ? td?.rth?.o : o.base === "prevClose" ? days[days.length - 2]?.eth?.c : td?.eth?.o;
    if (base == null) return false;
    const top = yAxis.convertFromPixel(0), bot = yAxis.convertFromPixel(bounding.height);
    for (let n = -60; n <= 60; n++) {
      const p = o.mode === "pct" ? base * (1 + n * o.step / 100) : base + n * o.step;
      if ((p > top || p < bot) && Math.abs(n) > o.minLevels) continue;
      const c = n === 0 ? o.zeroColor : n > 0 ? o.resColor : o.supColor;
      drawLevelLine(ctx, bounding, yAxis, p, c, `${n > 0 ? "+" : ""}${o.mode === "pct" ? (n * o.step).toFixed(2) + "%" : (n * o.step).toFixed(2)}`, n === 0 ? [] : dashOf2(o.style), 0, n === 0 ? 1.5 : 1);
    }
    return false;
}
case "DC_PIVOT": {
const lastDays=n=>S.days.slice(0,-1).slice(-n);
    const pd = lastDays(1)[0], r = o.session === "rth" ? pd?.rth : pd?.eth; if (!r) return false;
    const { h, l, c } = r, P = (h + l + c) / 3, R = h - l, lv = [["P", P]];
    if (o.type === "fib") lv.push(["R1", P + 0.382 * R], ["R2", P + 0.618 * R], ["R3", P + R], ["S1", P - 0.382 * R], ["S2", P - 0.618 * R], ["S3", P - R]);
    else if (o.type === "camarilla") lv.push(["R1", c + R * 1.1 / 12], ["R2", c + R * 1.1 / 6], ["R3", c + R * 1.1 / 4], ["R4", c + R * 1.1 / 2], ["S1", c - R * 1.1 / 12], ["S2", c - R * 1.1 / 6], ["S3", c - R * 1.1 / 4], ["S4", c - R * 1.1 / 2]);
    else lv.push(["R1", 2 * P - l], ["R2", P + R], ["R3", h + 2 * (P - l)], ["S1", 2 * P - h], ["S2", P - R], ["S3", l - 2 * (h - P)]);
    for (const [t, p] of lv) drawLevelLine(ctx, bounding, yAxis, p, t === "P" ? o.pColor : t[0] === "R" ? o.rColor : o.sColor, `${t} ${px(p)}`, dashOf2(o.style), 0, o.width);
    return false;
}
case "DC_SESSMARK": {
    ctx.font = `${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "top";
    for (let i = Math.max(1, visibleRange.from); i < Math.min(l.length, visibleRange.to); i++) {
      const m0 = nyMinute(l[i - 1].timestamp / 1000).m, m1 = nyMinute(l[i].timestamp / 1000).m;
      for (const [k, name, at] of SESS_DEF) {
        if (!o[k]) continue;
        const crossed = m0 <= m1 ? m0 < at && m1 >= at : m0 < at || m1 >= at; if (!crossed) continue;
        const x = xAxis.convertToPixel(i) - 0.5, c = o[k + "Color"];
        ctx.strokeStyle = rgba(c, 0.7); ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bounding.height); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = c; drawStudyLabel(bounding, name, x + 3, 4, size, x, 0, 2);
      }
    }
    return false;
}
case "DC_CONFL": {
const last={close:data.last};
    ctx.font = `${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    for (const z of data.z) {
      const y0 = yAxis.convertToPixel(z.hi + tick), y1 = yAxis.convertToPixel(z.lo - tick); if (y1 < 0 || y0 > bounding.height) continue;
      const res = z.lo > last.close, c = res ? o.resColor : o.supColor, a = Math.min(0.45, 0.08 + (z.n - o.minN) * 0.06 + 0.06);
      ctx.fillStyle = rgba(c, a); ctx.fillRect(0, y0, bounding.width, y1 - y0);
      const y = (y0 + y1) / 2; ctx.fillStyle = rgba(c, 0.95);
      drawStudyLabel(bounding, `×${z.n} ${z.what}`, leftX + 6, y, size, leftX, y);
    }
    return false;
}
case "DC_ABS": {
    const top = yAxis.convertFromPixel(0), bot = yAxis.convertFromPixel(bounding.height);
    for (const [step, c, w, lab] of [[o.minor, o.minorColor, 1, false], [o.major, o.majorColor, 1.4, true]]) {
      if (!step || (top - bot) / step > 80) continue;
      for (let p = Math.ceil(bot / step) * step; p <= top; p += step) { if (!lab && o.major && Math.abs(p / o.major - Math.round(p / o.major)) < 1e-9) continue; drawLevelLine(ctx, bounding, yAxis, p, c, lab && o.labels ? px(p) : "", dashOf2(o.style), 0, w, "left"); }
    }
    return false;
}
case "TV_ER": {
const r=data;
    if (r.vix == null) { ixrTxt(ctx, "Expect Range: no VIX close yet", bounding.width - 8, 14, "#868c97", 11 * scale, "right"); return false; }
    const x1 = xAxis.convertToPixel(r.i), x2 = bounding.latestX == null
      ? xAxis.convertToPixel(list.length - 1 + o.extendBars) : bounding.latestX + o.extendBars * barSpace.bar;
    const line = o.lineCol || (light ? "#555555" : "#868c97"), text = o.txtCol || (light ? "#333333" : "#b2b5be");
    const size = ({ tiny: 10, small: 11, normal: 12 }[o.lblSize] || 11) * scale;
    const level = (y, tag) => {
      const py = yAxis.convertToPixel(y), s = `${y.toFixed(2)}   ${tag}`; ctx.font = erMono(size); const lx = x2 + 4;
      ctx.strokeStyle = line; ctx.lineWidth = 1; ctx.setLineDash([1, 3]); ctx.beginPath(); ctx.moveTo(x1, py); ctx.lineTo(lx - 4, py); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = text; ctx.textAlign = "left"; ctx.textBaseline = "middle"; drawStudyLabel(bounding, s, lx, py, size, x2, py);
    };
    level(r.open + r.pts / 2, "ER HIGH · +1σ"); level(r.open - r.pts / 2, "ER LOW · -1σ");
    if (o.showHalf) { level(r.open + r.pts / 4, "ER +0.5σ"); level(r.open - r.pts / 4, "ER -0.5σ"); }
    if (o.showOpen) level(r.open, "OPEN");
    if (o.showTable) {
      const vs = erVixStat(r.now), es = erDoneStat(r.done), vh = vs === "HIGH" || vs === "EXTREME", eh = es === "HIGH" || es === "EXTREME";
      const cells = [[{ t: "VIX Filter" }, { t: r.now.toFixed(2), hi: vh }, { t: vs, hi: vh }], [{ t: "Exp Range" }, { t: `${Math.round(r.pts)} pts`, hi: eh }, { t: es, hi: eh }]];
      if (o.showReal) cells.push([{ t: "Realized" }, { t: `${r.real.toFixed(2)} pts` }, { t: `${Math.round(r.done)}%` }]);
      erTable(ctx, bounding, o, cells);
    }
    return false;
}
case "TV_SSMT": {
    for (const s of data) {
      const x0 = qtX(list, xAxis, s.t0), x1 = qtX(list, xAxis, s.t1), y0 = yAxis.convertToPixel(s.p0), y1 = yAxis.convertToPixel(s.p1);
      if (x1 < 0 || x0 > bounding.width) continue;
      if (!o.hideLines) { ctx.strokeStyle = smtCol(o, (s.hid ? "hc" : "c") + s.key); ctx.lineWidth = o.width; ctx.setLineDash(SMT_DASH[s.hid ? o.hiddenStyle : o.normalStyle] || []); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]); }
      if (!o.hideLabels) {
        const x = qtX(list, xAxis, Math.round((s.t0 + s.t1) / 2)), y = (y0 + y1) / 2;
        ctx.font = `400 ${11 * scale}px ${FONT}`; ctx.fillStyle = smtCol(o, "text");
        ctx.textAlign = "center"; ctx.textBaseline = s.dir < 0 ? "bottom" : "top";
        drawStudyLabel(bounding, `${s.src}${s.hid ? " hd" : ""} SSMT`, x, y + (s.dir < 0 ? -3 : 3), 11 * scale, x, y);
      }
    }
    return false;
}
case "TV_OFPLAN": {
const r=data;
    const box = (lo, hi, c, txt) => {
      const y0 = yAxis.convertToPixel(hi), y1 = yAxis.convertToPixel(lo), h = Math.max(2, y1 - y0); if (y0 > bounding.height || y1 < 0) return;
      ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(0, y0, bounding.width, h); ctx.strokeStyle = rgba(c, 0.8); ctx.lineWidth = 1; ctx.strokeRect(-1, Math.round(y0) + 0.5, bounding.width + 2, Math.round(h));
      if (o.labels) {
        const y = y0 + h / 2;
        ctx.font = `600 ${size}px ${FONT}`; ctx.fillStyle = c; ctx.textAlign = "right"; ctx.textBaseline = "middle";
        drawStudyLabel(bounding, txt, rightX - 8, y, size, rightX, y);
      }
    };
    const line = (p, c, dash, txt) => {
      const y = Math.round(yAxis.convertToPixel(p)) + 0.5; if (y < 0 || y > bounding.height) return;
      ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]);
      if (o.labels) {
        ctx.font = `400 ${size}px ${FONT}`; ctx.fillStyle = c; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        drawStudyLabel(bounding, txt, leftX + 8, y - 7 * scale, size, leftX, y, 2);
      }
    };
    if (o.targets) for (const t of r.targets) if (t.hi >= S.last - 500 && t.lo <= S.last + 500) box(t.lo, t.hi, light ? "#8b1a1a" : "#c62828", `Target ${t.name}`);
    for (const z of r.zones) if (z.grade === "A" || z.grade === "B" || ((z.grade === "TK" || z.grade === "R") && o.liquidity)) box(z.lo, z.hi, OFP_C[z.grade], `Z${z.no} ${z.grade} ${z.score}`);
    if (o.gex) for (const g of r.gex.list) line(g.p, "#b48cff", [6, 4], g.name);
    if (o.tpo) for (const z of r.zones) for (const l of z.levels) if (l.tpo) line(l.p, "#ffaa5a", [1, 3], l.n);
    return false;
}
}
}
