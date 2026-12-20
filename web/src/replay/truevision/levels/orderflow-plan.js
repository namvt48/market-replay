// Source: ofplan.js:6–86,89,96–210. Only numerical replay code; no network, browser state or DOM.
import { zdParts, NYZ, dayAdd, dayDow, sessStart, isRTH, px } from './clock.js';
export function orderflowPlan(S, LV, replay, o) {
const OFP = { va: 68, rowPts: 4, tpoRow: 5, range: 1000, join: 10, zoneMax: 24, ledgeGap: 15, ledgeMax: 25, clusterGap: 15, clusterMax: 25, nakedDays: 10, targetPct: 30, targetMax: 100, ctxRange: 500 };
const ofpNy = sec => { const p = zdParts(sec * 1000, NYZ); return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute }; };
const ofpFutDate = t => ofpNy(t + 6 * 3600).date;   // Sunday 18:00 belongs to Monday
const ofpWeek = date => dayAdd(date, -((dayDow(date) + 6) % 7));

// ---------- a profile: price (whole points) -> volume ----------
const ofpAdd = (m, from) => { for (const [k, v] of from) m.set(k, (m.get(k) || 0) + v); return m; };
const ofpProf = d => new Map(Object.entries(d?.prof || {}).map(([p, v]) => [Math.round(+p), +v]));
function ofpPocVa(m) {
  const ks = [...m.keys()].sort((a, b) => a - b); if (!ks.length) return null;
  const lo = ks[0], hi = ks[ks.length - 1], mid = (lo + hi) / 2, V = k => m.get(k) || 0, total = ks.reduce((a, k) => a + V(k), 0);
  let poc = lo, best = -1;
  for (const k of ks) if (V(k) > best || (V(k) === best && Math.abs(k - mid) < Math.abs(poc - mid))) { best = V(k); poc = k; }
  let acc = best, up = poc, dn = poc;
  while (acc < total * OFP.va / 100 && (up < hi || dn > lo)) {
    const vu = up < hi ? V(up + 1) : -1, vd = dn > lo ? V(dn - 1) : -1;
    if (up < hi && (dn <= lo || vu >= vd)) { up++; acc += Math.max(0, vu); } else { dn--; acc += Math.max(0, vd); }
  }
  return { poc, vah: up, val: dn, high: hi, low: lo };
}
function ofpRows(m, rowT = OFP.rowPts) {
  const g = new Map(); for (const [k, v] of m) { const r = Math.floor(k / rowT); g.set(r, (g.get(r) || 0) + v); }
  const ks = [...g.keys()].sort((a, b) => a - b); if (!ks.length) return null;
  const r0 = ks[0], n = ks[ks.length - 1] - r0 + 1, raw = new Array(n).fill(0); for (const [r, v] of g) raw[r - r0] = v;
  return { r0, n, raw, sm: raw.map((_, i) => { let s = 0, c = 0; for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < n) { s += raw[j]; c++; } return s / c; }), mean: raw.reduce((a, b) => a + b, 0) / n, rowT };
}
function ofpHvns(rd, pct) {   // a local peak of at least pct % of the largest, its body the rows at 75 % of the peak
  if (!rd) return [];
  const { sm, n, r0, rowT } = rd, mx = Math.max(...sm), out = [];
  for (let i = 1; i < n - 1; i++) {
    if (!(sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && sm[i] >= mx * pct / 100)) continue;
    let a = i, b = i;
    while (a > 0 && sm[a - 1] >= 0.75 * sm[i]) a--;
    while (b < n - 1 && sm[b + 1] >= 0.75 * sm[i]) b++;
    const o = { lo: (a + r0) * rowT, hi: (b + r0 + 1) * rowT - 1, peak: (i + r0) * rowT + rowT / 2 };
    if (!out.some(x => x.lo === o.lo && x.hi === o.hi)) out.push(o);
  }
  return out;
}
function ofpLedges(rd, nodes) {   // volume drops by more than 55 % between two rows; strong: at an HVN, the shelf above the average
  if (!rd) return [];
  const { raw, n, r0, rowT, mean } = rd, out = [];
  for (let i = 1; i < n; i++) {
    const hiV = Math.max(raw[i - 1], raw[i]), loV = Math.min(raw[i - 1], raw[i]);
    if (hiV <= 0 || loV / hiV > 0.45 || hiV < mean * 0.6) continue;
    const p = (i + r0) * rowT;
    out.push({ p, strong: hiV >= mean && nodes.some(h => p >= h.lo - rowT && p <= h.hi + rowT) });
  }
  return out;
}
function ofpTpo(rows, rowT) {   // 30-minute periods of a session
  const per = new Map();
  for (const r of rows) { const k = Math.floor(r[0] / 1800), o = per.get(k); per.set(k, o ? { hi: Math.max(o.hi, r[2]), lo: Math.min(o.lo, r[3]) } : { hi: r[2], lo: r[3] }); }
  if (per.size < 2) return null;
  const cnt = new Map(); for (const p of per.values()) for (let x = Math.floor(p.lo / rowT); x <= Math.floor(p.hi / rowT); x++) cnt.set(x, (cnt.get(x) || 0) + 1);
  const ks = [...cnt.keys()].sort((a, b) => a - b); if (ks.length < 3) return null;
  const bot = ks[0], top = ks[ks.length - 1], mid = (top + bot) / 2, C = x => cnt.get(x) || 0;
  let poc = bot, best = -1; for (const k of ks) if (C(k) > best || (C(k) === best && Math.abs(k - mid) < Math.abs(poc - mid))) { best = C(k); poc = k; }
  const total = [...cnt.values()].reduce((a, b) => a + b, 0); let acc = best, up = poc, dn = poc;
  while (acc < total * OFP.va / 100 && (up < top || dn > bot)) {
    const vu = up < top ? C(up + 1) : -1, vd = dn > bot ? C(dn - 1) : -1;
    if (up < top && (dn <= bot || vu >= vd)) { up++; acc += Math.max(0, vu); } else { dn--; acc += Math.max(0, vd); }
  }
  let tailHi = 0; for (let x = top; x >= bot && C(x) === 1; x--) tailHi++;
  let tailLo = 0; for (let x = bot; x <= top && C(x) === 1; x++) tailLo++;
  const singles = []; let s0 = null;
  for (let x = bot + tailLo; x <= top - tailHi; x++) { if (C(x) === 1) { if (s0 === null) s0 = x; } else if (s0 !== null) { singles.push({ lo: s0 * rowT, hi: x * rowT }); s0 = null; } }
  if (s0 !== null) singles.push({ lo: s0 * rowT, hi: (top - tailHi + 1) * rowT });
  const P = [...per.values()];
  return { poc: poc * rowT + rowT / 2, vah: up * rowT + rowT, val: dn * rowT, high: Math.max(...P.map(p => p.hi)), low: Math.min(...P.map(p => p.lo)), excessHigh: tailHi >= 2, poorHigh: C(top) >= 2, excessLow: tailLo >= 2, poorLow: C(bot) >= 2, singles: singles.filter(s => s.hi - s.lo >= 2 * rowT) };
}
const ofpRowsOf = (a, b) => (S.ohlc || []).filter(r => r[0] >= a && r[0] < b);
function ofpBarProfile(rows) {   // from the bars' prices traded, or their volume over their range
  const m = new Map();
  for (const r of rows) {
    const lv = typeof LV !== "undefined" ? LV.get(r[0]) : null;
    if (lv && Object.keys(lv).length) for (const [p, [b, a]] of Object.entries(lv)) { const k = Math.round(+p); m.set(k, (m.get(k) || 0) + b + a); }
    else { const lo = Math.round(r[3]), hi = Math.round(r[2]), each = (r[5] || 0) / (hi - lo + 1); for (let x = lo; x <= hi; x++) m.set(x, (m.get(x) || 0) + each); }
  }
  return m;
}
// Replay never uses a current options map (ofplan.js:89).
const ofpGex = () => ({list: [],ratio: null});
function ofpCompute(o) {
  const days = (S?.days || []).filter(d => d.eth).slice().sort((a, b) => a.t - b.t);
  if (replay.on && S?.ohlc?.length) {   // a replay's day history stops at the last closed session: the session under way, from the bars played
    const s0 = sessStart(S.ohlc[S.ohlc.length - 1][0], false), rows = S.ohlc.filter(r => r[0] >= s0);
    const part = list => { if (!list.length) return null; const r = ofpPocVa(ofpBarProfile(list)) || {}; return { o: list[0][1], h: Math.max(...list.map(x => x[2])), l: Math.min(...list.map(x => x[3])), c: list[list.length - 1][4], poc: r.poc, vah: r.vah, val: r.val }; };
    if (rows.length && !days.some(d => d.t === s0)) days.push({ t: s0, eth: part(rows), rth: part(rows.filter(r => isRTH(r[0]))), ovn: part(rows.filter(r => ofpNy(r[0]).min >= 1080 || ofpNy(r[0]).min < 570)) });
  }
  if (days.length < 3) return { err: "Đang chờ lịch sử các phiên từ server…" };
  const now = replay.on ? replay.t : Date.now() / 1000, cur = days.filter(d => d.t <= now).pop(); if (!cur) return { err: "Chưa có phiên nào trước thời điểm này." };
  const ny = ofpNy(now), open = now < cur.t + 23 * 3600, today = open ? cur : null, nm = ny.min;
  const ethDone = days.filter(d => d !== today && d.t <= now), rthOver = !open || (nm >= 960 && nm < 1080);
  const rthDone = days.filter(d => d.rth && d.t <= now && (d !== today || rthOver));
  if (!ethDone.length || !rthDone.length) return { err: "Chưa có phiên đã đóng." };
  const dY = rthDone[rthDone.length - 1], eY = ethDone[ethDone.length - 1], anchor = today?.eth?.o ?? S.last, lo = anchor - OFP.range, hi = anchor + OFP.range;
  const onFixed = !!today?.ovn && nm >= 570 && nm < 1080, phase = !open || nm >= 1080 || nm < 555 ? "asia" : "us";
  const curWeek = (() => { let w = ofpFutDate(now); const dw = dayDow(w); if (dw === 6) w = dayAdd(w, 2); else if (dw === 0) w = dayAdd(w, 1); else if (!open && dw === 5) w = dayAdd(w, 3); return ofpWeek(w); })();
  const wkOf = d => ofpWeek(ofpFutDate(d.t)), wks = [...new Set(ethDone.map(wkOf))].filter(w => w < curWeek).sort();
  const sum = list => list.reduce((m, d) => ofpAdd(m, ofpProf(d)), new Map());
  const weekDays = w => ethDone.filter(d => wkOf(d) === w), hl = list => ({ h: Math.max(...list.map(d => d.eth.h)), l: Math.min(...list.map(d => d.eth.l)), c: list[list.length - 1]?.eth.c, o: list[0]?.eth.o });
  const levels = [], ctxBodies = [], add = l => { if (l.p != null && l.p >= lo && l.p <= hi) levels.push(l); };
  const profs = {};
  const useProf = (g, tag, tier, m, extreme) => {
    const r = ofpPocVa(m); if (!r) return null; profs[g] = { ...r, ...(extreme || {}) };
    add({ p: r.poc, tier, g, k: "POC", n: `POC ${tag}` }); add({ p: r.vah, tier, g, k: "VAH", n: `VAH ${tag}` }); add({ p: r.val, tier, g, k: "VAL", n: `VAL ${tag}` });
    if (extreme) { add({ p: extreme.h, tier, g, k: "HIGH", n: `Đỉnh ${tag}` }); add({ p: extreme.l, tier, g, k: "LOW", n: `Đáy ${tag}` }); }
    const rd = ofpRows(m), nodes = ofpHvns(rd, 30);
    for (const e of ofpLedges(rd, nodes)) add({ p: e.p, tier, g, k: "LEDGE", n: `Ledge ${tag}${e.strong ? "*" : ""}`, strong: e.strong });
    if (["COMP", "W1", "W2"].includes(g)) for (const h of ofpHvns(rd, OFP.targetPct)) ctxBodies.push({ lo: h.lo, hi: h.hi, tag });
    return r;
  };
  useProf("COMP", `composite ${Math.min(20, ethDone.length)}`, 1, sum(ethDone.slice(-20)));
  if (wks.length) { const l = weekDays(wks[wks.length - 1]); useProf("W1", "pW", 1, sum(l), hl(l)); }
  if (wks.length > 1) { const l = weekDays(wks[wks.length - 2]); useProf("W2", "pW+1", 1, sum(l), hl(l)); }
  const rthBars = ofpRowsOf(dY.t, dY.t + 23 * 3600).filter(r => isRTH(r[0])), rthFull = rthBars.length > 200;
  if (rthFull) useProf("RTHY", "pRTH", 2, ofpBarProfile(rthBars), { h: dY.rth.h, l: dY.rth.l });
  else { profs.RTHY = { poc: dY.rth.poc, vah: dY.rth.vah, val: dY.rth.val, h: dY.rth.h, l: dY.rth.l }; for (const [k, K, n] of [["poc", "POC", "POC"], ["vah", "VAH", "VAH"], ["val", "VAL", "VAL"], ["h", "HIGH", "Đỉnh"], ["l", "LOW", "Đáy"]]) add({ p: dY.rth[k], tier: 2, g: "RTHY", k: K, n: `${n} pRTH` }); }
  useProf("ETHY", "pETH", 2, ofpProf(eY), { h: eY.eth.h, l: eY.eth.l });
  for (const [i, tag] of [[2, "pETH-2"], [3, "pETH-3"]]) { const d = ethDone[ethDone.length - i]; if (!d) continue; const rd = ofpRows(ofpProf(d)), nodes = ofpHvns(rd, 30); for (const e of ofpLedges(rd, nodes)) if (e.strong) add({ p: e.p, tier: 2, g: "ETHY", k: "LEDGE", n: `Ledge ${tag}*`, strong: true }); }
  // naked POCs of the RTH sessions: not traded through since
  for (const d of rthDone.slice(-OFP.nakedDays)) {
    const p = d === dY ? profs.RTHY?.poc : d.rth.poc; if (p == null) continue;
    if (rthDone.some(x => x.t > d.t && x.rth.l <= p && x.rth.h >= p) || (today?.eth && today.eth.l <= p && today.eth.h >= p)) continue;
    if (d === dY) { for (const l of levels) if (l.g === "RTHY" && l.k === "POC") { l.unfinished = true; l.n += " (naked)"; } }
    else add({ p, tier: 2, g: "NPOC", k: "NPOC", n: `nPOC RTH ${ofpFutDate(d.t).slice(5)}`, unfinished: true });
  }
  // the overnight, once it is fixed at 09:30
  if (onFixed) for (const [k, K, n] of [["poc", "POC", "ON POC"], ["vah", "VAH", "ON VAH"], ["val", "VAL", "ON VAL"], ["h", "HIGH", "ONH"], ["l", "LOW", "ONL"]]) add({ p: today.ovn[k], tier: 3, g: "ON", k: K, n });
  // fixed levels
  const fixed = (g, p, n, pts) => add({ p, g, k: "FIX", n, pts, fix: true });
  if (today?.eth) {
    const monday = dayDow(ofpFutDate(today.t)) === 1;
    fixed(monday ? "NWOG" : "NDOG", eY.eth.c, `${monday ? "NWOG" : "NDOG"} Close`, 2); fixed(monday ? "NWOG" : "NDOG", today.eth.o, `${monday ? "NWOG" : "NDOG"} Open`, 2);
  }
  const org = (() => { let c = null; for (const r of rthBars) { const m = ofpNy(r[0]).min; if (m <= 974) c = r[4]; } return c; })();
  fixed("ORGC", org ?? dY.rth.c, "ORG Close", 2);
  if (today?.rth && today !== dY && nm >= 570) fixed("ORGO", today.rth.o, "ORG Open", 1);
  // TPO of pETH
  const ethBars = ofpRowsOf(eY.t, eY.t + 23 * 3600), tpo = ethBars.length > 200 ? ofpTpo(ethBars, OFP.tpoRow) : null;
  if (tpo) {
    const T = (k, p, pts, n, unf) => add({ p, g: "TPOE", k, n, pts, tpo: true, unfinished: unf });
    T("TPOC", tpo.poc, 2, "TPO POC pETH"); T("TVAH", tpo.vah, 1, "TPO VAH pETH"); T("TVAL", tpo.val, 1, "TPO VAL pETH");
    for (const s of tpo.singles) { const fill = today?.eth && today.eth.l <= s.hi && today.eth.h >= s.lo; T("SP", s.hi, fill ? 1 : 2, `Single print ${px(s.lo)}–${px(s.hi)} (trên)`, !fill); T("SP", s.lo, fill ? 1 : 2, `Single print ${px(s.lo)}–${px(s.hi)} (dưới)`, !fill); }
    const seen = p => today?.eth && today.eth.l <= p && today.eth.h >= p;
    if (tpo.poorHigh) T("POOR", tpo.high, seen(tpo.high) ? 1 : 2, "Poor high pETH", !seen(tpo.high)); if (tpo.poorLow) T("POOR", tpo.low, seen(tpo.low) ? 1 : 2, "Poor low pETH", !seen(tpo.low));
    if (tpo.excessHigh) T("EXCESS", tpo.high, 1, "Excess high pETH"); if (tpo.excessLow) T("EXCESS", tpo.low, 1, "Excess low pETH");
  }
  // zones: a level within 10 points of the one before joins, up to 24 points thick
  const zones = [], plain = levels.filter(l => l.k !== "LEDGE").sort((a, b) => a.p - b.p);
  for (const l of plain) {
    const z = zones[zones.length - 1], prev = z?.levels[z.levels.length - 1];
    if (z && l.p - prev.p <= OFP.join && l.p - z.lo <= OFP.zoneMax) { z.levels.push(l); z.hi = l.p; } else zones.push({ lo: l.p, hi: l.p, levels: [l] });
  }
  const clusters = [];   // zones 15 points apart become one, up to 25 thick
  for (const z of zones) { const c = clusters[clusters.length - 1]; if (c && z.lo - c.hi <= OFP.clusterGap && z.hi - c.lo <= OFP.clusterMax) { c.hi = z.hi; c.levels.push(...z.levels); } else clusters.push({ ...z, levels: [...z.levels] }); }
  for (const lg of levels.filter(l => l.k === "LEDGE")) {   // a ledge never makes a zone: it joins the nearest one, or goes
    let best = null, gap = Infinity;
    for (const z of clusters) { const d = lg.p < z.lo ? z.lo - lg.p : lg.p > z.hi ? lg.p - z.hi : 0; if (d < gap && d <= OFP.ledgeGap && Math.max(z.hi, lg.p) - Math.min(z.lo, lg.p) <= OFP.ledgeMax) { best = z; gap = d; } }
    if (best) { best.lo = Math.min(best.lo, lg.p); best.hi = Math.max(best.hi, lg.p); best.levels.push(lg); }
  }
  const gex = ofpGex();
  const scoreOf = z => {
    const main = z.levels.filter(l => l.k !== "LEDGE"), lgs = z.levels.filter(l => l.k === "LEDGE"), groups = new Map(), parts = []; let s = 0, t3 = 0;
    for (const l of main) { if (!groups.has(l.g)) groups.set(l.g, []); groups.get(l.g).push(l); }
    const rth = groups.get("RTHY") || [], names = ls => [...new Set(ls.map(l => l.n))].join(" / ");
    for (const [g, ls] of groups) {
      if (g === "ETHY" && ls.every(l => ["HIGH", "LOW"].includes(l.k) && rth.some(r => r.k === l.k && Math.abs(r.p - l.p) <= 2))) continue;   // one trade, seen twice
      const pts = Math.max(0, ...ls.map(l => l.pts || 0));
      if (pts) { s += pts; parts.push(`${names(ls)} +${pts}`); continue; }
      const tier = Math.min(...ls.map(l => l.tier ?? 2));
      if (tier >= 3) { if (t3 >= 2) continue; t3++; }
      const w = tier === 1 ? 3 : tier === 2 ? 2 : 1; s += w; parts.push(`${names(ls)} +${w}`);
    }
    if (lgs.length) { s += 1; parts.push("ledge +1"); }
    if (lgs.some(l => l.strong)) { s += 1; parts.push("ledge mạnh +1"); }
    const hasFix = main.some(l => l.fix), hasMove = main.some(l => !l.fix && !l.tpo);
    if (hasFix && hasMove) { s += 1; parts.push("cố định + động +1"); }
    if (z.levels.some(l => l.unfinished)) { s += 1; parts.push("dang dở +1"); }
    const g2 = gex.list.filter(g => g.p >= z.lo - 10 && g.p <= z.hi + 10);
    if (g2.length) { const w = Math.max(...g2.map(g => g.pts)); s += w; parts.push(`GEX ${g2.map(g => g.name).join(" / ")} +${w}`); z.gex = g2; }
    z.score = s; z.parts = parts; z.groups = groups.size; z.hasTpo = groups.has("TPOE");
    const liq = main.length && main.every(l => ["HIGH", "LOW"].includes(l.k));
    const edge = main.some(l => ["VAH", "VAL"].includes(l.k) && ["RTHY", "ETHY"].includes(l.g)), core = main.some(l => l.k === "POC" && ["COMP", "W1", "W2"].includes(l.g));
    z.grade = s >= o.gradeA ? "A" : s >= o.gradeB ? "B" : liq ? "TK" : edge ? "R" : core ? "CORE" : groups.size <= 1 ? "ĐƠN" : "C";
  };
  clusters.forEach(scoreOf);
  clusters.sort((a, b) => b.hi - a.hi).forEach((z, i) => z.no = i + 1);
  // targets and context: the large nodes of the week(s) and the composite
  const merged = [];
  for (const b of ctxBodies.sort((a, b) => a.lo - b.lo)) {
    const m = merged.find(x => b.lo <= x.hi + 12 && Math.max(x.hi, b.hi) - Math.min(x.lo, b.lo) <= OFP.targetMax);
    if (m) { m.lo = Math.min(m.lo, b.lo); m.hi = Math.max(m.hi, b.hi); if (!m.tags.includes(b.tag)) m.tags.push(b.tag); } else merged.push({ lo: b.lo, hi: b.hi, tags: [b.tag] });
  }
  const entry = clusters.filter(z => z.grade === "A" || z.grade === "B");
  const targets = merged.filter(n => !entry.some(k => k.lo <= n.hi && k.hi >= n.lo)).map(n => ({ lo: n.lo, hi: n.hi, name: n.tags.join(" / ") }));
  return { dY, eY, today, cur, open, ny, nm, phase, onFixed, profs, tpo, zones: clusters, targets, nodes: merged, gex, week1: wks.length ? hl(weekDays(wks[wks.length - 1])) : null, thisWeek: ethDone.filter(d => wkOf(d) === curWeek), rthFull, tpoMissing: !tpo };
}
return ofpCompute(o);
}

