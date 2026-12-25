import { asiaCalc, dayMin, dttCalc, gbrCalc, goldbach, nwogs, timeWindows } from './kernels.js';
import { timeframeSeconds } from '../../timeframe';

function chartBar(b, tick) {
  return { timestamp: b.time * 1000, open: b.openTicks * tick, high: b.highTicks * tick, low: b.lowTicks * tick, close: b.closeTicks * tick };
}

// Distinct inputs: the chart timeframe (including ATR), raw ETH minutes for session studies,
// and session-open stamped ETH days for NWOG. Do not derive minute profiles from chart candles.
export function calculateRange(id, o, ctx, minutes) {
  const { bars, tickSize: tick } = ctx;
  const cursor = ctx.supplemental?.cursorTs ?? bars.at(-1).time;
  if (id === 'IXR_NWOG') {
    const days = ctx.dailyBars.filter(d => d.time + 23 * 3600 <= cursor)
      .map(d => ({ t: d.time, eth: { o: d.openTicks * tick, c: d.closeTicks * tick } }));
    return { state: nwogs(days) };
  }
  if (id === 'IXR_CBMOR') {
    const state = []; let prev;
    for (const b of minutes) {
      if (b.time > cursor) break;
      const d = dayMin(b.time * 1000, o.tz);
      if (prev !== d.key && d.mm < 60) state.push({ t: b.time * 1000, base: b.openTicks * tick });
      prev = d.key;
    }
    return { state: state.slice(-(o.todayOnly ? 1 : Math.max(1, o.days))) };
  }
  if (id === 'IXR_GBR69' || id === 'IXR_SDR69') return baseRange(id, ctx, minutes, cursor, o);
  const l = bars.map(b => chartBar(b, tick));
  if (id === 'IXR_GBT') return { state: goldbach(l, o) };
  if (id === 'IXR_TIMEWIN') return { state: timeWindows(l, o) };
  if (id === 'TV_ASIA') {
    const state = asiaCalc(l, o);
    return { state: { ...state, t29: state.t29.map(m => ({ ...m, price: m.up ? l[m.i].low : l[m.i].high })) } };
  }
  const state = dttCalc(l, o);
  const markPrice = m => ({ ...m, price: m.side > 0 ? l[m.i].low : l[m.i].high });
  return { state: { lines: state.lines, marks: state.marks.map(markPrice), ones: state.ones.map(markPrice) } };
}

function baseRange(id, ctx, minutes, cursor, o) {
  const tick = ctx.tickSize, rows = [];
  for (const b of minutes) {
    if (b.time > cursor) break;
    rows.push([b.time, b.openTicks * tick, b.highTicks * tick, b.lowTicks * tick, b.closeTicks * tick, b.volume]);
  }
  if (id === 'IXR_SDR69') return { state: gbrCalc(rows, { ...o, method: 'range', vpRows: 10, vaPct: 68 }) };
  const state = gbrCalc(rows, o);
  let dev = state?.dev ?? (state ? state.rh - state.rl : null), atr = null, previous = null;
  const paintPreopen = o.preColor && timeframeSeconds(ctx.timeframe) < 86400;
  const candles = [];
  if (paintPreopen || o.method === 'atr') ctx.bars.forEach((b, i) => {
    if (paintPreopen && dayMin(b.time * 1000, 'America/New_York').mm < 570) candles.push({ i, ...chartBar(b, tick) });
    if (o.method !== 'atr') return;
    const hi = b.highTicks * tick, lo = b.lowTicks * tick;
    const tr = previous === null ? hi - lo : Math.max(hi - lo, Math.abs(hi - previous), Math.abs(lo - previous));
    atr = atr === null ? tr : (atr * (o.atrLen - 1) + tr) / o.atrLen;
    previous = b.closeTicks * tick;
  });
  if (o.method === 'atr') dev = (atr || 0) * o.atrMult;
  return { state, dev, candles };
}
