import * as flow from './feed-flow'
import * as options from './feed-options'
import * as local from './feed-local'
import * as peer from './reference/peer'
import { feedSymbol } from './feed-clock'

interface ReplayFeed {
  feedStatus(id: string, symbol: string, tf: string, at: number): 'ready' | 'partial' | undefined
  loadFeed(id: string, symbol: string, tf: string, at: number, from: number, useFootprint?: boolean, vps?: boolean): Promise<Record<string, unknown> | undefined>
  feedExample?(id: string, symbol: string, tf: string): number | undefined
}

// Prefer an independently verified recording to an imported pack of equal coverage.
const providers: readonly ReplayFeed[] = [flow, options, peer, local]
const vpsProviders: readonly ReplayFeed[] = [flow, options]

export function replayFeed(id: string, symbol: string, tf: string, at: number, unified = false) {
  const market = feedSymbol(symbol)
  if (unified && (flow.supportsLocalFlow(id, symbol, tf) || id === 'TV_ER' || id === 'TV_SSMT')) return
  let partial: ReplayFeed | undefined
  for (const provider of unified ? vpsProviders : providers) {
    const status = provider.feedStatus(id, market, tf, at)
    if (status === 'ready') return { provider, status }
    if (status === 'partial' && !partial) partial = provider
  }
  return partial ? { provider: partial, status: 'partial' as const } : undefined
}

export function exampleCursor(id: string, symbol: string, tf: string) {
  for (const provider of providers) {
    const time = provider.feedExample?.(id, feedSymbol(symbol), tf)
    if (time !== undefined) return time
  }
}
