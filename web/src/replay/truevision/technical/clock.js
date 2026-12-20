// NY clock and Sunday week key, source/app.js:79-98.
const nyOff = new Map();   // UTC day -> New York offset in seconds (DST aware, one Intl call per day)
function nyOffset(t) {
  const day = Math.floor(t / 86400);
  if (!nyOff.has(day)) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts((day * 86400 + 43200) * 1000).map(x => [x.type, x.value]));
    nyOff.set(day, (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000) - (day * 86400 + 43200));
  }
  return nyOff.get(day);
}
export function nyMinute(t) {
  const local = t + nyOffset(t), m = Math.floor(local / 60) % 1440, wd = ((Math.floor(local / 86400) + 4) % 7 + 7) % 7;   // 1 Jan 1970 was a Thursday: no Date per call
  return { m, wd };
}
export const isRTH = t => { const { m, wd } = nyMinute(t); return wd >= 1 && wd <= 5 && m >= 570 && m < 960; };
export const weekKey = t => { const d = dayKey(t); return d - new Date(d * 1000).getUTCDay() * 86400; };
function dayKey(t) {   // futures day: from 18:00 New York (the cached offset: toLocaleString per 1-minute bar froze the daily chart)
  const s = t + 6 * 3600;
  return Math.floor((s + nyOffset(s)) / 86400) * 86400;
}
