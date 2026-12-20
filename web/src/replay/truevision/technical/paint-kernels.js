import { drawStudyLabel } from '../study-text'
import { gapBar } from './figures'
// MPL-2.0 — IRWP © I'm Duy; Goldbach PO3 Ranges © Chika_deren_Combine.
// Pure canvas sections from pine.js; chart mutation, wall clocks and global page state are excluded.
import { PO3_LEVELS, PO3_FILLS } from './pine-data.js'
import { nyMinute } from './clock.js'
export const FONT = 'Inter, Segoe UI, sans-serif'
const themedInk = (c, light) => (!c || c === '#000000') ? (light ? '#111111' : '#d1d4dc') : c
export const rgba = (hex, alpha) => {
  const n = parseInt(hex.slice(1, 7), 16)
  const a = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1
  return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${+(alpha * a).toFixed(3)})`
}
const dashFor = s => s === "Dotted" || s === "dotted" ? [1, 3] : s === "Dashed" || s === "dashed" ? [5, 4] : [];
const DOW = ["S", "M", "T", "W", "T", "F", "S"];
const fmtLeft = s => { s = Math.max(0, Math.floor(s)); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), x = s % 60, p = n => String(n).padStart(2, "0"); return (d ? d + "D " : "") + (d || h ? p(h) + ":" : "") + (d || h || m ? p(m) + ":" : "") + p(x); };
const tfLabel = n => n >= 10080 ? "W" : n >= 1440 ? "D" : n >= 60 ? n / 60 + "H" : n + "m";
export function paintIRWP(canvas, payload) {
  const { ctx, barSpacing: spacing }=canvas, { sets, o, lastTime, now, opens, dividers, symbol, timeframe }=payload, ink=c=>themedInk(c,canvas.light);
  const bounding=canvas, barSpace={bar:spacing}, yAxis={convertToPixel:price=>canvas.y(price)}, lastX=canvas.x(lastTime)??canvas.latestX;
  const scale=canvas.textScale??1;
  if(o.divider) {ctx.setLineDash([1,3]);ctx.strokeStyle=rgba(ink(o.dividerColor),.55);ctx.fillStyle=ink(o.dividerColor);ctx.font=`${10*scale}px ${FONT}`;ctx.textAlign='left';ctx.textBaseline=o.dowAt==='Top'?'top':'bottom';
    for(const {time,label} of dividers) {if(time<=canvas.visibleFrom||time>canvas.visibleTo)continue;const x=canvas.x(time);if(x==null)continue;ctx.beginPath();ctx.moveTo(x-spacing/2,0);ctx.lineTo(x-spacing/2,canvas.height);ctx.stroke();if(o.dow)ctx.fillText(label,x-spacing/2+4,o.dowAt==='Top'?4:canvas.height-4)}ctx.setLineDash([])}
  if(o.opens&&lastX!=null) {
    const size=o.openText*scale;
    ctx.setLineDash(dashFor(o.openStyle));ctx.lineWidth=o.openWidth;ctx.font=`${size}px ${FONT}`;ctx.textAlign='left';ctx.textBaseline='middle';
    for(const {j,time,open} of opens){
      const x=canvas.x(time), y=canvas.y(open);if(x==null||y==null||y<0||y>canvas.height)continue;
      ctx.strokeStyle=ink(o['h'+j+'c']);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(lastX,y);ctx.stroke();ctx.fillStyle=ink(o.openTextColor);
      drawStudyLabel(canvas,o['h'+j+'l'],lastX+6,y,size,lastX,y);
    }
    ctx.setLineDash([]);ctx.lineWidth=1;
  }
    if (sets.length && (lastX!=null || o.place==='edge')) {
      const w = o.width * 4, gap = o.space * 3, set = o.setGap * 3;
      const total = sets.reduce((a, s) => a + s.c.length * (w + gap) - gap, 0) + set * (sets.length - 1);
      let x = o.place === "edge" ? bounding.width - total - 8 : lastX + barSpace.bar / 2 + o.offset * 4;
      const allH = Math.max(...sets.flatMap(s => s.c.map(c => c.h))), allL = Math.min(...sets.flatMap(s => s.c.map(c => c.l)));
      for (const s of sets) {
        const x0 = x;
        for (const c of s.c) {
          const bull = c.c >= c.o, yo = yAxis.convertToPixel(c.o), yc = yAxis.convertToPixel(c.c), yh = yAxis.convertToPixel(c.h), yl = yAxis.convertToPixel(c.l), cx = x + w / 2;
          ctx.strokeStyle = ink(bull ? o.bullWick : o.bearWick); ctx.beginPath(); ctx.moveTo(cx, yh); ctx.lineTo(cx, Math.min(yo, yc)); ctx.moveTo(cx, Math.max(yo, yc)); ctx.lineTo(cx, yl); ctx.stroke();
          ctx.fillStyle = bull ? o.bullBody : o.bearBody; ctx.fillRect(x, Math.min(yo, yc), w, Math.max(1, Math.abs(yc - yo)));
          ctx.strokeStyle = ink(bull ? o.bullBorder : o.bearBorder); ctx.strokeRect(x + 0.5, Math.min(yo, yc) + 0.5, w - 1, Math.max(1, Math.abs(yc - yo)) - 1);
          if (o.interval) { ctx.fillStyle = ink(o.labelColor); ctx.font = `${9 * scale}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
            const { m } = nyMinute(c.t); ctx.fillText(s.n >= 1440 ? DOW[new Date((c.t + 18 * 3600) * 1000).getUTCDay()] : s.n >= 60 ? String(Math.floor(m / 60)) : String(m % 60), cx, yh - 3); }
          x += w + gap;
        }
        const mid = (x0 + x - gap) / 2, top = o.align === "Align" ? allH : Math.max(...s.c.map(c => c.h)), bot = o.align === "Align" ? allL : Math.min(...s.c.map(c => c.l));
        const last = s.c[s.c.length - 1], left = fmtLeft(last.end - now), name = tfLabel(s.n);
        ctx.fillStyle = ink(o.labelColor); ctx.textAlign = "center";
        if (o.label && o.labelAt !== "Bottom") {
          const y = yAxis.convertToPixel(top);
          ctx.font = `600 ${o.labelSize * scale}px ${FONT}`; ctx.textBaseline = "bottom";
          ctx.fillText(name, mid, y - (o.timer ? 6 + 14 * scale : 6));
          if (o.timer) { ctx.font = `${(o.labelSize - 3) * scale}px ${FONT}`; ctx.fillText(`(${left})`, mid, y - 6); }
        }
        if (o.label && o.labelAt !== "Top") {
          const y = yAxis.convertToPixel(bot);
          ctx.font = `600 ${o.labelSize * scale}px ${FONT}`; ctx.textBaseline = "top"; ctx.fillText(name, mid, y + 6);
          if (o.timer) { ctx.font = `${(o.labelSize - 3) * scale}px ${FONT}`; ctx.fillText(`(${left})`, mid, y + 8 + o.labelSize * scale); }
        }
        x += set - gap;
      }
    }
    // watermark
    if (o.wm) {
      const place = (v, h, lines) => {
        const lh = lines.reduce((a, l) => a + l.size * 1.35, 0), x = h === "left" ? 20 : h === "right" ? bounding.width - 90 : bounding.width / 2;
        let y = v === "top" ? 24 : v === "bottom" ? bounding.height - lh - 16 : (bounding.height - lh) / 2;
        ctx.textAlign = h === "center" ? "center" : h; ctx.textBaseline = "top";
        for (const l of lines) { if (!l.text) continue; ctx.font = `${l.bold ? 700 : 500} ${l.size}px ${FONT}`; ctx.fillStyle = rgba(ink(l.color).startsWith("#") ? ink(l.color) : "#888888", o.wmAlpha); ctx.fillText(l.text, x, y); y += l.size * 1.35; }
      };
      place(o.wmV, o.wmH, [{ text: o.wmTitle, size: o.wmTitleSize * scale, color: o.wmColor, bold: true }, { text: o.wmSub, size: o.wmSubSize * scale, color: o.wmColor }]);
      const d = new Date(now*1000), sym = `${symbol} | ${timeframe}`, date = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
      if (o.wmSymbol) place(o.wmSymV, o.wmSymH, [{ text: date, size: o.wmSubSize * scale, color: o.wmColor }, { text: sym, size: o.wmSubSize * scale, color: o.wmColor }]);
    }
}
export function paintPO3(canvas, payload) {
const { ctx }=canvas, bounding=canvas, {o,open,time}=payload, last={open}, lastX=canvas.x(time)??canvas.latestX; if(lastX==null)return;
const size=o.labelSize*(canvas.textScale??1);
const pineInk=c=>themedInk(c,canvas.light);
const barSpace={bar:canvas.barSpacing},bx=n=>lastX+n*canvas.barSpacing,yAxis={convertToPixel:price=>canvas.y(price)};
    const render = (rh, rl, kind, stacked, x0, x1) => {
      const ys = [];
      PO3_LEVELS.forEach(([rel, key], i) => {
        let ok = o[`l${key}t`];
        if (stacked && ((kind === "above" && rel <= 0) || (kind === "current" && (rel > 1 || rel < 0)) || (kind === "below" && rel >= 1))) ok = false;
        ys[i] = ok ? yAxis.convertToPixel(rl + (rh - rl) * rel) : null;
      });
      if (o.fill) PO3_FILLS.forEach((_, i) => {
        if (!o[`f${i}t`] || ys[i] == null || ys[i + 1] == null) return;
        ctx.fillStyle = rgba(pineInk(o[`f${i}c`]), o.fillAlpha); ctx.fillRect(x0, Math.min(ys[i], ys[i + 1]), x1 - x0, Math.abs(ys[i + 1] - ys[i]));
      });
      ctx.font = `${size}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      PO3_LEVELS.forEach(([rel, key], i) => {
        const y = ys[i]; if (y == null || y < -2 || y > bounding.height + 2) return;
        const c = pineInk(o[`l${key}c`]);
        ctx.strokeStyle = c; ctx.lineWidth = o[`l${key}w`]; ctx.setLineDash(dashFor(o[`l${key}s`])); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
        if (o.labels) { ctx.fillStyle = c; drawStudyLabel(canvas, o[`l${key}l`], x1 + 4, y, size, x1, y, rel === 0 || rel === 1 || rel === 0.5 ? 0 : 1); }
      });
    };
    const range = (size, shift) => { const base = Math.floor(last.open / size) * size + shift * size; return [base + size, base]; };
    const both = (size, shift, stacked, x0, x1) => {
      const [h, l] = range(size, shift);
      render(h, l, "current", stacked, x0, x1);
      if (stacked) { render(h + size, l + size, "above", true, x0, x1); render(h - size, l - size, "below", true, x0, x1); }
    };
    if (o.r1) both(+o.r1size, +o.r1shift, o.r1stack, o.r1limit ? 0 : bx(-o.r1left), bx(o.r1right));
    if (o.r2) { const x0 = bx(o.r2left); both(+o.r2size, +o.r2shift, o.r2stack, x0, x0 + o.r2right * barSpace.bar); }
}
function niceBar(ctx, x, w, y, y0, colour, a, o) {
  const top = Math.min(y, y0), h = Math.max(1, Math.abs(y0 - y)), r = o.round ? Math.min(3, w / 3, h / 2) : 0;
  if (o.gradient && h > 3) { const g = ctx.createLinearGradient(0, y, 0, y0); g.addColorStop(0, rgba(colour, a)); g.addColorStop(1, rgba(colour, a * 0.35)); ctx.fillStyle = g; }
  else ctx.fillStyle = rgba(colour, a);
  if (r >= 1 && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, top, w, h, y <= y0 ? [r, r, 0, 0] : [0, 0, r, r]); ctx.fill(); } else ctx.fillRect(x, top, w, h);
}
export function paintVOL(canvas,payload) { const { ctx }=canvas,{bars,o}=payload,w=Math.max(1,gapBar(canvas.barSpacing)*(o.gap?.82:1)),y0=canvas.y(0),yAxis={convertToPixel:n=>canvas.y(n)};
for(const k of bars) {if(k.time<canvas.visibleFrom||k.time>canvas.visibleTo||!k.v)continue;const q=k,cx=canvas.x(k.time);if(cx==null)continue;const x=cx-w/2,yv=canvas.y(q.v),spike=q.ma&&q.v>=q.ma*o.spike;
      const hasD = q.d !== 0 || k.delta != null;
      if (o.mode === "split" && hasD) {   // sells at the bottom, buys on top
        const yb = yAxis.convertToPixel(q.sell);
        ctx.fillStyle = rgba(o.sellColor, 0.85); ctx.fillRect(x, yb, w, y0 - yb);
        niceBar(ctx, x, w, yv, yb, o.buyColor, 0.85, { ...o, gradient: false });
      } else {
        const side = o.mode === "candle" || !hasD ? (k.close >= k.open ? 1 : -1) : Math.sign(q.d) || (k.close >= k.open ? 1 : -1);
        const lead = hasD && o.mode !== "candle" ? Math.min(1, Math.abs(q.d) / q.v * 2.5) : 0.6;   // how one-sided: shade
        niceBar(ctx, x, w, yv, y0, side > 0 ? o.buyColor : o.sellColor, 0.35 + 0.6 * lead, o);
      }
      if (spike && o.spikes) { ctx.fillStyle = o.spikeColor; ctx.fillRect(x - 0.5, yv - 3, w + 1, 2); }   // a spike: a thin cap on top of the bar
    }
}
