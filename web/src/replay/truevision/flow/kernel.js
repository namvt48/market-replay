import { bigKernel } from './big.js';
import { deepFlowKernel } from './deepFlow.js';
import { effortKernel } from './effort.js';
import { footprintKernel } from './footprint.js';
import { panesKernel } from './panes.js';
import { isRTH, FONT } from './format.js';

// One immutable replay prefix per kernel. Shared canvas callbacks have no DOM, network,
// storage, timers or mutable chart API; only the pane projection is supplied at draw time.
export function kernel(payload) {
  const {id, options, list, seconds, tickSize, endTime, feed, prepared} = payload;
  const cache = new WeakMap();
  const fpRows = (bar, step) => {
    const cached = cache.get(bar);
    if (cached?.step === step) return cached.rows;
    const rows = new Map();
    const t = bar.timestamp / 1000;
    // A minute footprint must never be projected onto a seconds bar.
    if (seconds >= 60) for (let at = t; at < Math.min(t + seconds, endTime); at += 60) {
      for (const [price, bid, ask] of feed.footprintByTime?.[at] || []) {
        const key = Math.floor(price / step + 1e-9) * step;
        const row = rows.get(key);
        if (row) { row[0] += bid; row[1] += ask; } else rows.set(key, [bid, ask]);
      }
    }
    cache.set(bar, {rows, step});
    return rows;
  };
  const env = {
    list, prepared, endTime, tf: seconds / 60, BT: {k:'m', n:seconds / 60},
    S: {tick:tickSize, big:feed.big, ohlc:feed.ohlc, eventLevels:feed.eventLevels},
    HEAT: feed.heat || [], TICKS: feed.prints || [], levelsNow: feed.levels || [],
    replay: {on: true, t: endTime - 60}, bigMin: id === 'TV_BIG' ? options.min : (feed.bigMin ?? 50),
    inSess: t => !feed.rth || seconds >= 86400 || isRTH(t),
    light: feed.light === true, DC_TRANSPARENT:'rgba(0,0,0,0)',
    optsOf: () => options, tickOf: () => tickSize, barSec: () => seconds,
    fpRows, fpSorted: k => Array.from(fpRows(k, tickSize), ([p, [b,a]]) => [p,b,a]).sort((a,b)=>a[0]-b[0]),
    sessStats: () => ({profile:feed.sessionProfile}),
    perBar: (_id, _signature, bars, compute) => bars.map(compute),
    tickPx: (axis, tick) => {const ref=list.at(-1)?.close ?? 1;return axis.convertToPixel(ref)-axis.convertToPixel(ref+tick)},
    noteFor: (ctx, bounds, _id, text) => {
      if (!text) return;
      ctx.font=`${11 * (bounds.textScale ?? 1)}px ${FONT}`; ctx.fillStyle=feed.light?'rgba(90,90,90,.85)':'rgba(150,150,160,.85)';
      ctx.textAlign='left'; ctx.textBaseline='bottom'; ctx.fillText(text,8,bounds.height-6);
    },
  };
  return footprintKernel(id,env) || panesKernel(id,env) || deepFlowKernel(id,env) || effortKernel(id,env) || bigKernel(id,env);
}
