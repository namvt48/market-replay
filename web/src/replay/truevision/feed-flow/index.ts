import { parseTimeframe } from '../../timeframe'
import manifest from './manifest.json'
export { alignFeedContext } from './align'

const ids = (names: string) => new Set(names.split(' '))
export const footprintIds = ids('TV_CLUSTER TV_STACKED TV_MAXLV DC_IMBREJ DC_STOP DC_UA DC_AGAP DC_RATIO TV_HVN')
export const tapeIds = ids('TV_TAPE DC_SOTI DC_MSTAT')
export const bigIds = ids('TV_BIG TV_BIG2 TV_BIG3')
export const profileIds = ids('TV_PROFILE TV_PROFILE2 TV_PANEL_VP TV_PANEL_VP2 TV_PANEL_DP TV_PANEL_DP2 TV_FE_RANGE TV_FE_SWING TV_DYN')
export const levelIds = ids('TV_PLAN TV_REACT TV_DAILY DC_PIVOT DC_IMPORTANT DC_PML DC_CONFL TV_OFPLAN')
const deltaIds = ids('TV_DELTA TV_CVD TV_BIDASK TV_DDIV DC_DELTAPCT DC_CDCANDLE SCR_Delta_EMA TV_EFFORT TV_VOLFILTER DC_SPRINT DC_DIV DC_VSWING DC_STATS TV_CSTAT DC_EFFORT TV_EFFAT TV_EXSIG VOL')
export const closedMinute = (at: number) => Math.floor((at - manifest.closeOffset) / 60) * 60

export function higherIntraday(tf: string) {
  const frame = parseTimeframe(tf)
  return !!frame && frame.seconds > 60 && frame.seconds < 86400
}

// Giới hạn theo ngày UTC như các shard /flow, gồm cả ngày chứa phút vừa đóng.
export function flowHistoryDays(id: string, reset: unknown) {
  return id === 'TV_CVD' && reset === 'week' ? 7 : 3
}

export function supportsLocalFlow(id: string, symbol: string, tf: string) {
  if (symbol === 'NQTV') return false
  if (tf !== '1m') return deltaIds.has(id) && higherIntraday(tf)
  return deltaIds.has(id) || footprintIds.has(id) || profileIds.has(id) ||
    id === 'TV_PLAN' || id === 'DC_CONFL' || (id === 'TV_OFPLAN' && /^M?NQ/.test(symbol))
}
export const blocks = (kind: string, start: number, end: number) => manifest.chunks.filter(c => c.kind === kind && c.start <= end && c.end >= start)
export type Block = (typeof manifest.chunks)[number]
function has(kind: string, t: number) { return manifest.chunks.some(c => c.kind === kind && c.start <= t && t <= c.end) }

export function feedStatus(id: string, symbol: string, tf: string, at: number): 'ready' | 'partial' | undefined {
  if (symbol !== 'NQ' || !Number.isFinite(at)) return
  if (tf !== '1m' && !(bigIds.has(id) && higherIntraday(tf))) return
  const t = closedMinute(at), current = Math.floor(at / 60) * 60
  // Do not leave a recording available after its final minute, across maintenance or a missing source row.
  const covered = (kind: string) => has(kind,t) && (current === t || has(kind,current))
  if (!covered('bars')) return
  if (footprintIds.has(id)) return covered('fp') ? id === 'TV_MAXLV' && !has('calendar',t) ? 'partial' : 'ready' : undefined
  if (tapeIds.has(id)) return covered('tape') ? 'partial' : undefined
  if (bigIds.has(id)) return covered('big') ? id === 'TV_BIG3' ? 'partial' : 'ready' : undefined
  if (profileIds.has(id)) return covered('fp') && has('calendar',t) ? 'ready' : 'partial'
  if (levelIds.has(id)) return covered('calendar') || (id === 'DC_CONFL' || id === 'TV_OFPLAN') && covered('fp') ? 'partial' : undefined
  if (id === 'TV_VWAP') return covered('fp') ? 'partial' : undefined
  if (deltaIds.has(id)) return id === 'DC_CDCANDLE' || id === 'DC_STATS' ? 'partial' : 'ready'
}

export function feedExample(id: string, symbol: string, tf: string) {
  for (const at of [manifest.visual.cursor + manifest.closeOffset, 1796395500 + manifest.closeOffset]) {
    if (feedStatus(id,symbol,tf,at)) return at
  }
}

export async function loadFeed(id: string, symbol: string, tf: string, at: number, from: number, useFootprint = true, vps = false): Promise<Record<string, unknown> | undefined> {
  if (!feedStatus(id,symbol,tf,at) || !Number.isFinite(from) || from > closedMinute(at)) return
  // Worker-only decoding; menu discovery must never import the data-chunk registry.
  const estimates = !useFootprint && ['TV_PROFILE','TV_PROFILE2','TV_PANEL_VP','TV_PANEL_VP2','TV_OFPLAN'].includes(id)
  const module = await import('./load')
  return (vps ? module.loadVPS : module.load)(id,at,from,estimates)
}
