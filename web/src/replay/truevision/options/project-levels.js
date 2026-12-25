const NAMES = { cw: "CW", pw: "PW", flip: "FLIP", gc: "GAMMA C", gp: "GAMMA P", dc: "DEX C", dp: "DEX P", zg: "ZERO G", mp: "MAX PAIN", mag: "MAGNET",
                oic: "OI C", oip: "OI P", cwa: "CW ALL", pwa: "PW ALL", hfl: "HAU FLIP", hsg: "HAU SHORT", hlg: "HAU LONG" };
const SKIP = new Set(["p", "net", "iv", "ch", "hf", "pin", "key", "vol", "em"]);

export function projectLevels(tv, close) {
  const r = close / tv.spot, out = [];
  for (const t of tv.qo1.split("|").slice(6)) {
    const i = t.indexOf("="); if (i <= 0) continue;
    const key = t.slice(0, i).toLowerCase(), val = t.slice(i + 1);
    if (SKIP.has(key)) continue;
    if (key === "l") { for (const e of val.split(",")) { const [nm, v, kind] = e.split(":"); const k = parseFloat(v); if (isFinite(k) && kind) out.push({ key: nm === "Call Wall" ? "cw" : nm === "Put Wall" ? "pw" : kind, name: nm.toUpperCase(), k }); } }
    else if (!val.includes(":")) { const vs = val.split(",").map(parseFloat).filter(isFinite); vs.forEach((k, j) => out.push({ key, k, name: key === "top" ? `#${j + 1}` : (NAMES[key] || key.toUpperCase()) + (vs.length > 1 ? ` ${j + 1}` : "") })); }
  }
  const merged = [];
  for (const l of out) {
    if (Math.abs(l.k / tv.spot - 1) > 0.15) continue;
    const y = Math.round(l.k * r * 4) / 4, m = merged.find(x => Math.abs(x.y - y) < 0.01);
    m ? (m.name += " · " + l.name) : merged.push({ ...l, y });
  }
  return merged.sort((a, b) => b.y - a.y).map(l => ({ ...l, etf: tv.ticker }));
}
