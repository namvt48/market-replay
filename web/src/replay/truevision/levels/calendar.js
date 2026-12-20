// qt.js:25–68,81–108,113–155: exchange calendar geometry, never a future market observation.
import { NYZ, dayAdd, dayDow, dayIn, zoneMs } from './clock.js';
import { qtX } from './projection.js';
import { FONT, rgba, ixrTxt, hmIn } from './paint-helpers.js';
function qtSpan(list, xAxis, vis, width) {   // the moments at both edges of the chart, the empty space on the right too
  const n = list.length, bar = n > 1 ? list[n - 1].timestamp - list[n - 2].timestamp : 60000;
  const a = list[Math.max(0, vis.from)]?.timestamp ?? list[0].timestamp, lastX = xAxis.convertToPixel(n - 1), right = Math.max(0, (width - lastX) / Math.max(1, xAxis.convertToPixel(1) - xAxis.convertToPixel(0)));
  return [a - bar, list[Math.min(n - 1, Math.max(0, vis.to - 1))].timestamp + bar * (vis.to >= n ? right + 2 : 2)];
}

// ================= Quarterly Theory: every cycle cut in four. The futures day starts at 18:00 New York =================
const QT_CYCLES = [["micro", "Micro", 22.5 * 60e3], ["m90", "90m", 90 * 60e3], ["day", "Day", 6 * 36e5], ["week", "Week", 864e5], ["month", "Month", 6048e5], ["year", "Year", 78 * 864e5]];
function qtSegs(cycle, t0, t1) {   // [{ a, b, q (1-4, 5 = Friday) }], oldest first
  const out = [], from = dayIn(t0, NYZ), to = dayIn(t1, NYZ);
  if (cycle === "year") {
    for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) for (let q = 1; q <= 4; q++) {
      const a = zoneMs(`${y}-${String(q * 3 - 2).padStart(2, "0")}-01`, 0, NYZ), b = zoneMs(q === 4 ? `${y + 1}-01-01` : `${y}-${String(q * 3 + 1).padStart(2, "0")}-01`, 0, NYZ);
      if (b > t0 && a < t1) out.push({ a, b, q });
    }
    return out;
  }
  if (cycle === "month") {   // the weeks of a month by their Mondays; a fifth one stays Q4
    let m = dayAdd(from, -7); m = dayAdd(m, -((dayDow(m) + 6) % 7));
    for (; m <= dayAdd(to, 7); m = dayAdd(m, 7)) {
      const a = zoneMs(dayAdd(m, -1), 1080, NYZ), b = zoneMs(dayAdd(m, 4), 1080, NYZ);
      if (b > t0 && a < t1) out.push({ a, b, q: Math.min(4, Math.ceil(+m.slice(8) / 7)) });
    }
    return out;
  }
  for (let d = dayAdd(from, -1); d <= dayAdd(to, 1); d = dayAdd(d, 1)) {
    const dow = dayDow(d); if (dow === 0 || dow === 6) continue;
    const s = zoneMs(dayAdd(d, -1), 1080, NYZ);
    if (cycle === "week") { const b = zoneMs(d, 1080, NYZ); if (b > t0 && s < t1) out.push({ a: s, b, q: dow }); continue; }
    const edge = [s, zoneMs(d, 0, NYZ), zoneMs(d, 360, NYZ), zoneMs(d, 720, NYZ), zoneMs(d, 1080, NYZ)];
    for (let i = 0; i < 4; i++) {
      if (cycle === "day") { if (edge[i + 1] > t0 && edge[i] < t1) out.push({ a: edge[i], b: edge[i + 1], q: i + 1 }); continue; }
      const parts = cycle === "m90" ? 4 : 16, w = (edge[i + 1] - edge[i]) / parts;
      for (let j = 0; j < parts; j++) { const a = edge[i] + j * w, b = a + w; if (b > t0 && a < t1) out.push({ a, b, q: cycle === "m90" ? j + 1 : j % 4 + 1 }); }
    }
  }
  return out;
}
function qtRowsBox(o, height, scale) {   // top and height of the rows: the whole pane, or a strip of the candle pane
  const n = QT_CYCLES.filter(([k]) => o[k]).length, over = o.plot === "top" || o.plot === "bottom";
  const h = over ? Math.min(height, n * o.size * scale) : height;
  return { n, y0: over && o.plot === "bottom" ? height - h : 0, rowH: n ? h / n : 0 };
}
const qtColor = (o, q) => q === 1 ? o.q1 : q === 2 ? o.q2 : q === 3 ? o.q3 : q === 4 ? o.q4 : o.q5;
const CLS_ROWS = [["timing", "Timing"], ["mini", "Mini"], ["nano", "Nano"]];
const CLS_CELLS = {   // CLS's own timeline. [day offset, from, to in minutes, name, colour 1-4]; no "to": a moment, a mark and no box
  timing: [[-1, 1200, 1245, "DTCC Cash Flow", 1], [0, 0, 360, "Unilateral rescind deadline", 2], [0, 360, 420, "RTGS handshakes", 3], [0, 420, 540, "Settlement", 4], [0, 540, 720, "Completion of pay-in / pay-out", 2]],
  mini: [[0, 75, null, "In / out member", 3], [0, 390, null, "Revised pay-in schedule", 1], [0, 600, null, "Early-closing funding", 3], [0, 720, null, "Late-closing funding", 4]],
  nano: [[0, 390, null, "Bilateral rescind deadline", 2], [0, 625, null, "Early-closing currencies close", 3], [0, 780, null, "Late-closing currencies close", 2]],
};
const clsHm = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const clsZone = z => z === "Europe/Berlin" ? "CET" : z === "America/New_York" ? "NY" : z === "Etc/UTC" ? "UTC" : z.split("/").pop().replace(/_/g, " ");
export function paintCalendar({ ctx, bounding, xAxis, list, vis, o, id, light, chartTz }) {
const scale = bounding.textScale ?? 1, minRowH = Math.min(11, 11 * scale);
if(id==='TV_QT'){
    const { y0, rowH } = qtRowsBox(o, bounding.height, scale), [t0, t1] = qtSpan(list, xAxis, vis, bounding.width), pxMs = Math.abs(xAxis.convertToPixel(1) - xAxis.convertToPixel(0)) / (list.length > 1 ? list[list.length - 1].timestamp - list[list.length - 2].timestamp : 6e4);
    const now = list[list.length - 1].timestamp; let row = 0;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, bounding.width, bounding.height); ctx.clip();
    for (const [k, name, dur] of QT_CYCLES) {
      if (!o[k]) continue;
      const y = y0 + row * rowH; row++;
      if (dur * pxMs >= 2) for (const s of qtSegs(k, t0, t1)) {
        if (!o.history && !(s.a <= now && s.b > now)) continue;
        const a = qtX(list, xAxis, s.a), b = qtX(list, xAxis, s.b), xa = Math.max(0, a), xb = Math.min(bounding.width, b); if (xb - xa < 0.5) continue;
        const c = qtColor(o, s.q); ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(xa, y, xb - xa, rowH);
        if (o.border) { ctx.strokeStyle = o.borderColor || rgba(c, 0.5); ctx.lineWidth = 1; ctx.strokeRect(Math.round(a) + 0.5, Math.round(y) + 0.5, Math.round(b - a), Math.round(rowH) - 1); }
        if (o.labels && xb - xa > 24 * scale && rowH >= minRowH) ixrTxt(ctx, s.q === 5 ? "Fri" : `Q${s.q}`, (a + b) / 2, y + rowH / 2, light ? "#333" : "#d1d4dc", Math.min(11 * scale, rowH - 2), "center");
      }
      if (o.names && rowH >= minRowH) ixrTxt(ctx, name, 4, y + rowH / 2, light ? "#555" : "#9598a1", Math.min(10 * scale, rowH - 2));
    }
    ctx.restore();
    return false;
}
const clsId=id;
    const rows = CLS_ROWS.filter(([k]) => o[k]), over = o.plot === "top" || o.plot === "bottom", H = over ? Math.min(bounding.height, rows.length * o.size * scale) : bounding.height, y0 = over && o.plot === "bottom" ? bounding.height - H : 0, rowH = rows.length ? H / rows.length : 0;
    const [t0, t1] = qtSpan(list, xAxis, vis, bounding.width), tz = clsId === "TV_CLSNY" ? NYZ : o.tz, now = list[list.length - 1].timestamp, colors = [o.c1, o.c2, o.c3, o.c4], ink = light ? "#333" : "#d1d4dc";
    ctx.save(); ctx.beginPath(); ctx.rect(0, y0, bounding.width, H); ctx.clip();
    rows.forEach(([k, name], r) => {
      const y = y0 + r * rowH;
      for (let d = dayAdd(dayIn(t0, tz), -1); d <= dayAdd(dayIn(t1, tz), 2); d = dayAdd(d, 1)) {
        const dow = dayDow(d); if (dow === 0 || dow === 6) continue;
        if (!o.history && (zoneMs(dayAdd(d, -1), 1200, tz) > now || zoneMs(d, 1200, tz) <= now)) continue;
        const cells = CLS_CELLS[k];
        cells.forEach(([off, from, to, label, ci], n) => {
          const day = dayAdd(d, off), a = zoneMs(day, from, tz), b = to == null ? a : zoneMs(day, to, tz); if (b < t0 || a > t1) return;
          const xa = qtX(list, xAxis, a), xb = qtX(list, xAxis, b), c = colors[ci - 1], size = Math.min(11 * scale, rowH - 2), hm = clsHm(from), [ch, cm] = hmIn(a, chartTz), both = chartTz === tz ? hm : `${hm} ${clsZone(tz)} = ${clsHm(ch * 60 + cm)} ${clsZone(chartTz)}`; ctx.font = `${size}px ${FONT}`;
          const pick = room => [o.hours ? `${both} ${label}` : label, o.hours ? `${hm} ${label}` : label, label, o.hours ? both : "", o.hours ? hm : ""].find(x => x && ctx.measureText(x).width <= room) || "";   // the hour in the zone of the chart's axis too, to read it against the axis
          if (to == null) {   // a moment: its mark, the text beside it while it fits before the next one
            const x = Math.round(xa) + 0.5; ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + rowH); ctx.stroke();
            const next = cells[n + 1], room = (next ? qtX(list, xAxis, zoneMs(dayAdd(d, next[0]), next[1], tz)) : bounding.width) - x - 8 * scale;
            if (o.labels && rowH >= minRowH) { const fit = pick(room); if (fit) ixrTxt(ctx, fit, x + 4 * scale, y + rowH / 2, ink, size); }
            return;
          }
          const xl = Math.max(0, xa), xr = Math.min(bounding.width, xb); if (xr - xl < 0.5) return;
          ctx.fillStyle = rgba(c, o.alpha); ctx.fillRect(xl, y, xr - xl, rowH);
          if (o.border) { ctx.strokeStyle = rgba(c, 0.5); ctx.lineWidth = 1; ctx.strokeRect(Math.round(xa) + 0.5, Math.round(y) + 0.5, Math.round(xb - xa), Math.round(rowH) - 1); }
          if (o.labels && rowH >= minRowH) { const fit = pick(xb - xa - 6 * scale); if (fit) ixrTxt(ctx, fit, (xa + xb) / 2, y + rowH / 2, ink, size, "center"); }
        });
      }
      if (o.rowNames && rowH >= minRowH) ixrTxt(ctx, name, 4, y + rowH / 2, light ? "#555" : "#9598a1", Math.min(10 * scale, rowH - 2));
    });
    ctx.restore();
    return false;
}

