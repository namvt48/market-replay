// app.js:29-34
const px = v => v == null || !isFinite(v) ? "—" : (+v).toFixed(2);
const fmtV = v => Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + "M" : Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + "K" : String(Math.round(v));
const RGBA = new Map();   // the same few colours are asked for thousands of times a frame: each string made once
const rgba = (hex, a) => { const key = hex + "|" + a; let s = RGBA.get(key); if (s) return s;
  const n = parseInt(hex.slice(1, 7), 16), x = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1; s = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${+(a * x).toFixed(3)})`;
  if (RGBA.size > 4000) RGBA.clear(); RGBA.set(key, s); return s; };   // "#rrggbbaa" (the colour picker's opacity) multiplies in
// app.js:42-42
const COL = { up: "#22ab94", down: "#f23645", amber: "#f5c542", violet: "#a78bfa", vwap: "#e6e9ef", ema: "#f0a14a", poc: "#e05ad7" };
// app.js:79-92
const nyOff = new Map();   // UTC day -> New York offset in seconds (DST aware, one Intl call per day)
function nyOffset(t) {
  const day = Math.floor(t / 86400);
  if (!nyOff.has(day)) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts((day * 86400 + 43200) * 1000).map(x => [x.type, x.value]));
    nyOff.set(day, (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000) - (day * 86400 + 43200));
  }
  return nyOff.get(day);
}
function nyMinute(t) {
  const local = t + nyOffset(t), m = Math.floor(local / 60) % 1440, wd = ((Math.floor(local / 86400) + 4) % 7 + 7) % 7;   // 1 Jan 1970 was a Thursday: no Date per call
  return { m, wd };
}
const isRTH = t => { const { m, wd } = nyMinute(t); return wd >= 1 && wd <= 5 && m >= 570 && m < 960; };
// app.js:94-98
const weekKey = t => { const d = dayKey(t); return d - new Date(d * 1000).getUTCDay() * 86400; };
function dayKey(t) {   // futures day: from 18:00 New York (the cached offset: toLocaleString per 1-minute bar froze the daily chart)
  const s = t + 6 * 3600;
  return Math.floor((s + nyOffset(s)) / 86400) * 86400;
}
// app.js:224-228
const idxOf = (list, tsMs) => { let lo = 0, hi = list.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].timestamp <= tsMs) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
// Dời cả nền và chữ theo trục giá, không kéo nhãn bị cắt ở mép vào lại khung.
export function boxCenter(pane, left, right, y, half, anchorX, anchorY, colour) {
  const { ctx, labelSlots, width, height } = pane;
  if (!labelSlots) return y;
  if (!Number.isFinite(left) || !Number.isFinite(y) || right <= 0 || left >= width || y + half <= 0 || y - half >= height) return null;
  if (y < half || y > height - half) return y;
  const center = labelSlots.place(y, left, right, half, half, Math.min(80, 4 * (half * 2 + 2)));
  if (center !== null && Math.abs(center - y) > 0.5) {
    ctx.strokeStyle = colour; ctx.lineWidth = 1; ctx.beginPath();
    ctx.moveTo(anchorX, anchorY); ctx.lineTo(anchorX, center); ctx.stroke();
  }
  return center;
}
const label = (pane, offset, y, text, bg, fg) => {
  const { ctx, textScale: scale = 1 } = pane;
  const right = (pane.latestX ?? pane.width) - offset, half = 9 * scale;
  ctx.font = `600 ${11 * scale}px ${FONT}`;
  const w = ctx.measureText(text).width + 8 * scale, left = right - w;
  const center = boxCenter(pane, left, right, y, half, right, y, bg);
  if (center === null) return;
  ctx.fillStyle = bg; ctx.fillRect(left, center - half, w, half * 2);
  ctx.fillStyle = fg; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(text, left + 4 * scale, center);
};
// studies.js:7-8
const lowerBound = (rows, t) => { let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m][0] < t) lo = m + 1; else hi = m; } return lo; };
const sessStart = (t, rth) => { const { m } = nyMinute(t); return t - t % 60 - (rth ? m - 570 : (m - 1080 + 1440) % 1440) * 60; };
// atas.js:6-6
const L_ = (color, size = 1, style = "solid") => ({ style, smooth: false, size, color, dashedValue: [4, 3] });
// atas.js:9-11
const levelVal = (r, type) => type === "bid" ? r[0] : type === "ask" ? r[1] : type === "delta" ? r[1] - r[0] : type === "absDelta" ? Math.abs(r[1] - r[0]) : r[0] + r[1];
const visIdx = (list, vr) => [Math.max(0, vr.from), Math.min(list.length, vr.to)];
const dashOf = s => s === "dashed" ? [6, 4] : s === "dotted" ? [1, 3] : [];
// deep.js:22-30
function dcMarker(ctx, x, y, shape, color, r) {
  ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
  if (shape === "square") ctx.rect(x - r, y - r, 2 * r, 2 * r);
  else if (shape === "diamond") { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
  else if (shape === "triangle") { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r); ctx.lineTo(x - r, y + r); ctx.closePath(); }
  else if (shape === "cross") { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); return; }
  else ctx.arc(x, y, r, 0, 7);
  ctx.fill();
}
// deep.js:32-41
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
// deep.js:927-933
function niceBar(ctx, x, w, y, y0, colour, a, o) {
  const top = Math.min(y, y0), h = Math.max(1, Math.abs(y0 - y)), r = o.round ? Math.min(3, w / 3, h / 2) : 0;
  if (o.gradient && h > 3) { const g = ctx.createLinearGradient(0, y, 0, y0); g.addColorStop(0, rgba(colour, a)); g.addColorStop(1, rgba(colour, a * 0.35)); ctx.fillStyle = g; }
  else ctx.fillStyle = rgba(colour, a);
  if (r >= 1 && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, top, w, h, y <= y0 ? [r, r, 0, 0] : [0, 0, r, r]); ctx.fill(); } else ctx.fillRect(x, top, w, h);
}


// extras.js applies the chosen Canvas font (Inter by default) ahead of its fallbacks.
const FONT = '"Inter", Inter, "Segoe UI", sans-serif';
export { px, fmtV, rgba, COL, isRTH, weekKey, idxOf, label, lowerBound, sessStart, L_, levelVal, visIdx, dashOf, dcMarker, ma, niceBar, FONT };
