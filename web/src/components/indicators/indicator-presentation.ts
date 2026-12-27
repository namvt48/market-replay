import type { IndicatorDescriptor } from '../../api/types'
import { referenceSymbol, requiredFeed } from '../../replay/truevision/feed-clock'
import { exampleCursor, replayFeed } from '../../replay/truevision/replay-feeds'
import { bigIds, higherIntraday, supportsLocalFlow } from '../../replay/truevision/feed-flow'
import { archiveHint, archiveKey } from '../../replay/truevision/feed-trtrade/coverage'
import type { Coverage } from '../../replay/truevision/feed-trtrade/read'
import { preferenceStorage } from '../../store/preference-sync'

const categoryOrder = ['Moving averages', 'Trend', 'Volatility', 'Oscillators', 'Volume', 'Volume profile', 'Panel', 'Order flow', 'Clusters', 'Option flow', 'FlowEdge', 'Levels', 'Time', 'The Range', 'Custom']
const favoritesKey = 'market-replay:indicator-favorites:v1'
const nyTime = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'short', hour12: false })

export function toggleMember(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export function loadFavorites(): Set<string> {
  const raw = preferenceStorage.getItem(favoritesKey)
  if (!raw) return new Set()
  try {
    const value: unknown = JSON.parse(raw)
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [])
  } catch { return new Set() }
}

export function saveFavorites(ids: ReadonlySet<string>): void {
  preferenceStorage.setItem(favoritesKey, JSON.stringify([...ids]))
}

export function groupStudies(descriptors: IndicatorDescriptor[]) {
  const groups = new Map<string, IndicatorDescriptor[]>(categoryOrder.map(name => [name, []]))
  for (const study of descriptors) {
    const name = study.meta.family?.replace(/^TrueVision · /, '') || 'Other'
    const group = groups.get(name)
    if (group) group.push(study)
    else groups.set(name, [study])
  }
  return [...groups].filter(([, studies]) => studies.length > 0)
}

export function studyMatches(study: IndicatorDescriptor, family: string, term: string): boolean {
  return [study.name, study.id, family, study.meta.family, study.meta.description].some(value => value?.toLowerCase().includes(term))
}

export interface FeedMarket {
  symbol: string; tf: string; at: number; minuteSymbols: ReadonlySet<string>; blind: boolean
  localFootprint?: boolean; trtrade?: boolean; unified?: boolean; archive?: Coverage[] | null
}

export function studyFeed(study: IndicatorDescriptor, market: FeedMarket) {
  const { symbol, tf, at, minuteSymbols } = market
  const coverage = market.trtrade ? undefined : replayFeed(study.id, symbol, tf, at, market.unified)?.status
  const archiveFrame = tf === '1m' || (bigIds.has(study.id) && higherIntraday(tf) && minuteSymbols.has(symbol))
  if (!coverage && (market.trtrade || market.unified) && archiveFrame && archiveKey(study.id, symbol)) {
    if (!market.archive) return { missing: true, note: market.archive === null ? 'Cannot load trtrade index' : 'Checking trtrade coverage…' }
    const note = archiveHint(study.id, symbol, at, market.archive)
    return { missing: !note, note: note ?? 'No trtrade coverage at this cursor' }
  }
  const localStudy = supportsLocalFlow(study.id, symbol, tf)
  const ownFlow = market.trtrade || market.unified
  if (!coverage && market.localFootprint && minuteSymbols.has(symbol) && localStudy) {
    const provider = market.trtrade ? 'trtrade' : market.unified ? 'Unified' : 'FXReplay'
    return { missing: false, note: provider + ' · M1 coverage checked at replay cursor' }
  }
  const localAux = symbol !== referenceSymbol && study.meta.requiredSymbol && minuteSymbols.has(study.meta.requiredSymbol)
  const missing = coverage || localAux ? undefined : requiredFeed(study.id, symbol, study.meta.requires)
  if (!missing) return { missing: false, note: coverage === 'partial' ? 'Partial recorded feed' : coverage === 'ready' ? 'Recorded feed' : '' }
  const example = market.blind || ownFlow ? undefined : exampleCursor(study.id, symbol, '1m')
  const hint = typeof example === 'number' ? ' · Replay ' + (symbol === 'NQ' ? referenceSymbol : symbol) + ' 1m: ' + nyTime.format(example * 1000) + ' ET' : ''
  return { missing: true, note: 'Requires ' + missing + hint }
}
