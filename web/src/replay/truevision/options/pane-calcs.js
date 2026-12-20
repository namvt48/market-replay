// Offline port of named chart functions only. No page runtime, transport, timers or storage.
import { tlAt } from './drawing-math.js'
export function paneCalcs({ barEnd, optTimeline, optsOf, uwfRows, nyDay }) {
return {
TV_NETGEX: list => {
    const rows = optTimeline(), o = optsOf("TV_NETGEX"); if (!rows.length) return list.map(() => ({}));
    return list.map((k, i) => {
      const t = barEnd(list, i); if (t < rows[0][0] || t > rows[rows.length - 1][0] + 120) return {};
      const r = rows[tlAt(rows, t)]; return r && r[2] != null ? { gex: r[2], ...(o.dex && r[3] != null ? { dex: r[3] / o.dexScale } : {}) } : {};
    });
  },
TV_PREMFLOW: list => {
    const rows = optTimeline(), o = optsOf("TV_PREMFLOW"); if (!rows.length) return list.map(() => ({}));
    let start = null;
    return list.map((k, i) => {
      const t0 = k.timestamp / 1000 - 1, t1 = barEnd(list, i);
      if (t1 < rows[0][0] || t0 > rows[rows.length - 1][0]) return {};
      const a = rows[Math.max(0, tlAt(rows, t0))], b = rows[tlAt(rows, t1)]; if (!b) return {};
      start ??= a;
      const net = (b[4] - a[4]) - (b[5] - a[5]);
      return { net, ...(o.cum ? { cum: (b[4] - start[4]) - (b[5] - start[5]) } : {}) };
    });
  },
TV_NETDRIFT: list => {
    const rows = optTimeline(), o = optsOf("TV_NETDRIFT"); if (!rows.length) return list.map(() => ({}));
    return list.map((k, i) => {
      const t = barEnd(list, i); if (t < rows[0][0] || t > rows[rows.length - 1][0] + 120) return {};
      const r = rows[tlAt(rows, t)]; if (!r) return {};
      return { ...(o.calls ? { calls: r[4] } : {}), ...(o.puts ? { puts: r[5] } : {}), ...(o.net ? { net: r[4] - r[5] } : {}) };
    });
  },
TV_UWDRIFT: list => {
    const o = optsOf("TV_UWDRIFT"), rows = uwfRows(list, +o.days || 2); if (!rows.length) return list.map(() => ({}));
    return list.map((k, i) => {
      const t = barEnd(list, i), j = tlAt(rows, t); if (j < 0) return {};
      const r = rows[j]; if (t - r[0] > 900 || nyDay(r[0]) !== nyDay(k.timestamp / 1000)) return {};   // only within the options session of that day
      return { ...(o.net ? { net: r[1] - r[2] } : {}), ...(o.calls ? { calls: r[1] } : {}), ...(o.puts ? { puts: r[2] } : {}) };
    });
  },
TV_UWFLOW: list => {
    const o = optsOf("TV_UWFLOW"), rows = uwfRows(list, +o.days || 2); if (!rows.length) return list.map(() => ({}));
    return list.map((k, i) => {
      const t0 = k.timestamp / 1000 - 1, t1 = barEnd(list, i), a = tlAt(rows, t0), b = tlAt(rows, t1);
      if (b < 0 || b === a || t1 - rows[b][0] > 900) return {};
      let net = 0; for (let j = Math.max(0, a + 1); j <= b; j++) net += rows[j][4];
      return { net, ...(o.cum ? { cum: rows[b][1] - rows[b][2] } : {}) };
    });
  }
}
}
