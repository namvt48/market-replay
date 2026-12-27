// Indicator-only extraction from the verified TrueVision NQ client. No application bootstrap or live actions.
import { px, fmtV, rgba, COL, idxOf, label, lowerBound, FONT } from "./format.js";
import { drawStudyLabel } from '../study-text';

export function bigKernel(id, env) {
const { S, BT, HEAT, tf, replay, bigMin, tickOf, inSess, levelsNow, optsOf, tickPx, light, list } = env;
switch (id) {
case "TV_BIG2": {
// deep.js:1104-1144
return {
  name: "TV_BIG2", shortName: "Big Trades 2.0", series: "price", calcParams: [], figures: [], zLevel: -1,
  calc: () => [],
  draw: ({ ctx, kLineDataList: l, visibleRange, barSpace, bounding, xAxis, yAxis, indicator }) => {
    if (!S?.big?.length || !l.length) return false;
    ctx.setLineDash([]);
    const o = optsOf("TV_BIG2"), tick = tickOf(), min = o.min > 0 ? o.min : bigMin, half = barSpace.bar / 2;
    const scale = bounding.textScale ?? 1;
    const from = l[Math.max(0, visibleRange.from - (o.style === "bubble" ? 0 : 400))]?.timestamp ?? 0, lastK = l[l.length - 1];
    const to = lastK.timestamp + (BT.k === "m" ? BT.n * 60000 : 86400000);
    let list = S.big.filter(b => b[2] >= min && inSess(b[0]) && b[0] * 1000 >= from && b[0] * 1000 < to && (!replay.on || b[0] <= replay.t + 60));
    list = list.sort((a, b) => b[2] - a[2]).slice(0, o.maxShow).reverse();   // the largest on top
    const bmax = Math.max(1, ...list.map(b => b[2])), sz = v => o.scale === "equal" ? 1 : o.scale === "linear" ? v / bmax : Math.sqrt(v / bmax);
    const zones = o.style !== "bubble", bubbles = o.style !== "zone";
    for (const b of list) {
      const i = idxOf(l, b[0] * 1000); if (i < 0) continue;
      const col = b[3] ? o.buy : o.sell, x = xAxis.convertToPixel(i);
      if (zones) {   // the order's fill range (one tick at least), from its bar to where price traded back through it
        const p0 = Math.min(b[6] ?? b[1], b[7] ?? b[1]), p1 = Math.max(b[6] ?? b[1], b[7] ?? b[1]);
        const yT = yAxis.convertToPixel(p1 + tick / 2), yB = yAxis.convertToPixel(p0 - tick / 2);
        let j = o.extend === "none" ? i : o.extend === "bars" ? Math.min(l.length - 1, i + o.extendBars) : null;
        if (j == null) { for (let k = i + 1; k < l.length; k++) if (l[k].low <= b[1] && l[k].high >= b[1]) { j = k; break; } }
        const x0 = x - half, x1 = j == null ? bounding.width : xAxis.convertToPixel(j) + half;
        if (x1 >= 0 && x0 <= bounding.width) {
          const h = Math.max(2, yB - yT);
          ctx.fillStyle = rgba(col, o.opacity); ctx.fillRect(x0, yT, x1 - x0, h);
          if (o.border) { ctx.strokeStyle = rgba(col, Math.min(1, o.opacity + 0.35)); ctx.strokeRect(x0 + 0.5, yT + 0.5, x1 - x0 - 1, h - 1); }
          if (o.zoneLabels && x1 - x0 > 30) {
            ctx.fillStyle = rgba(col, Math.min(1, o.opacity + 0.5)); ctx.font = `600 ${10 * scale}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
            drawStudyLabel(bounding, b[2] >= 1000 ? fmtV(b[2]) : String(b[2]), x0 + 2, yT - 1, 10 * scale, x0, yT, 2);
          }
        }
      }
      if (bubbles) {
        const y = yAxis.convertToPixel(b[1]); if (y < -30 || y > bounding.height + 30 || x < -30 || x > bounding.width + 30) continue;
        const r = o.minR + (o.maxR - o.minR) * sz(b[2]);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = rgba(col, o.opacity); ctx.fill();
        if (o.border) { ctx.strokeStyle = rgba(col, Math.min(1, o.opacity + 0.35)); ctx.lineWidth = 1; ctx.stroke(); }
        if (o.numbers && r >= 7) { const t = b[2] >= 1000 ? fmtV(b[2]) : String(b[2]); ctx.fillStyle = rgba(o.textColor, Math.min(1, o.opacity + 0.45)); ctx.font = `600 ${Math.max(8, Math.min(12, r * 0.8)) * scale}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(t, x, y + 0.5); }
      }
    }
    return false;
  },
};
}

case "TV_BIG3": {
// deep.js:1349-1403
function big3Score(b, list, all, o, levels, l) {
  const [ts, p, s, buy, n = 1, slip = 0] = b, tick = tickOf(), why = [];
  let pts = 0;
  const i = idxOf(l, ts * 1000), bar = l[i];
  if (bar && i < l.length - 1 + (o.liveBar ? 1 : 0)) {   // absorbed: its bar closed against it
    if (buy ? bar.close < p - o.absTicks * tick : bar.close > p + o.absTicks * tick) { pts++; why.push("absorbed"); }
  }
  if (all.some(x => x !== b && x[3] === buy && x[0] < ts && ts - x[0] <= o.repSecs && Math.abs(x[1] - p) <= o.repTicks * tick)) { pts++; why.push("repeat at price"); }
  const near = ([lp]) => Math.abs(lp - p) <= o.zonePts;
  const lv = S.eventLevels?.get(Math.floor(ts/60)*60)?.find(near) ?? levels.find(near);
  if (lv) { pts++; why.push(`near ${lv[1]}`); }
  if (o.bigHandPt && s / n >= o.bigLot) { pts++; why.push("large print"); }
  let cancel = null;   // a close beyond its price, its own way, by N points: the read is wrong
  if (bar) for (let j = i; j < l.length; j++) { if (buy ? l[j].close >= p + o.cancelPts : l[j].close <= p - o.cancelPts) { cancel = j; break; } }
  const lvl = pts >= o.lvl3 ? 3 : pts >= o.lvl2 ? 2 : pts >= 1 ? 1 : 0;
  return { i, ts, p, s, buy, n, slip, lot: s / n, pts, why, lvl, cancel };
}
return {
  name: "TV_BIG3", shortName: "Big Trades 3.0", series: "price", calcParams: [], figures: [], zLevel: 1,
  calc: () => [],
  draw: ({ ctx, kLineDataList: l, visibleRange, bounding, xAxis, yAxis, hover }) => {
    if (!S?.big?.length || !l.length) return false;
    ctx.setLineDash([]);
    const o = optsOf("TV_BIG3"), min = o.min > 0 ? o.min : bigMin, tick = tickOf();
    const scale = bounding.textScale ?? 1;
    const from = l[Math.max(0, visibleRange.from)]?.timestamp ?? 0, to = l[l.length - 1].timestamp + (BT.k === "m" ? BT.n * 60000 : 86400000);
    const all = S.big.filter(b => b[2] >= min), levels = levelsNow;
    let list = all.filter(b => inSess(b[0]) && b[0] * 1000 >= from && b[0] * 1000 < to && (!replay.on || b[0] <= replay.t + 60));
    list = list.sort((a, b) => b[2] - a[2]).slice(0, o.maxShow).reverse();
    const bmax = Math.max(1, ...list.map(b => b[2])), sz = v => o.scale === "equal" ? 1 : o.scale === "linear" ? v / bmax : Math.sqrt(v / bmax);
    for (const b of list) {
      const c = big3Score(b, list, all, o, levels, l); if (c.i < 0) continue;
      const x = xAxis.convertToPixel(c.i), y = yAxis.convertToPixel(c.p); if (y < -30 || y > bounding.height + 30) continue;
      const cancelled = c.cancel != null, col = c.buy ? o.buy : o.sell, r = o.minR + (o.maxR - o.minR) * sz(c.s), a = cancelled ? o.opacity * o.cancelDim : o.opacity;
      if (cancelled && o.hideCancelled) continue;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = rgba(col, a); ctx.fill();
      ctx.strokeStyle = rgba("#ffffff", cancelled ? 0.15 : 0.35); ctx.lineWidth = 1; ctx.stroke();
      const rings = !cancelled && o.rings ? c.lvl : 0;
      ctx.lineWidth = o.ringWidth;
      for (let k = 1; k <= rings; k++) { ctx.strokeStyle = rgba(col, 0.95 - k * 0.15); ctx.beginPath(); ctx.arc(x, y, r + k * o.ringGap, 0, Math.PI * 2); ctx.stroke(); }
      ctx.lineWidth = 1;
      if (o.numbers && r >= 7) { const t = c.s >= 1000 ? fmtV(c.s) : String(c.s); ctx.fillStyle = rgba(o.textColor, cancelled ? 0.45 : 1); ctx.font = `600 ${Math.max(8, Math.min(12, r * 0.8)) * scale}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(t, x, y + 0.5); }
      if (!cancelled && o.arrows && c.lvl >= o.arrowLevel) {   // the reversal it points to: absorbed buying -> down, absorbed selling -> up
        const k = l[c.i], down = c.buy, ay = down ? yAxis.convertToPixel(k.high) - 10 : yAxis.convertToPixel(k.low) + 10, s2 = o.arrowSize;
        ctx.fillStyle = down ? o.downColor : o.upColor; ctx.beginPath();
        if (down) { ctx.moveTo(x - s2, ay - s2 * 1.6); ctx.lineTo(x + s2, ay - s2 * 1.6); ctx.lineTo(x, ay); }
        else { ctx.moveTo(x - s2, ay + s2 * 1.6); ctx.lineTo(x + s2, ay + s2 * 1.6); ctx.lineTo(x, ay); }
        ctx.fill();
      }
      if (hover?.near(x,y,r+rings*o.ringGap)) {
        const clock=new Date(c.ts*1000).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour12:false});
        const score = c.lvl ? `Level ${c.lvl} (${c.pts} ${c.pts === 1 ? 'pt' : 'pts'})` : '0 pts';
        const lines = [
          `${c.buy ? 'BUY' : 'SELL'} · ${c.s} ${c.s === 1 ? 'lot' : 'lots'} @ ${px(c.p)} · ${clock} NY`,
          `${c.n} ${c.n === 1 ? 'print' : 'prints'} · ${c.lot.toFixed(1)} lots/print${c.lot >= o.bigLot ? ' (large print)' : ''}`,
          `Slippage: ${c.slip} ${c.slip === 1 ? 'tick' : 'ticks'}`,
          `Absorption ${c.buy ? '↓' : '↑'}: ${score}`,
        ];
        if (c.why.length) lines.push(c.why.join(' · '));
        if (cancelled) lines.push(`Canceled: bar closed ${o.cancelPts} pts ${c.buy ? 'above' : 'below'} the trade price`);
        hover.text = lines.join('\n');
      }
    }
    return false;
  },
};
}

case "TV_BIG": {
// studies.js:184-254
const BIGC = new Map();
function bigInfo(b) {
  const [ts, p, s, buy, n = 1, slip = 0] = b, key = `${ts}|${p}|${s}|${buy}`;
  const c0 = BIGC.get(key); if (c0?.done) return c0;
  const o = optsOf("TV_BIG"), tick = S?.tick || 0.25, rows = S?.ohlc || [], H = o.horizon * 60, R = o.revTicks * tick;
  const minute = Math.floor(ts / 60) * 60, i = lowerBound(rows, minute), bar = rows[i]?.[0] === minute ? rows[i] : undefined;
  let fav1 = 0, favAt = null, advAt = null, through = minute - 60;
  for (let j = i; j < rows.length && rows[j][0] <= ts + H; j++) {
    if (rows[j][0] !== through + 60) break;
    through += 60;
    const r = rows[j], fav = buy ? r[2] - p : p - r[3], adv = buy ? p - r[3] : r[2] - p;
    if (j <= i + 1) fav1 = Math.max(fav1, fav);
    if (favAt == null && fav >= R) favAt = j;
    if (advAt == null && adv >= R) advAt = j;
  }
  const done = through === minute + H && rows[rows.length - 1][0] > ts + H;
  const rev = advAt != null && (favAt == null || advAt < favAt || (advAt === favAt && (buy ? rows[advAt][4] < p : rows[advAt][4] > p))) ? 1 : favAt != null || done ? 0 : null;
  const extreme = bar ? (buy ? bar[2] - p <= 2 * tick : p - bar[3] <= 2 * tick) : false;
  const lot = s / n, sweep = Math.min(1, 0.45 * Math.min(1, slip / 4) + 0.25 * Math.min(1, (n - 1) / 6) + 0.3 * Math.min(1, fav1 / (3 * tick)));
  const c = { key, ts, p, s, buy, n, slip, lot, bigHand: lot >= o.bigLot, extreme, sweep, abs: 1 - sweep, rev, done };
  BIGC.set(key, c);
  return c;
}
const bucketOf = c => `${c.abs >= 0.5 ? "A" : "S"}${c.extreme ? "x" : "m"}${c.bigHand ? "h" : "r"}`;
let bigStatsAt = 0, BIG_STATS = new Map();
function bigOdds(c) {   // measured share of reversals in this kind of order, shrunk towards a prior while samples are few
  if (!bigStatsAt) {
    bigStatsAt = 1; BIG_STATS = new Map();
    for (const b of S?.big || []) { const x = bigInfo(b); if (x.rev == null) continue; const k = bucketOf(x), st = BIG_STATS.get(k) || { n: 0, r: 0 }; st.n++; st.r += x.rev; BIG_STATS.set(k, st); }
  }
  const st = BIG_STATS.get(bucketOf(c)) || { n: 0, r: 0 }, prior = 0.3 + 0.3 * c.abs + (c.extreme ? 0.1 : 0), K = 8;   // ponytail: heuristic prior, the measured rate takes over as resolved orders accumulate
  return { p: (st.r + prior * K) / (st.n + K), n: st.n };
}
return {
  name: "TV_BIG", shortName: "Big Trades", series: "price", calcParams: [], figures: [],
  calc: () => [],
  draw: ({ ctx, kLineDataList, visibleRange, bounding, xAxis, yAxis, hover }) => {
    ctx.setLineDash([]);
    if (!S?.big?.length || !kLineDataList.length) return false;
    const scale = bounding.textScale ?? 1;
    const o = optsOf("TV_BIG"), from = kLineDataList[Math.max(0, visibleRange.from)]?.timestamp ?? 0, lastK = kLineDataList[Math.min(kLineDataList.length - 1, visibleRange.to - 1)];
    const to = lastK.timestamp + (BT.k === "m" ? BT.n * 60000 : 86400000);
    let list = S.big.filter(b => b[2] >= bigMin && inSess(b[0]) && b[0] * 1000 >= from && b[0] * 1000 < to && (!replay.on || b[0] <= replay.t + 60));
    list = list.sort((a, b) => b[2] - a[2]).slice(0, o.maxShow);   // the N largest on screen: zoom in and smaller ones appear
    const bmax = Math.max(1, ...list.map(b => b[2]));
    const sz = v => o.scale === "equal" ? 1 : o.scale === "linear" ? v / bmax : Math.sqrt(v / bmax);
    for (const b of list.reverse()) {
      const i = idxOf(kLineDataList, b[0] * 1000); if (i < 0) continue;
      const x = xAxis.convertToPixel(i), y = yAxis.convertToPixel(b[1]); if (y < -20 || y > bounding.height + 20) continue;
      const c = bigInfo(b), odds = bigOdds(c), r = o.minR + (o.maxR - o.minR) * sz(b[2]), col = c.buy ? o.buy : o.sell;
      ctx.beginPath(); if (o.shape === "square") ctx.rect(x - r, y - r, r * 2, r * 2); else ctx.arc(x, y, r, 0, Math.PI * 2);
      if (o.style === "outline") { ctx.strokeStyle = rgba(col, o.opacity); ctx.lineWidth = c.bigHand ? 2.5 : 1.5; ctx.stroke(); }
      else {
        ctx.fillStyle = rgba(col, o.style === "glass" ? o.opacity * 0.35 : o.opacity); ctx.fill();
        ctx.strokeStyle = o.style === "glass" ? rgba(col, 0.95) : `rgba(255,255,255,${c.bigHand ? 0.75 : 0.28})`; ctx.lineWidth = c.bigHand ? 2 : 1; ctx.stroke();
      }
      ctx.lineWidth = o.ringWidth;
      const rings = odds.p >= o.ring3 ? 3 : odds.p >= o.ring2 ? 2 : odds.p >= o.ring1 ? 1 : 0, rc = o.ringBySide ? col : c.abs >= 0.5 ? o.absColor : o.sweepColor;
      for (let k = 1; k <= rings; k++) {
        const rr = r + k * o.ringGap;
        ctx.strokeStyle = rgba(rc, 0.9 - k * 0.18); ctx.beginPath();
        if (o.shape === "square") ctx.rect(x - rr, y - rr, rr * 2, rr * 2); else ctx.arc(x, y, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
      const txt = b[2] >= 1000 ? fmtV(b[2]) : String(b[2]), fs = o.textSize || Math.max(8, Math.min(12, r * (txt.length > 3 ? 0.78 : 0.95)));
      if (o.numbers && r >= o.minRText) { ctx.fillStyle = o.style !== "solid" && light ? "#111" : o.textColor; ctx.font = `600 ${fs * scale}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(txt, x, y + 0.5); }
      if (o.tooltip && hover?.near(x,y,r+rings*o.ringGap)) {
        hover.text=`${c.buy?'BUY':'SELL'} ${c.s} @ ${px(c.p)} · ${c.n} print${c.n>1?'s':''} · ${c.lot.toFixed(1)} lot/print${c.bigHand?' (big hand)':''} · slip ${c.slip}t\nAbsorption ${Math.round(c.abs*100)}% · Sweep ${Math.round(c.sweep*100)}%${c.extreme?" · at the bar's extreme":''}\nReversal odds ${Math.round(odds.p*100)}% (${odds.n} similar orders measured)${c.rev==null?'':c.rev?' · this one reversed':' · this one held'}`;
      }
    }
    return false;
  },
};
}

case "TV_HEATMAP": {
// app.js.L613-662.js:3-50
const HEAT_STOPS = [[0, [0, 0, 0, 0]], [0.15, [12, 44, 120, 0.55]], [0.4, [22, 150, 200, 0.7]], [0.65, [245, 210, 70, 0.8]], [0.85, [255, 130, 30, 0.88]], [1, [255, 255, 255, 0.95]]];
function heatColor(x) {
  x = Math.max(0, Math.min(1, x));
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const [b, cb] = HEAT_STOPS[i], [a, ca] = HEAT_STOPS[i - 1];
    if (x <= b) { const f = (x - a) / (b - a), c = ca.map((v, j) => v + (cb[j] - v) * f); return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${c[3].toFixed(3)})`; }
  }
  return "rgba(255,255,255,0.95)";
}
const pctl = (a, q) => { if (!a.length) return 1; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))] || 1; };
function walls(cols) {   // resting size >= 4x the typical level, present in >= 80 % of the last minute's snapshots
  const recent = cols.slice(-30); if (recent.length < 10) return [];
  const all = recent.flatMap(c => [...c[1], ...c[2]].map(l => l[1])), med = pctl(all, 0.5), seen = new Map();
  for (const [, b, a] of recent) for (const [side, levels] of [["bid", b], ["ask", a]]) for (const [p, sz] of levels) if (sz >= med * optsOf("TV_HEATMAP").wallX) { const k = side + p, v = seen.get(k) || { side, p, n: 0, sz: 0 }; v.n++; v.sz = Math.max(v.sz, sz); seen.set(k, v); }
  return [...seen.values()].filter(v => v.n >= recent.length * 0.8).sort((x, y) => y.sz - x.sz).slice(0, 6);
}
return {
  name: "TV_HEATMAP", shortName: "Liquidity Heatmap", series: "price", calcParams: [], figures: [], zLevel: -1,
  calc: () => [],
  draw: ({ ctx, kLineDataList, visibleRange, barSpace, bounding, xAxis, yAxis }) => {
    if (!HEAT.length || !kLineDataList.length) return false;
    const span = (tf >= 1440 ? 86400 : tf * 60), from = kLineDataList[Math.max(0, visibleRange.from)]?.timestamp / 1000, cols = HEAT.filter(c => c[0] >= from - span && inSess(c[0]) && (!replay.on || c[0] <= replay.t + span));
    if (!cols.length) return false;
    const ho = optsOf("TV_HEATMAP"), sample = cols.length > 300 ? cols.filter((_, i) => i % Math.ceil(cols.length / 300) === 0) : cols;
    const sizes = sample.flatMap(c => [...c[1], ...c[2]].map(l => l[1])), top = pctl(sizes, ho.top), tick = S?.tick || 0.25;
    const rowH = Math.max(1, Math.abs(tickPx(yAxis, tick))), colW = Math.max(1, barSpace.bar * 2 / span);
    const every = Math.max(1, Math.ceil(cols.length / Math.max(50, bounding.width / Math.max(1, colW))));   // at most ~one column per pixel
    for (let ci = 0; ci < cols.length; ci += every) {
      const [t, b, a] = cols[ci];
      const i = idxOf(kLineDataList, t * 1000); if (i < 0) continue;
      const k = kLineDataList[i], x = xAxis.convertToPixel(i) - barSpace.bar / 2 + (t - k.timestamp / 1000) / span * barSpace.bar;
      if (x < -colW || x > bounding.width) continue;
      for (const [p, sz] of b.concat(a)) {
        const y = yAxis.convertToPixel(p); if (y < -rowH || y > bounding.height + rowH) continue;
        ctx.fillStyle = heatColor(Math.pow(sz / top, ho.gamma)); ctx.fillRect(x, y - rowH / 2, colW * every + 0.6, rowH + 0.4);
      }
    }
    for (const w of ho.walls ? walls(HEAT) : []) {   // persistent large resting orders
      const y = yAxis.convertToPixel(w.p), half = 9 * (bounding.textScale ?? 1);
      if (y + half <= 0 || y - half >= bounding.height) continue;
      const c = w.side === "bid" ? COL.up : COL.down;
      ctx.strokeStyle = c; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]);
      label(bounding, 4, y, `${w.side === "bid" ? "Bid" : "Ask"} wall ${w.sz} @ ${px(w.p)}`, rgba(c, 0.9), "#fff");
    }
    const one = cols.every(c => c[1].length <= 1 && c[2].length <= 1);
    if (one) { ctx.fillStyle = "rgba(134,140,151,0.9)"; ctx.font = `${11 * (bounding.textScale ?? 1)}px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "top"; ctx.fillText("Heatmap: only top of book received — needs Level 2 depth", bounding.width - 8, 6); }
    return false;
  },
};
}

default: return undefined;
}
}
