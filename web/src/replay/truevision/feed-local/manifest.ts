const tapeStudies = ['TV_TAPE', 'DC_SOTI', 'DC_MSTAT'] as const
/** All public eligibility is derived by the compiler, never supplied as study IDs. */
export const studies = {
  prints: tapeStudies, prints5s: tapeStudies, big: ['TV_BIG', 'TV_BIG2', 'TV_BIG3'],
  heat: ['TV_HEATMAP'], smile: ['TV_SMILE', 'TV_SMILEBOX'], vixClose: ['TV_ER'],
  footprint: ['TV_PROFILE', 'TV_PROFILE2', 'TV_PANEL_VP', 'TV_PANEL_VP2', 'TV_PANEL_DP', 'TV_PANEL_DP2',
    'TV_DELTA', 'TV_CVD', 'TV_BIDASK', 'TV_CLUSTER', 'TV_STACKED', 'DC_IMBREJ', 'DC_UA', 'TV_HVN', 'TV_OFPLAN'],
  gamma0dte: ['TV_PXGAMMA', 'TV_GEXHEAT', 'TV_GEXLV'],
  options0dte: ['TV_PXGAMMA', 'TV_GEXHEAT', 'TV_GEXLV', 'TV_GREEKS', 'TV_NETGEX', 'TV_LEVELS', 'TV_OPTLV', 'TV_IVWALL'],
} as const
export type Kind = keyof typeof studies
export const maxPacks = 64
export const maxLookback = 3600
export type Header = { version: 1; kind: Kind; symbol: string; from: number; until: number; windows: [number, number][] }
export const note: Record<Kind, string> = {
  prints: 'Local capture: only observed prints inside the requested pack window; averages and session statistics have limited history.',
  prints5s: 'TradingKB · closed 5s bars, not event time · partial session',
  big: 'Local capture: only observed finalized groups; rankings and odds use the bounded window.',
  heat: 'Local capture: observed book snapshots only; persistence is limited to the captured window.',
  footprint: 'TradingKB · NQ tick bars, not chart OHLCV · partial session',
  gamma0dte: 'TradingKB · QQQ 0DTE estimate, calls − puts · paired strikes only, no DEX',
  options0dte: 'TradingKB · QQQ 0DTE estimate · paired exposures, not dealer positioning',
  smile: 'Local capture: current published smile only; no opening comparison surface.',
  vixClose: 'Local capture: previous 16:15 NY VIX close only; no current intraday VIX quote.',
}
export const epoch = (t: unknown): t is number => typeof t === 'number' && Number.isFinite(t) && t >= 946684800 && t < 4102444800
export const symbolOK = (s: unknown): s is string => typeof s === 'string' && /^[A-Z0-9][A-Z0-9.!_-]{0,23}$/.test(s)
export function validHeader(value: unknown): value is Header {
  if (!value || typeof value !== 'object') return false
  const h = value as Header
  if (h.version !== 1 || !Object.hasOwn(studies, h.kind) || !symbolOK(h.symbol) || !epoch(h.from) || !epoch(h.until) || h.until <= h.from || h.until - h.from > 86400) return false
  let end = h.from
  return Array.isArray(h.windows) && h.windows.length > 0 && h.windows.length <= 1441 && h.windows.every(w => {
    if (!Array.isArray(w) || w.length !== 2 || !epoch(w[0]) || !epoch(w[1]) || w[0] < end || w[1] > h.until || w[0] >= w[1]) return false
    end = w[1]; return true
  })
}
export function covers(h: Header, at: number) {
  if (at < h.from || at >= h.until) return false
  let lo = 0, hi = h.windows.length
  while (lo < hi) { const m = (lo + hi) >>> 1; if (h.windows[m][1] <= at) lo = m + 1; else hi = m }
  return lo < h.windows.length && h.windows[lo][0] <= at
}
