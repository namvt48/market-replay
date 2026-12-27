import { bigIds, tapeIds } from '../feed-flow'
import type { Coverage } from './read'
import { futuresSessionOpen } from '../feed-clock'

const surfaces = new Set(['TV_GEXHEAT', 'TV_GREEKS', 'TV_PXGAMMA', 'TV_GEXLV', 'TV_NETGEX'])
const ny = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short' })
const nyHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour:'2-digit', minute:'2-digit' })

/** Cùng một bảng định tuyến cho menu và worker. Không suy ra SPY từ QQQ. */
export function archiveKey(id: string, symbol: string) {
  if (symbol !== 'NQ' && symbol !== 'ES' && symbol !== 'QQQ') return
  if (symbol !== 'QQQ') {
    if (bigIds.has(id)) return { symbol, kind: 'big', label: 'grouped trades' }
    if (tapeIds.has(id)) return { symbol, kind: 'ticks', label: 'trade prints' }
    if (id === 'TV_HEATMAP') return { symbol, kind: 'heat', label: 'order book' }
  }
  if (id === 'TV_LEVELS') return { symbol, kind: 'levels', label: 'published Levels' }
  if (surfaces.has(id)) return { symbol, kind: 'gex', label: 'exposure surface' }
  if (symbol === 'ES') return
  if (id === 'TV_IVWALL' || id === 'TV_ATRAIN') return { symbol:'QQQ', kind:'ivwalls', label:'IV walls' }
  if (id === 'TV_PREMSTRIKE') return { symbol:'QQQ', kind:'premium', label:'observed premium by strike' }
  if (id === 'TV_PREMFLOW' || id === 'TV_NETDRIFT') return { symbol:'QQQ', kind:'premium', label:'cumulative premium' }
  if (id === 'TV_SMILE' || id === 'TV_SMILEBOX') return { symbol: 'QQQ', kind: 'smile', label: 'IV smile' }
  if (id === 'TV_UWDRIFT' || id === 'TV_UWFLOW') return { symbol: 'QQQ', kind: 'drift', label: 'signed premiums' }
  if (id === 'TV_DARKPOOL') return { symbol: 'QQQ', kind: 'dark', label: 'dark pool' }
}

export function wallMode(at:number, rows:Coverage[]): 'live' | 'eod' | undefined {
  const cut = Math.floor((at-55)/60)*60, day = ny.format(at*1000)
  const live = rows.some(([sym,kind,d,first,last]) => sym === 'QQQ' && kind === 'ivwalls' && d === day && first <= cut && at-last < 300)
  const eod = rows.some(([sym,kind,d,first,last]) => {
    if (sym !== 'QQQ' || kind !== 'ivwalls' || d > day || first > cut || cut-last > 10*86400) return false
    return nyHour.format(first*1000) <= '16:00' && nyHour.format(last*1000) >= '16:00' &&
      (d < day || nyHour.format(cut*1000) >= '16:00')
  })
  if (eod) return 'eod'
  if (live) return 'live'
}

// Index chỉ là biên quan sát. Worker còn phải kiểm tra gap, spot và nến đã đóng.
export function archiveHint(id: string, symbol: string, at: number, rows: Coverage[]) {
  const key = archiveKey(id, symbol)
  if (!key || !Number.isFinite(at) || at <= 0) return
  const day = ny.format(at * 1000), minute = at - at % 60
  const cursor = at % 60 === 59 ? at + 1 - 1e-6 : at
  if (key.kind === 'big') {
    // Lệnh thưa theo sự kiện, không có lệnh ở phút cuối không có nghĩa là mất cả phiên.
    const start = futuresSessionOpen(at)
    if (start !== undefined && rows.some(([s, k, , first, last]) =>
      s === symbol && k === 'big' && first <= cursor && last >= start)) return 'trtrade · grouped trades · partial session'
    return
  }
  const cut = minute - (at % 60 < 55 ? 60 : 0)
  if (key.kind === 'ivwalls') {
    const mode = wallMode(at,rows)
    if (mode === 'eod') return 'trtrade · IV walls · previous close'
    if (mode && id === 'TV_IVWALL') return 'trtrade · IV walls · Live mode'
    return
  }
  if (id === 'TV_PREMSTRIKE') {
    if (rows.some(([s,k,d,t]) => s === symbol && k === 'premstrike' && d === day && t <= at && t - t % 60 <= cut)) {
      return 'trtrade · ' + key.label
    }
    return
  }
  if (symbol === 'ES' && key.kind === 'gex' && id !== 'TV_NETGEX' &&
      !rows.some(([s,k,d,first,last]) => s === symbol && k === 'spot' && d === day && first <= cut && cut <= last)) return
  const available = rows.some(([sym, kind, date, first, last]) => {
    if (key.symbol !== sym || kind !== key.kind || day !== date) return false
    if (kind === 'levels') return first <= at && minute <= last
    if (kind === 'smile') return cut === minute && first <= cut && cut <= last
    if (kind === 'premium') return first <= cut && (id !== 'TV_PREMFLOW' || (first < cut && first < last))
    if (kind === 'gex' || kind === 'drift') return first <= cut
    return first <= cursor && (kind === 'dark' || minute <= last)
  })
  if (available) return 'trtrade · ' + key.label + ' · partial history'
}
