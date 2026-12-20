import type { Bar1m } from '../fill-engine/types'
import type { ClosedTrade } from '../api/types'
import type { Assignment } from './records'
import type { SessionBounds } from './review-feed'

export interface FilmRequest {
  session: SessionBounds; pin?: Assignment; symbol: string
  event: { kind: 'trade'; fills: ClosedTrade[]; afterMinutes: number } |
    { kind: 'decision'; bar: Bar1m; at: number }
}
export interface Scene {
  stage: string; at: number; bars: Bar1m[]; price?: number; stop?: number | null; target?: number | null
  tradeId?: string; quantity?: number; gap: boolean
}
export interface Film { scenes: Scene[]; step: number; notes: string[] }
const windowBars = 60

// Keep only the rolling chart prefix and the small windows for selected events.
// A timestamp marks a processed base bar, not an intrabar sequence of quotes.
export function recorder(step: number, fills: ClosedTrade[], afterMinutes: number) {
  const scenes: Scene[] = [], notes: string[] = [], tape: Bar1m[] = []
  const first = fills[0], last = fills.at(-1)
  const changes = last?.protectionAdjustments ?? []
  let stop = first?.initialStopTicks, target = first?.initialTakeProfitTicks
  let edit = 0, close = 0, gap = false, entered = false, after = false
  const excursions = new Map<string, Scene>()
  const long = first?.side === 'long'
  const unit = last && last.fillTickValueCents && last.qty * last.fillTickValueCents
  const basis = last && unit && last.entryCostCents != null ? last.entryCostCents / unit : last?.entryPriceTicks
  const shifted = fills.some(t => t.entryPriceTicks !== first.entryPriceTicks)

  function snapshot(stage: string, price?: number): Scene {
    const bars = tape.slice(-windowBars)
    const broken = bars.some((b, i) => i > 0 && b.ts - bars[i-1].ts !== step)
    return { stage, at: bars.at(-1)!.ts, bars, price, gap: broken, stop, target }
  }

  // Only attribute a ledger excursion to a compatible observed quote. The
  // exit candle's wick could be after the close; use the actual fill instead.
  function match(stage: 'MAE' | 'MFE', quote: number) {
    if (!last || basis == null || shifted || excursions.has(stage)) return
    const favorable = stage === 'MFE'
    const recorded = favorable ? last.mfeTicks : last.maeTicks
    if (Math.round((quote - basis) * (long === favorable ? 1 : -1)) === recorded) {
      excursions.set(stage, snapshot(stage, quote))
    }
  }
  function mark(quote: number) { match('MAE', quote); match('MFE', quote) }

  function push(b: Bar1m) {
    const prior = tape.at(-1)
    if (first && b.ts === first.entryTs && prior) {
      const scene = snapshot('Before entry')
      scenes.push({ ...scene, stop: null, target: null, gap: scene.gap || b.ts - prior.ts !== step })
    }
    if (tape.length >= windowBars * 2) tape.splice(0, windowBars)
    tape.push(b)
    if (!first || !last || b.ts < first.entryTs) return
    if (b.ts > last.exitTs) {
      if (!after && b.ts === last.exitTs + afterMinutes * 60) {
        scenes.push({ ...snapshot('After exit', b.closeTicks), stop: null, target: null })
        after = true
      }
      return
    }
    if (prior && b.ts !== first.entryTs && b.ts - prior.ts !== step) gap = true
    if (b.ts === first.entryTs) {
      entered = true
      scenes.push(snapshot('Entry', first.entryPriceTicks))
      if (last.maeTicks === 0) excursions.set('MAE', snapshot('MAE', first.entryPriceTicks))
      if (last.mfeTicks === 0) excursions.set('MFE', snapshot('MFE', first.entryPriceTicks))
    } else mark(b.openTicks)
    while (close < fills.length && fills[close].exitTs === b.ts) {
      const t = fills[close++]
      mark(t.exitPriceTicks)
      scenes.push({ ...snapshot(close === fills.length ? 'Exit' : 'Partial exit', t.exitPriceTicks), tradeId: t.id, quantity: t.qty })
    }
    if (b.ts < last.exitTs) {
      match('MAE', long ? b.lowTicks : b.highTicks)
      match('MFE', long ? b.highTicks : b.lowTicks)
      mark(b.closeTicks)
    }
    while (edit < changes.length && changes[edit].ts <= b.ts) {
      const change = changes[edit++]
      if (change.ts !== b.ts) throw Error('No source bar at protection adjustment.')
      const sl = change.role === 'stopLoss'
      if (sl) stop = change.priceTicks
      else target = change.priceTicks
      scenes.push(snapshot(sl ? 'Stop adjustment' : 'Target adjustment', change.priceTicks))
    }
  }

  function finish(): Film {
    if (!first || !last) {
      if (!tape.length) throw Error('No bars at this decision.')
      return { scenes: [snapshot('Decision')], notes, step }
    }
    if (!entered || close !== fills.length || edit !== changes.length) throw Error('History missing at a fill or protection change.')
    if (scenes[0].stage !== 'Before entry') notes.push('No preceding source bar in the history window.')
    if (gap) notes.push('Gaps inside this trade. Excursion times cannot be verified.')
    if (shifted) notes.push('Entry basis changed between fills. Excursion times cannot be verified.')
    for (const stage of ['MAE', 'MFE']) {
      const scene = excursions.get(stage)
      if (!gap && !shifted && scene) scenes.push(scene)
      else notes.push(stage + ' · No reliable bar match for the ledger value.')
    }
    if (!after) notes.push('After-exit bar unavailable at this cursor or missing from history.')
    scenes.sort((a, b) => a.at - b.at)
    return { scenes, notes, step }
  }
  return { push, finish }
}
