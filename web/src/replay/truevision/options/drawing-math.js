// Offline port of named chart functions only. No page runtime, transport, timers or storage.
const px = v => v == null || !isFinite(v) ? "—" : (+v).toFixed(2);
const RGBA = new Map();   // the same few colours are asked for thousands of times a frame: each string made once
const rgba = (hex, a) => { const key = hex + "|" + a; let s = RGBA.get(key); if (s) return s;
  const n = parseInt(hex.slice(1, 7), 16), x = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1; s = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${+(a * x).toFixed(3)})`;
  if (RGBA.size > 4000) RGBA.clear(); RGBA.set(key, s); return s; };   // "#rrggbbaa" (the colour picker's opacity) multiplies in
const FONT = '"Inter", Inter, "Segoe UI", sans-serif';   // applySettings() with the default Canvas font
const idxOf = (list, tsMs) => { let lo = 0, hi = list.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].timestamp <= tsMs) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const label = ({ canvas, scale }, x, y, text, bg, fg = "#111", align = "right") => {
  const { ctx, labelSlots } = canvas;
  ctx.font = `600 ${11 * scale}px ${FONT}`;
  const w = ctx.measureText(text).width + 8 * scale, half = 9 * scale;
  const x0 = align === "right" ? x - w : x;
  // Không chiếm chỗ cho thẻ ngoài vùng nhìn. Nếu không xếp nhãn, để canvas tự cắt.
  if (labelSlots && (x0 >= canvas.width || x0 + w <= 0 || y + half <= 0 || y - half >= canvas.height)) return;
  if (labelSlots && y >= half && y <= canvas.height - half) {
    const center = labelSlots.place(y, x0, x0 + w, half, half, 4 * (2 * half + 2));
    if (center === null) return;
    if (Math.abs(center - y) > 0.5) {
      ctx.save(); ctx.strokeStyle = bg; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, center); ctx.stroke(); ctx.restore();
    }
    y = center;
  }
  ctx.fillStyle = bg; ctx.fillRect(x0, y - half, w, 2 * half);
  ctx.fillStyle = fg; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(text, x0 + 4 * scale, y);
};
const tlAt = (rows, t) => { let lo = 0, hi = rows.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (rows[m][0] <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
function gexLevels(snap, spot) {
  const ks = Object.keys(snap).map(Number).sort((a, b) => a - b), g = k => snap[String(k)]?.[0] ?? snap[k.toFixed(1)]?.[0] ?? 0;
  let cw = null, pw = null, run = 0, flip = null, prev = null;
  for (const k of ks) {
    const v = g(k);
    if (v > 0 && (cw == null || v > g(cw))) cw = k;
    if (v < 0 && (pw == null || v < g(pw))) pw = k;
    const was = run; run += v;
    if (prev != null && Math.sign(was) !== Math.sign(run) && was !== 0 && (flip == null || Math.abs(k - spot) < Math.abs(flip - spot))) flip = k;
    prev = k;
  }
  return { cw, pw, flip };
}
const lowerBound = (rows,t) => { let l=0,h=rows.length; while(l<h){const m=(l+h)>>>1;if(rows[m][0]<t)l=m+1;else h=m} return l; };
const tagLabel = (s, bounding, y, text, bg, fg, x, align) => {
  // Cột giá dùng tên gọn nhưng không được đổi mốc thời gian của nhãn.
  const caption = s ? text.replace(/ · [\d.,]+$/, "") : text;
  if (s && bounding.endX === undefined) label(bounding, bounding.width - s + 4, y, caption, bg, fg, "left");
  else label(bounding, x, y, caption, bg, fg, align);
};
export { px, rgba, FONT, idxOf, label, lowerBound, tlAt, gexLevels, tagLabel };
