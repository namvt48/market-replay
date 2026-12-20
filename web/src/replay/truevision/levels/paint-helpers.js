// Local canvas primitives from app.js:29–35, ixr.js:10–18, deep.js:58–63, atas.js:10–11.
import { drawStudyLabel } from '../study-text';
const px = v => v == null || !isFinite(v) ? "—" : (+v).toFixed(2);
const RGBA = new Map();   // the same few colours are asked for thousands of times a frame: each string made once
const rgba = (hex, a) => { const key = hex + "|" + a; let s = RGBA.get(key); if (s) return s;
  const n = parseInt(hex.slice(1, 7), 16), x = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1; s = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${+(a * x).toFixed(3)})`;
  if (RGBA.size > 4000) RGBA.clear(); RGBA.set(key, s); return s; };   // "#rrggbbaa" (the colour picker's opacity) multiplies in
let FONT = "Inter, Segoe UI, sans-serif";   // chart settings › Canvas › Font
const ixrFmt = new Map();
function hmIn(ms, tz) {   // [hour, minute] of a time in a time zone (formatters cached per zone)
  let f = ixrFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); ixrFmt.set(tz, f); }
  const [h, m] = f.format(ms).split(":").map(Number); return [h % 24, m];
}
const ixrTxt = (ctx, text, x, y, colour, size, align = "left", base = "middle", bold = false) => {
  ctx.font = `${bold ? 600 : 400} ${size}px ${FONT}`; ctx.fillStyle = colour; ctx.textAlign = align; ctx.textBaseline = base; ctx.fillText(text, x, y);
};
const drawLevelLine = (ctx, bounding, yAxis, p, color, text, dash = [], x0 = 0, width = 1, place = "right") => {
  const y = yAxis.convertToPixel(p); if (y < 0 || y > bounding.height) return;
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(bounding.width, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  if (text) {
    const size = 10 * (bounding.textScale ?? 1), left = place === "left";
    const anchorX = bounding.latestX ?? (left ? x0 : bounding.width);
    ctx.fillStyle = color; ctx.font = `${size}px ${FONT}`; ctx.textBaseline = "bottom"; ctx.textAlign = left ? "left" : "right";
    drawStudyLabel(bounding, text, anchorX + (left ? 4 : -6), y - 2, size, anchorX, y);
  }
};
const dashOf2 = s => s === "dashed" ? [6, 4] : s === "dotted" ? [1, 3] : [];
const visIdx = (list, vr) => [Math.max(0, vr.from), Math.min(list.length, vr.to)];
const dashOf = s => s === "dashed" ? [6, 4] : s === "dotted" ? [1, 3] : [];
export { FONT, px, rgba, ixrTxt, hmIn, drawLevelLine, dashOf2, dashOf, visIdx };
