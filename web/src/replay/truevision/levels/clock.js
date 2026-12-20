// Pure replay date and aggregation helpers: app.js:29,70–98,224; studies.js:7–8; qt.js:6–22.
const px = v => v == null || !isFinite(v) ? "—" : (+v).toFixed(2);
function aggregate(rows, mins) {
  const out = [];
  for (const [t, o, h, l, c, v, d] of rows) {
    const k = mins >= 10080 ? weekKey(t) : mins >= 1440 ? dayKey(t) : Math.floor(t / (mins * 60)) * mins * 60, last = out[out.length - 1];
    if (last && last.k === k) { last.high = Math.max(last.high, h); last.low = Math.min(last.low, l); last.close = c; last.volume += v; last.delta += d; }
    else out.push({ k, timestamp: k * 1000, open: o, high: h, low: l, close: c, volume: v, delta: d });
  }
  return out;
}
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
const weekKey = t => { const d = dayKey(t); return d - new Date(d * 1000).getUTCDay() * 86400; };
function dayKey(t) {   // futures day: from 18:00 New York (the cached offset: toLocaleString per 1-minute bar froze the daily chart)
  const s = t + 6 * 3600;
  return Math.floor((s + nyOffset(s)) / 86400) * 86400;
}
const idxOf = (list, tsMs) => { let lo = 0, hi = list.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].timestamp <= tsMs) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
const lowerBound = (rows, t) => { let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m][0] < t) lo = m + 1; else hi = m; } return lo; };
const sessStart = (t, rth) => { const { m } = nyMinute(t); return t - t % 60 - (rth ? m - 570 : (m - 1080 + 1440) % 1440) * 60; };
const zdFmt = new Map(), zdCache = new Map();
const zdParts = (ms, tz) => {
  let f = zdFmt.get(tz); if (!f) zdFmt.set(tz, f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  return Object.fromEntries(f.formatToParts(ms).map(x => [x.type, x.value]));
};
function zoneMs(date, mins, tz) {   // that date and minute of the day in that zone, as a moment
  const key = `${date}|${mins}|${tz}`, had = zdCache.get(key); if (had != null) return had;
  const [y, m, d] = date.split("-").map(Number), g = Date.UTC(y, m - 1, d, 0, mins);
  const off = at => { const p = zdParts(at, tz); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - at; };
  const r = g - off(g - off(g));
  if (zdCache.size > 4000) zdCache.clear();
  zdCache.set(key, r); return r;
}
const dayAdd = (date, n) => new Date(Date.parse(date + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const dayDow = date => new Date(date + "T12:00:00Z").getUTCDay();
const dayIn = (ms, tz) => { const p = zdParts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
const NYZ = "America/New_York";
export { px, aggregate, nyMinute, isRTH, idxOf, dayKey, weekKey, lowerBound, sessStart, dayAdd, dayDow, zoneMs, dayIn, zdParts, NYZ };
