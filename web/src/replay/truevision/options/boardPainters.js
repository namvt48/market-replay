// Offline port of named chart functions only. No page runtime, transport, timers or storage.
import { CameraLabels } from '../../camera-labels'
import { drawStudyLabel } from '../study-text'
import { px, rgba, FONT, idxOf, label, lowerBound, tlAt, gexLevels, tagLabel } from './drawing-math.js'

// Số nằm trong bubble phải giữ nguyên tâm. Ưu tiên block lớn khi các số trùng nhau.
function drawPrintNumbers(ctx, bounding, marks, colour, slots) {
  ctx.fillStyle = colour; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const { x, y, txt, font, size, textHalf } of marks) {
    if (!size || x + textHalf <= 0 || x - textHalf >= bounding.width) continue;
    const half = size / 2, center = y + 0.5;
    if (!slots.reserveFixed(x - textHalf, x + textHalf, center - half, center + half)) continue;
    ctx.font = font;
    ctx.fillText(txt, x, center);
  }
}

function drawPrintTags(ctx, bounding, marks, colour, slots) {
  const { scale, width, height } = bounding, half = 9 * scale;
  ctx.font = 'bold ' + 11 * scale + 'px Inter, sans-serif'; ctx.textBaseline = "middle"; ctx.textAlign = "center";
  for (const { x, y, rad } of marks) slots.reserve(x - rad, x + rad, y - rad - 3, y + rad + 3);
  // Vẽ hết đường nối trước để chúng không đè lên chữ của block gần hơn.
  ctx.strokeStyle = rgba(colour, 0.6); ctx.lineWidth = 1;
  for (const g of marks) {
    if (!g.tag || g.y < 0 || g.y > height) continue;
    const w = ctx.measureText(g.txt).width + 12 * scale, left = g.x - w / 2;
    if (left >= width || left + w <= 0) continue;
    const above = g.y - g.rad - 22 * scale;
    const target = above >= half ? above : g.y + g.rad + 20 * scale;
    if (target + half > height) continue;
    const ty = slots.place(target, left, left + w, half, half, 4 * (2 * half + 2));
    if (ty === null) continue;
    g.ty = ty; g.w = w;
    const side = ty < g.y ? -1 : 1;
    ctx.beginPath(); ctx.moveTo(g.x + 0.5, ty - side * half);
    ctx.lineTo(g.x + 0.5, g.y + side * (g.rad + 3)); ctx.stroke();
  }
  ctx.strokeStyle = rgba(colour, 0.9);
  for (const { x, ty, w, txt } of marks) {
    if (ty === undefined) continue;
    ctx.fillStyle = "rgba(20,20,24,.92)";
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, ty - half, w, 2 * half, 4) : ctx.rect(x - w / 2, ty - half, w, 2 * half);
    ctx.fill(); ctx.stroke(); ctx.fillStyle = colour; ctx.fillText(txt, x, ty + 0.5);
  }
}

export function boardPainters({S,replay,optsOf,tickOf,barSec,gexOf,gexSlices,gexSpotAt,etfRatio,optTimeline,ivwEtf,dpDay,nyDay,stripW,stripBar,noteFor,light}) {
const tagAt = (...args) => tagLabel(stripW(), ...args);
const COL = { up: "#22ab94", down: "#f23645", amber: "#f5c542", violet: "#a78bfa", vwap: "#e6e9ef", ema: "#f0a14a", poc: "#e05ad7" };
const NAMES = { cw: "CW", pw: "PW", flip: "FLIP", gc: "GAMMA C", gp: "GAMMA P", dc: "DEX C", dp: "DEX P", zg: "ZERO G", mp: "MAX PAIN", mag: "MAGNET",
                oic: "OI C", oip: "OI P", cwa: "CW ALL", pwa: "PW ALL", hfl: "HAU FLIP", hsg: "HAU SHORT", hlg: "HAU LONG" };
const SKIP = new Set(["p", "net", "iv", "ch", "hf", "pin", "key", "vol", "em"]);
const lvColor = k => /^(cw|gc|pos|cwa|oic|hlg)$/.test(k) ? COL.up : /^(pw|gp|neg|pwa|oip|hsg)$/.test(k) ? COL.down : /^(flip|zg|hfl)$/.test(k) ? COL.amber : /^(dc|dp)$/.test(k) ? COL.violet : "#8b93a3";
const tvNow = () => S.tv;
function tvLevels() {
  const tv = tvNow();
  if (!tv?.qo1 || !S.ohlc?.length) return [];
  const at = tv.at, bar = S.ohlc[lowerBound(S.ohlc, Math.floor(at) + 1) - 1];
  if (!bar) return [];
  const r = bar[4] / tv.spot, out = [];
  for (const t of tv.qo1.split("|").slice(6)) {
    const i = t.indexOf("="); if (i <= 0) continue;
    const key = t.slice(0, i).toLowerCase(), val = t.slice(i + 1);
    if (SKIP.has(key)) continue;
    if (key === "l") { for (const e of val.split(",")) { const [nm, v, kind] = e.split(":"); const k = parseFloat(v); if (isFinite(k) && kind) out.push({ key: nm === "Call Wall" ? "cw" : nm === "Put Wall" ? "pw" : kind, name: nm.toUpperCase(), k }); } }
    else if (!val.includes(":")) { const vs = val.split(",").map(parseFloat).filter(isFinite); vs.forEach((k, j) => out.push({ key, k, name: key === "top" ? `#${j + 1}` : (NAMES[key] || key.toUpperCase()) + (vs.length > 1 ? ` ${j + 1}` : "") })); }
  }
  const merged = [];
  for (const l of out) {
    if (Math.abs(l.k / tv.spot - 1) > 0.15) continue;
    const y = Math.round(l.k * r * 4) / 4, m = merged.find(x => Math.abs(x.y - y) < 0.01);
    m ? (m.name += " · " + l.name) : merged.push({ ...l, y });
  }
  return merged.sort((a, b) => b.y - a.y).map(l => ({ ...l, etf: tv.ticker }));
}
function strikeLine(ctx, bounding, yAxis, k, r, color, text, dash, width = 1) {
  const tick = tickOf(), p = Math.round(k * r / tick) * tick, y = yAxis.convertToPixel(p); if (y < 0 || y > bounding.height) return;
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  if (text) {
    const anchored = bounding.endX !== undefined;
    tagAt(bounding, y, `${text} ${k} · ${px(p)}`, rgba(color, 0.9), "#111",
      anchored ? bounding.endX + 4 : bounding.width - 70, anchored ? "left" : "right");
  }
}
const dpMoney = v => "$" + (v >= 1e9 ? (v / 1e9).toFixed(1) + "B" : v >= 1e6 ? (v / 1e6).toFixed(v >= 1e8 ? 0 : 1).replace(/\.0$/, "") + "M" : Math.round(v / 1e3) + "K");
const dpTs = (list, ms) => idxOf(list, ms - 1) + 1;
const dpEtf = () => ["QQQ", "SPY"].includes(ivwEtf()) ? ivwEtf() : null;
const LVR = {};
return {
TV_LEVELS: ({ ctx, bounding, yAxis, xAxis, kLineDataList, barSpace }) => {
    const o = optsOf("TV_LEVELS"), lv = tvLevels(), ink = light ? "#2b2b2b" : "#c1c1c1";
    const { canvas, scale } = bounding, size = o.textSize * scale;
    const afterBar = o.place === "last" && kLineDataList.length;
    const lx = afterBar ? (canvas.latestX ?? xAxis.convertToPixel(kLineDataList.length - 1)) + barSpace.bar + o.gap
      : stripW() ? bounding.width - stripW() + 6 : bounding.width - 4;
    const align = !stripW() && !afterBar && canvas.latestX !== undefined ? "right" : "left";
    const dash = o.lineStyle === "dotted" ? [1, 3] : o.lineStyle === "dashed" ? [5, 4] : [];
    noteFor(ctx, bounding, "TV_LEVELS", !(replay.on && !lv.length) ? "" : LVR.busy ? "TrueVision Levels: loading the levels of the moment replayed…" : "TrueVision Levels: no levels archived for the moment replayed");
    ctx.font = `${size}px ${FONT}`; ctx.textBaseline = "middle";
    const used = [];
    for (const l of lv) {
      const y = yAxis.convertToPixel(l.y); if (y < 0 || y > bounding.height) continue;
      const c = o.colorMode === "type" ? lvColor(l.key) : o.colorMode === "single" ? o.color : ink;
      const end = o.style === "text" || (afterBar && canvas.latestX !== undefined) ? lx - 8 : bounding.width;
      ctx.strokeStyle = rgba(c.startsWith("#") ? c : "#888888", o.alpha); ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(Math.min(canvas.width, end), y); ctx.stroke(); ctx.setLineDash([]);
      if (!o.labels) continue;
      const names = l.name.split(" · ").map(n => `${l.etf} ${n}`).join(" · "), txt = `${Math.round(l.y)} – ${l.k}   ${names}`;
      if (o.style === "text") {
        ctx.fillStyle = c; ctx.textAlign = align;
        drawStudyLabel(canvas, txt, lx, y, size, lx - 8, y);
      } else {
        const anchored = afterBar && canvas.latestX !== undefined;
        label(bounding, anchored ? lx : bounding.width - 4, y, `${l.etf} ${l.k} · ${l.name}  ${l.y.toFixed(2)}`,
          rgba(c.startsWith("#") ? c : "#888888", 0.85), "#111", anchored ? "left" : "right");
      }
      used.push(y);
    }
    if (o.etfScale && o.style === "text" && S?.tv) {   // the ETF's own prices beside the labels
      const r = typeof etfRatio === "function" ? etfRatio() : null; if (!r) return false;
      const top = yAxis.convertFromPixel(0) / r, bot = yAxis.convertFromPixel(bounding.height) / r, span = Math.abs(top - bot);
      const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50].find(s => bounding.height / (span / s) >= 60 * scale) || 100;
      ctx.fillStyle = rgba(light ? "#5a5a5a" : "#8a8a8a", 0.9); ctx.textAlign = align;
      for (let p = Math.ceil(Math.min(top, bot) / step) * step; p <= Math.max(top, bot); p += step) {
        const y = yAxis.convertToPixel(p * r); if (used.some(u => Math.abs(u - y) < 12 * scale)) continue;
        drawStudyLabel(canvas, +p.toFixed(2) + "", lx, y, size, lx, y, 2);
      }
    }
    return false;
  },
TV_HAU: ({ ctx, bounding, yAxis }) => {
    const h = S?.optx?.hau, o = optsOf("TV_HAU"), r = etfRatio(); if (!h?.rows?.length || !r) return false;
    const tick = tickOf(), mx = Math.max(1e-9, ...h.rows.map(x => Math.max(Math.abs(x[1]), o.std ? Math.abs(x[2]) : 0))), inStrip = !!stripW(), x0 = bounding.width - 4 - (inStrip ? 0 : o.offset), bw = inStrip ? stripBar() : o.width;
    ctx.font = `${10 * bounding.scale}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "right";
    if (o.ladder) for (const [k, hv, sv] of h.rows) {
      const y = yAxis.convertToPixel(Math.round(k * r / tick) * tick); if (y < -10 || y > bounding.height + 10) continue;
      if (o.std && sv) { const w = Math.abs(sv) / mx * bw; ctx.fillStyle = rgba(o.stdColor, 0.45); ctx.fillRect(x0 - w, y - o.thick / 2 - 1, w, 1.5); }
      if (!hv) continue;
      const w = Math.abs(hv) / mx * bw;
      ctx.fillStyle = rgba(hv < 0 ? o.shortColor : o.longColor, 0.85); ctx.fillRect(x0 - w, y - o.thick / 2, w, o.thick);
      if (o.values && !inStrip && Math.abs(hv) / mx >= 0.3) { ctx.fillStyle = o.textColor; drawStudyLabel(bounding.canvas, `${k} ${hv > 0 ? "+" : ""}${hv.toFixed(0)}M`, x0 - w - 4, y, 10 * bounding.scale, x0 - w, y, 2); }
    }
    if (o.lines) {
      if (h.flip != null) strikeLine(ctx, bounding, yAxis, h.flip, r, o.flipColor, o.labels && "Hau flip", [6, 4], 1.5);
      if (h.short != null) strikeLine(ctx, bounding, yAxis, h.short, r, o.shortColor, o.labels && "Hau short γ", [], 1.5);
      if (h.long != null) strikeLine(ctx, bounding, yAxis, h.long, r, o.longColor, o.labels && "Hau long γ", [], 1.5);
    }
    return false;
  },
TV_OPTLV: ({ ctx, bounding, yAxis }) => {
    const x = S?.optx, o = optsOf("TV_OPTLV"), r = etfRatio(); if (!x?.levels || !r) return false;
    const L = x.levels, lb = t => o.labels && t;
    if (o.cw && L.call_wall) strikeLine(ctx, bounding, yAxis, L.call_wall, r, o.cwColor, lb("Call wall"), [], o.width);
    if (o.pw && L.put_wall) strikeLine(ctx, bounding, yAxis, L.put_wall, r, o.pwColor, lb("Put wall"), [], o.width);
    if (o.flip && L.flip) strikeLine(ctx, bounding, yAxis, L.flip, r, o.flipColor, lb("Gamma flip"), [6, 4], o.width);
    (x.maxpain || []).slice(0, o.painN).forEach(([e, k], i) => { if (o.pain && k) strikeLine(ctx, bounding, yAxis, +k, r, o.painColor, lb(`Max pain ${e.slice(5)}`), [2, 3], i ? 1 : o.width); });
    return false;
  },
TV_GEXLV: ({ ctx, kLineDataList, barSpace, bounding, xAxis, yAxis }) => {
    const g = gexOf(), o = optsOf("TV_GEXLV"), r = etfRatio(), rows = optTimeline(); if (!g?.slices?.length || !r || !kLineDataList.length) return false;
    const tick = tickOf(), half = barSpace.bar / 2;
    const xAt = t => { const i = idxOf(kLineDataList, t * 1000); return i < 0 ? -1e9 : xAxis.convertToPixel(i) - half + Math.min(1, (t - kLineDataList[i].timestamp / 1000) / (barSec() || 60)) * barSpace.bar; };
    const sl = gexSlices(g).map(([t, snap]) => { const j = g.spot ? -1 : tlAt(rows, t); return [t, gexLevels(snap, g.spot ? gexSpotAt(g, t) ?? +Object.keys(snap)[0] : rows[j]?.[1] ?? +Object.keys(snap)[0])]; }); if (!sl.length) return false;   // Replay: up to the bar played (a past day: its own spot)
    const lastX = bounding.endX ?? xAxis.convertToPixel(kLineDataList.length - 1) + half;
    for (const [key, on, col, name] of [["cw", o.cw, o.cwColor, "Call wall"], ["pw", o.pw, o.pwColor, "Put wall"], ["flip", o.flip, o.flipColor, "Gamma flip"]]) {
      if (!on) continue;
      ctx.strokeStyle = col; ctx.lineWidth = o.width; ctx.beginPath();
      let last = null;
      sl.forEach(([t, lv], s) => {
        const k = lv[key]; if (k == null) { last = null; return; }
        const y = yAxis.convertToPixel(Math.round(k * r / tick) * tick), x0 = xAt(t), x1 = s + 1 < sl.length ? xAt(sl[s + 1][0]) : o.extend ? lastX : xAt(t + 300);
        if (last && last.y !== y) ctx.lineTo(x0, y); else if (!last) ctx.moveTo(x0, y);
        ctx.lineTo(x1, y); last = { y, k, x1 };
      });
      ctx.stroke(); ctx.lineWidth = 1;
      if (last && o.labels) {
        const anchored = bounding.endX !== undefined;
        const x = last.x1 + 4 + (anchored ? 0 : ctx.measureText(name).width + 60 * bounding.scale);
        tagAt(bounding, last.y, `${name} ${last.k} · ${px(last.k * r)}`, rgba(col, 0.9), "#111", x, anchored ? "left" : "right");
      }
    }
    return false;
  },
TV_PREMSTRIKE: ({ ctx, bounding, yAxis }) => {
    const pr = S?.optx?.premium?.rows;   // without S.opt: the pack's [strike, call $, put $]
    const rows = S?.opt?.strikes?.length ? S.opt.strikes : pr?.flatMap(([k, c, p]) => [[k, "C", c], [k, "P", p]]), o = optsOf("TV_PREMSTRIKE"), r = etfRatio(); if (!rows?.length || !r) return false;
    const by = new Map(); for (const [k, side, prem] of rows) { const c = by.get(k) || [0, 0]; c[side === "C" ? 0 : 1] += prem; by.set(k, c); }
    const mx = Math.max(1, ...[...by.values()].flat()), tick = tickOf(), inStrip = stripW() && o.side !== "left", x0 = o.side === "left" ? 4 : bounding.width - 4 - (inStrip ? 0 : o.offset), dir = o.side === "left" ? 1 : -1, bw = inStrip ? stripBar() : o.width;
    ctx.font = `${10 * bounding.scale}px ${FONT}`; ctx.textBaseline = "middle";
    for (const [k, [c, p]] of by) {
      const y = yAxis.convertToPixel(Math.round(k * r / tick) * tick); if (y < -10 || y > bounding.height + 10) continue;
      const wc = c / mx * bw, wp = p / mx * bw, th = o.thick;
      ctx.fillStyle = rgba(o.callColor, 0.85); ctx.fillRect(dir > 0 ? x0 : x0 - wc, y - th, wc, th);
      ctx.fillStyle = rgba(o.putColor, 0.85); ctx.fillRect(dir > 0 ? x0 : x0 - wp, y, wp, th);
      if (o.values && !inStrip && (c + p) / mx >= 0.2) {
        const end = x0 + dir * Math.max(wc, wp);
        ctx.fillStyle = o.textColor; ctx.textAlign = dir > 0 ? "left" : "right";
        drawStudyLabel(bounding.canvas, `${k} C $${(c / 1e6).toFixed(0)}M · P $${(p / 1e6).toFixed(0)}M`,
          x0 + dir * (Math.max(wc, wp) + 4), y, 10 * bounding.scale, end, y, 2);
      }
    }
    return false;
  },
TV_DARKPOOL: ({ ctx, bounding, yAxis, xAxis, kLineDataList: L, visibleRange, barSpace, pointer }) => {
    const { scale } = bounding;
    let hover;
    let shown = 0;
    const o = optsOf("TV_DARKPOOL"), etf = dpEtf();
    if (!etf) { noteFor(ctx, bounding, "TV_DARKPOOL", "Dark pool prints: QQQ / SPY, or NQ / ES (carried over)"); return false; }
    if (!L.length) return false;
    const onEtf = String(S?.symbol || "").toUpperCase().replace(/^#/, "").startsWith(etf), rows = S?.ohlc || [];
    // Tính thêm các nến sát mép có chữ hoặc vòng tròn vẫn giao với pane.
    const reach = Math.max(+o.maxR + 4, +o.minR + 4, o.tags || o.numbers ? 4 * 12 * scale : 0);
    const pad = Math.max(1, Math.ceil(reach / barSpace.bar));
    const from = Math.max(0, visibleRange.from - pad), to = Math.min(L.length, visibleRange.to + pad);
    const t0 = L[from].timestamp / 1000, t1 = L[to - 1].timestamp / 1000 + 60, fut = onEtf ? "" : String(S?.symbol || "").replace(/^#/, "").slice(0, 2);
    // the NY weekdays in sight, the last few only (a day's prints cost the server one load)
    const days = []; for (let t = t0; t <= t1 + 86400; t += 86400) { const d = nyDay(Math.min(t, t1)); if (!days.includes(d)) days.push(d); }
    const today = nyDay(replay.t), want = days.filter(d => new Date(d + "T12:00Z").getUTCDay() % 6).slice(-Math.max(1, +o.days || 1));
    const right = bounding.width - stripW(), minP = +o.minP * 1e6, bigP = +o.bigP * 1e6;
    let loading = false;
    const list = [];
    for (const day of want) {
      const v = dpDay(etf, day, day === today); if (!v) { loading = true; continue; }
      for (const r of v.rows) {
        if (r[3] < minP || r[0] < t0 || r[0] > t1 || (o.rth && !r[5]) || (replay.on && r[0] > replay.t + 60)) continue;
        let p = r[1];
        if (!onEtf) {   // ETF → future: the future / ETF ratio of that minute
          const i = lowerBound(rows, r[0] + 1) - 1, j = lowerBound(v.px, r[0] + 1) - 1;
          if (i < 0 || j < 0 || Math.abs(rows[i][0] - r[0]) > 900 || Math.abs(v.px[j][0] - r[0]) > 900) continue;
          p = r[1] * rows[i][4] / v.px[j][4];
        }
        const k = dpTs(L, r[0] * 1000 + 1) - 1; if (k < 0) continue;
        const x = xAxis.convertToPixel(k);
        if (x + reach <= 0 || x - reach >= right) continue;
        list.push([r, p, x]);
      }
    }
    // the N largest on screen, drawn smallest first so the big ones sit on top
    const top = list.sort((a, b) => b[0][3] - a[0][3]).slice(0, Math.max(1, +o.maxShow || 40)).reverse();
    const pmax = Math.max(1, ...top.map(([r]) => r[3])), marks = [];
    for (const [r, p, x] of top) {
      const y = yAxis.convertToPixel(p);
      const big = r[3] >= bigP, rad = +o.minR + (+o.maxR - +o.minR) * Math.sqrt(r[3] / pmax);
      const radius = rad + (big ? 4 : 1);
      if (y + radius <= 0 || y - radius >= bounding.height) continue;
      const txt = dpMoney(r[3]), tag = big && o.tags;
      const size = o.numbers && rad >= 8 ? Math.max(8, Math.min(12, rad * (txt.length > 4 ? 0.62 : 0.78))) * scale : 0;
      const font = '600 ' + size + 'px Inter, sans-serif';
      if (size) ctx.font = font;
      const textHalf = size ? ctx.measureText(txt).width / 2 : 0;
      const outside = Math.max(-x, x - right);
      if (outside >= radius && outside >= textHalf) {
        if (!tag) continue;
        ctx.font = 'bold ' + 11 * scale + 'px Inter, sans-serif';
        if (outside >= ctx.measureText(txt).width / 2 + 6 * scale) continue;
      }
      shown++;
      if (size || tag) marks.push({ x, y, rad, txt, size, font, textHalf, tag });
      const col = r[4] > 0 ? o.askColor : r[4] < 0 ? o.bidColor : o.midColor;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fillStyle = rgba(col, +o.opacity); ctx.fill();
      ctx.strokeStyle = `rgba(255,255,255,${big ? 0.85 : 0.3})`; ctx.lineWidth = big ? 2 : 1; ctx.stroke();
      if (big) { ctx.strokeStyle = rgba(o.tagColor, 0.55); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, rad + 3, 0, Math.PI * 2); ctx.stroke(); }
      ctx.lineWidth = 1;
      if (pointer && (pointer.x-x)**2 + (pointer.y-y)**2 <= (rad + (big ? 3 : 0) + 2)**2) {
        const side = r[4] > 0 ? 'at the ask' : r[4] < 0 ? 'at the bid' : 'between bid and ask';
        hover = [`DARK POOL ${etf} ${txt} · ${r[2].toLocaleString()} sh @ ${r[1].toFixed(2)}${fut ? ` (${fut} ≈ ${px(p)})` : ''}`,
          `${new Date(r[0] * 1000).toLocaleTimeString('en-GB', { timeZone: 'America/New_York' })} NY · ${side}${r[5] ? '' : ' · extended hours'}`];
      }

    }
    if (marks.length) {
      const slots = bounding.canvas.labelSlots ?? new CameraLabels(right, bounding.height, null);
      marks.reverse();
      if (o.numbers) drawPrintNumbers(ctx, bounding, marks, o.textColor, slots);
      if (o.tags) drawPrintTags(ctx, bounding, marks, o.tagColor, slots);
    }
    ctx.textAlign = "left";
    if (hover) {
      ctx.font = `${11 * scale}px sans-serif`; ctx.textBaseline = 'top';
      const w = Math.max(...hover.map(s => ctx.measureText(s).width)) + 12 * scale, h = (hover.length * 15 + 8) * scale;
      const left = Math.max(0, Math.min(pointer.x + 14, bounding.width - w - 8)), top = Math.max(4, pointer.y - h - 10);
      ctx.fillStyle = light ? '#fff' : '#222'; ctx.fillRect(left, top, w, h);
      ctx.fillStyle = light ? '#222' : '#eee'; hover.forEach((s,i) => ctx.fillText(s, left + 6 * scale, top + (4 + i * 15) * scale));
    }

    noteFor(ctx, bounding, "TV_DARKPOOL", loading && !list.length ? "Dark pool prints: loading…" : null);
    return `${etf} · ${shown} on screen ≥ $${o.minP}M · tag ≥ $${o.bigP}M`;
  },
}
}
