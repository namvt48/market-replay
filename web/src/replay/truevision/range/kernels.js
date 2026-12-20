// Pure, statically extracted arithmetic from catalog ixr.js and range.js.
// CB MOR 2.0 and GB Range 69 © Shane_ICT. Source spans/hashes in fixtures/provenance.json.
// No chart registrations, page globals, eval, network calls or memoized replay state.

const ixrFmt = new Map();
function hmIn(ms, tz) {   // [hour, minute] of a time in a time zone (formatters cached per zone)
  let f = ixrFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); ixrFmt.set(tz, f); }
  const [h, m] = f.format(ms).split(":").map(Number); return [h % 24, m];
}

// ================= NWOG: the gap between last week's close and this week's open (ETH), with 0.25 / 0.5 / 0.75 =================
const ord = d => d + (d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th");
function nwogs(history) {   // from the server's day history (21 days, ETH open / close per day): newest first
  const days = history.filter(d => d.eth && d.t).sort((a, b) => a.t - b.t), wk = t => { const d = new Date((t + 8 * 3600) * 1000); return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 864e5 - 4) / 7); };
  const out = [];
  for (let i = 1; i < days.length; i++) {
    if (wk(days[i].t) === wk(days[i - 1].t)) continue;   // the first day of a new week
    const open = days[i].eth.o, close = days[i - 1].eth.c, t0 = days[i].t, dt = new Date((t0 + 8 * 3600) * 1000);
    const end = days.slice(i).find((d, j, a) => a[j + 1] && wk(a[j + 1].t) !== wk(d.t));
    out.push({ top: Math.max(open, close), btm: Math.min(open, close), openTop: open >= close, t0, tClose: t0 - 49 * 3600, tEnd: end ? end.t + 23 * 3600 : null,
      date: `${dt.toLocaleString("en-US", { month: "long", timeZone: "UTC" })} ${ord(dt.getUTCDate())} ${dt.getUTCFullYear()}` });
  }
  return out.reverse();
}

function twParse(s) { const m = String(s || "").match(/^(\d{1,2}):?(\d{2})\s*-\s*(\d{1,2}):?(\d{2})$/); return m ? [+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]] : null; }
const twLabel = s => { const w = twParse(s); if (!w) return s; const f = v => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`; return `${f(w[0])} - ${f(w[1])}`; };

function timeWindows(l,o){

    const specs = [1, 2, 3, 4].filter(i => o["on" + i]).map(i => [o["w" + i], twParse(o["w" + i])]).filter(x => x[1]);

      const atr = []; let a = null;   // ATR(14), Wilder
      l.forEach((k, i) => { const tr = i ? Math.max(k.high - k.low, Math.abs(k.high - l[i - 1].close), Math.abs(k.low - l[i - 1].close)) : k.high - k.low; a = a == null ? tr : (a * 13 + tr) / 14; atr.push(a); });
      const wins = [], open = new Map();
      l.forEach((k, i) => {
        const [h, m] = hmIn(k.timestamp, o.tz), mm = h * 60 + m;
        for (const [txt, [s0, s1]] of specs) {
          const inW = s0 <= s1 ? mm >= s0 && mm < s1 : mm >= s0 || mm < s1, cur = open.get(txt);
          if (inW && (!cur || i - cur.i1 > 1)) { const w = { txt, i0: i, i1: i, top: k.high, off: (atr[i] || k.high - k.low) * o.offMult }; wins.push(w); open.set(txt, w); }
          else if (inW) { cur.i1 = i; cur.top = Math.max(cur.top, k.high); }
          else if (cur && i - cur.i1 > 1) open.delete(txt);
        }
      });

  return wins;
}

const GB_CE = [7, 14, 23, 35, 44, 50, 56, 65, 77], GB_ALL = [0, 3, 7, 11, 14, 17, 23, 29, 35, 41, 44, 47, 50, 53, 56, 59, 65, 71, 77];
const PO3 = [3, 9, 27, 81, 243, 729, 2187, 6561, 19683, 59049];
const nums = s => [...new Set(String(s || "").split(/[,;\s]+/).map(Number).filter(isFinite).map(Math.round))];
function gbNearest(x, tol) { let best = null, d = Infinity; for (const n of GB_ALL) { const e = Math.abs(x - n); if (e < d) { d = e; best = n; } } return d <= tol ? best : null; }
function gbHits(ms, o, filter) {   // the Goldbach numbers of a bar time: M (minute), S (hour + minute), D (|hour - minute|)
  const [h, m] = hmIn(ms, o.tz), out = [];
  for (const [on, v] of [[o.methodM, m], [o.methodS, h + m], [o.methodD, Math.abs(h - m)]]) {
    if (!on) continue;
    const n = gbNearest(v, o.tolerance); if (n == null || (filter && !filter.includes(n)) || out.includes(n)) continue;
    out.push(n);
  }
  return out;
}
const po3Of = sz => PO3.reduce((b, v) => Math.abs(sz - v) < Math.abs(sz - b) ? v : b, PO3[0]);

function goldbach(l,o) { const n=l.length;

      const marks = [], boxes = [], numFilter = o.numFilter ? nums(o.numList) : null;
      const fvgList = o.fvgPreset === "FVG" ? [23, 29, 35, 71, 77] : o.fvgPreset === "OB" ? [17, 41, 47, 53, 59] : nums(o.fvgList);
      const last = n - 1;   // the forming bar is not used (Pine: barstate.isconfirmed)
      let lastHippo = -1;
      for (let i = 2; i < last; i++) {
        const k = l[i], p1 = l[i - 1], p2 = l[i - 2];
        // swings on the middle bar of three (Pine: high[1] > high[2] and high[1] > high)
        const sh = p1.high > p2.high && p1.high > k.high, sl = p1.low < p2.low && p1.low < k.low;
        if (o.labels && sh !== sl) { const hits = gbHits(p1.timestamp, o, numFilter); if (hits.length || !o.onlyHits) marks.push({ i: i - 1, high: sh, p: sh ? p1.high : p1.low, hits }); }
        // FVGs whose size is close to a power of 3
        if (o.fvg) for (const bull of [true, false]) {
          const gap = bull ? k.low - p2.high : p2.low - k.high; if (gap <= 0) continue;
          const v = po3Of(gap); if (Math.abs(gap - v) > o.fvgTol) continue;
          const g = o.fvgGbt ? gbHits(p1.timestamp, o, o.fvgFilter ? fvgList : null) : [];
          boxes.push({ i0: i - 2, i1: i + o.fvgExtend, top: bull ? k.low : p2.low, bot: bull ? p2.high : k.high, colour: bull ? o.fvgBull : o.fvgBear, alpha: o.fvgAlpha,
            text: `FVG SIZE ${v}${g.length ? " - " + g.join("/") : ""}`, tc: bull ? o.fvgBullText : o.fvgBearText });
        }
        // HIPPO: two bars of one colour with the bar after a gap on both
        if (o.hippo && i >= 3) {
          const p3 = l[i - 3], green = p1.open < p1.close && p2.open < p2.close && k.low > p2.high && p1.low > p3.high, red = p1.open > p1.close && p2.open > p2.close && k.high < p2.low && p1.high < p3.low;
          if ((green || red) && lastHippo !== i - 2) {
            lastHippo = i - 2;
            const top = green ? p2.high : p1.high, bot = green ? p1.low : p2.low, sz = top - bot;
            if (sz > (green ? p1.low : p1.high) / 100 * o.hippoMin) {
              const v = po3Of(sz);
              boxes.push({ i0: i - 2, i1: i + o.hippoExtend, top, bot, colour: o.hippoBack, alpha: o.hippoAlpha, text: Math.abs(sz - v) <= o.hippoTol ? `H size ${v}` : "H", tc: green ? o.hippoUp : o.hippoDown });
            }
          }
        }
      }

  return {marks,boxes};
}

const ixrDF = new Map();
function dayMin(ms, tz) {   // { key: "YYYY-MM-DD", mm: minute of the day } in tz
  let f = ixrDF.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); ixrDF.set(tz, f); }
  const p = {}; for (const x of f.formatToParts(ms)) p[x.type] = x.value;
  return { key: `${p.year}-${p.month}-${p.day}`, mm: (+p.hour % 24) * 60 + +p.minute };
}
const sessRange = s => { const m = /^(\d\d)(\d\d)-(\d\d)(\d\d)$/.exec(String(s).trim()); return m ? [+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]] : null; };
const inRange = (mm, [a, b]) => a <= b ? mm >= a && mm < b : mm >= a || mm < b;

function gbrCalc(rows,o) {
  const base = sessRange(o.baseSess) || [360, 540], rth = [570, 960];
  let wasB = false, wasR = false, rh = null, rl = null, hT = null, lT = null, bEnd = null, bOpen = null, prices = [], vols = [], res = { poc: null, vah: null, val: null, dev: null }, nOpen = null, anchor = null;
  let cur = null, done = null;   // the RTH session in progress / the last one that ended
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], t = r[0] * 1000, { mm } = dayMin(t, "America/New_York"), inB = inRange(mm, base), inR = inRange(mm, rth);
    const p4 = (r[1] + r[2] + r[3] + r[4]) / 4;
    if (inB && !wasB) { rh = r[2]; rl = r[3]; hT = lT = t; bEnd = bOpen = null; prices = [p4]; vols = [r[5]]; }
    else if (inB) { if (r[2] > rh) { rh = r[2]; hT = t; } if (r[3] < rl) { rl = r[3]; lT = t; } prices.push(p4); vols.push(r[5]); }
    if (!inB && wasB) {   // the base session ended: its volume profile and the deviation
      anchor = bEnd = t; bOpen = r[1];
      if (rh > rl) {
        const nR = Math.max(10, o.vpRows), step = (rh - rl) / nR, vp = new Array(nR).fill(0);
        prices.forEach((p, j) => { vp[Math.min(nR - 1, Math.max(0, Math.floor((p - rl) / step)))] += vols[j]; });
        let pi = 0; vp.forEach((v, j) => { if (v > vp[pi]) pi = j; });
        const tot = vp.reduce((a, b) => a + b, 0), need = tot * o.vaPct / 100; let got = vp[pi], u = pi + 1, d = pi - 1;
        while (got < need && (u < nR || d >= 0)) { const vu = u < nR ? vp[u] : -1, vd = d >= 0 ? vp[d] : -1; if (vu >= vd && vu !== -1) got += vp[u++]; else if (vd !== -1) got += vp[d--]; else break; }
        const mid = j => rl + step * j + step / 2;
        res = { poc: mid(pi), vah: mid(Math.min(nR - 1, u - 1)), val: mid(Math.max(0, d + 1)), dev: rh - rl };
        if (o.method === "std" && prices.length > 1) { const m = prices.reduce((a, b) => a + b, 0) / prices.length; res.dev = Math.sqrt(prices.reduce((a, b) => a + (b - m) ** 2, 0) / prices.length) * o.stdVal * 100; }
      }
    }
    if (inR && !wasR) { nOpen = r[1]; anchor = t; cur = { h: r[2], l: r[3] }; }
    else if (inR && cur) { cur.h = Math.max(cur.h, r[2]); cur.l = Math.min(cur.l, r[3]); }
    if (!inR && wasR && cur) done = cur;
    wasB = inB; wasR = inR;
  }
  return rh == null ? null : { rh, rl, hT, lT, bEnd, bOpen, ...res, nOpen, anchor, prth: done };
}

// [hour, minute] of a moment in a zone (whole-hour offsets): one Intl call per hour, not per bar
const rgHour = new Map();
function rgHM(ms, tz) {
  const h0 = Math.floor(ms / 36e5) * 36e5, k = tz + h0; let b = rgHour.get(k);
  if (!b) { if (rgHour.size > 60000) rgHour.clear(); b = dayMin(h0, tz).mm; rgHour.set(k, b); }
  const mm = b + Math.floor((ms - h0) / 6e4); return [Math.floor(mm / 60), mm % 60];
}

function asiaCalc(l, o) {
  const ndog = [], t29 = [], roots = [], c7 = [];
  let dayKey = null;
  for (let i = 0; i < l.length; i++) {
    const k = l[i], [h, m] = rgHM(k.timestamp, o.tz), dk = dayMin(k.timestamp + 6 * 36e5, "America/New_York").key;   // the futures day starts at 18:00 New York
    if (dayKey != null && dk !== dayKey) ndog.push({ i, hi: Math.max(l[i - 1].close, k.open), lo: Math.min(l[i - 1].close, k.open) });
    dayKey = dk;
    if (h + m === 29) {
      const ny = h > 9 || (h === 9 && m >= 30), inSess = o.t29Sess === "asia" ? h >= 18 : o.t29Sess === "ny" ? ny && h < 16 : true;
      if (inSess) t29.push({ i, up: k.close >= k.open });
    }
    const from18 = h >= 18 ? (h - 18) * 60 + m : 0;
    if (from18 >= 7 && (from18 - 7) % 35 === 0) {
      const win = (h >= 18 && h < 20) || (h === 20 && m <= 30), macro = m >= 50 || m <= 10, rng = k.high - k.low;
      if ((!o.rootWin || win) && (!o.rootMacro || macro) && rng <= o.rootMax) {
        const body = Math.abs(k.close - k.open), useBody = o.rootBody && rng > 0 && body / rng >= 0.5;
        roots.push({ i, hi: useBody ? Math.max(k.open, k.close) : k.high, lo: useBody ? Math.min(k.open, k.close) : k.low, body: useBody });
      }
    }
    if (h === 7 && m === 0) c7.unshift(k);
  }
  return { ndog: ndog[ndog.length - 1] || null, t29, roots, c7: c7.slice(0, 3) };
}

const vortexOf = n => { n = Math.trunc(n); while (n > 9) n = String(n).split("").reduce((a, d) => a + +d, 0); return n; };

function dttCalc(l, o) {
  const L = o.swing, bull = [], bear = [], marks = [], ones = [];
  const vOk = v => (v === 3 && o.v3) || (v === 5 && o.v5) || (v === 6 && o.v6) || (v === 7 && o.v7) || (v === 9 && o.v9);
  for (let i = 2 * L + 3; i < l.length; i++) {
    const j = i - L; let sh = true, sl = true;
    for (let k = 1; k <= L; k++) { sh = sh && l[j].high > l[j - k].high && l[j].high > l[j + k].high; sl = sl && l[j].low < l[j - k].low && l[j].low < l[j + k].low; }
    if (!sh && !sl) continue;
    const [h, m] = rgHM(l[j].timestamp, "America/New_York"), v = vortexOf(h * 100 + m), t29 = o.t29 && h + m === 29;
    if (!vOk(v) && !t29) continue;
    const a = l[i - L - 1], b = l[i - L - 2], strat = a.high <= b.high && a.low >= b.low;
    if (o.strat && !strat) continue;
    let hiB = -Infinity, loB = Infinity;
    for (let k = 0; k < 3; k++) { const c = l[i - L - 1 - k]; hiB = Math.max(hiB, c.open, c.close); loB = Math.min(loB, c.open, c.close); }
    const tag = t29 ? " (T29)" : ` (V${v})`, num = t29 ? "29" : String(v);
    for (const [on, side, p, list] of [[sl && l[i].close > hiB, 1, hiB, bull], [sh && l[i].close < loB, -1, loB, bear]]) {
      if (!on) continue;
      let from = i;
      for (let k = 0; k < 3; k++) { const c = l[i - L - 1 - k]; if ((side > 0 ? Math.max(c.open, c.close) : Math.min(c.open, c.close)) === p) { from = i - L - 1 - k; break; } }
      list.push({ from, i, p, side, text: (side > 0 ? o.bullText : o.bearText) + tag });
      if (o.oneBar && strat) ones.push({ i: i - L - 1, side });
      if (o.marks) marks.push({ i: j, side, num });
      if (o.mode === "last") (side > 0 ? bear : bull).length = 0;
      if (o.mode !== "all") list.splice(0, list.length - 1);
    }
  }
  return { lines: [...bull, ...bear], marks, ones };
}

export { dayMin, nwogs, twLabel, timeWindows, GB_CE, goldbach, gbrCalc, asiaCalc, dttCalc };
