import { z } from 'zod'
import type { JournalImageMeta } from '../../api/client'
import type { EconEventView } from '../../api/types'
import type { EngineTrade, Position } from '../../fill-engine/types'
import { addSessionCalendarDays, sessionDateValue, sessionTimeTimestamp } from '../../replay/session-date'
import type { Opportunity } from '../../research/records'

export const zone = 'America/New_York'
export const kinds = ['Entry', 'Exit', 'Orders', 'Bookmark', 'Decision', 'Session', 'News'] as const
export interface TimelineEvent {
  id: string
  at: number
  kind: typeof kinds[number]
  label: string
  detail?: string
  symbol?: string
  order?: number
  image?: string
}

export interface HistoryRequest { session: string; cursor: number }
export interface HistoryResponse { events: TimelineEvent[]; warning?: string; blocked?: boolean }

const metadata = z.object({
  format: z.literal('timeline/1'), at: z.number().int().positive().max(0xffffffff), order: z.number().int(),
  stage: z.enum(['Order setup', 'Order adjustment', 'Order canceled', 'Scale in', 'Entry']), symbol: z.string().min(1),
})

// A frame is a historical attempt, not evidence that a position still exists.
// Entry frames also cover symbols other than the active pane's open position.
export function recordedEvents({ session, cursor }: HistoryRequest, images: JournalImageMeta[], plans: Opportunity[]) {
  const events: TimelineEvent[] = []
  for (const image of images) {
    if (image.sessionId !== session || !image.caption.startsWith('{') || !/^[-\w]+$/.test(image.id)) continue
    let raw: unknown
    try { raw = JSON.parse(image.caption) } catch { continue }
    const frame = metadata.safeParse(raw)
    if (!frame.success || frame.data.at > cursor) continue
    const { at, order, stage, symbol } = frame.data
    events.push({ id: 'frame:' + image.id, at, order, kind: stage === 'Entry' || stage === 'Scale in' ? 'Entry' : 'Orders',
      label: stage === 'Entry' ? 'Recorded entry' : stage, symbol,
      image: '/api/v1/images/' + encodeURIComponent(image.id) })
  }
  for (const p of plans) {
    if (p.sessionId !== session || p.cursorTs > cursor) continue
    events.push({ id: 'decision:' + p.id, at: p.cursorTs, kind: 'Decision', label: p.disposition,
      symbol: p.symbol, detail: p.setup + ' · ' + p.thesis, image: p.captured })
  }
  return events
}

export function ledgerEvents(trades: EngineTrade[], position: Position | null, symbol: string) {
  const events: TimelineEvent[] = []
  const seen = new Set<string>()
  function entry(p: Position | EngineTrade, name: string) {
    const side = 'side' in p ? p.side : p.qty > 0 ? 'long' : 'short'
    const id = `${name}:${p.entryTs}:${side}`
    // A partial exit carries the original entry and all prior SL/TP edits.
    if (!seen.has(id)) {
      seen.add(id)
      events.push({ id, at: p.entryTs, kind: 'Entry', label: side === 'long' ? 'Long entry' : 'Short entry', symbol: name })
    }
    p.protectionAdjustments.forEach(({ ts, role, priceTicks }, index) => {
      const key = `${id}:${index}:${role}:${ts}:${priceTicks}`
      if (seen.has(key)) return
      seen.add(key)
      events.push({ id: key, at: ts, kind: 'Orders', label: role === 'stopLoss' ? 'Stop loss adjusted' : 'Take profit adjusted',
        detail: String(priceTicks) + ' ticks', symbol: name })
    })
  }
  for (const t of trades) {
    entry(t, t.symbol)
    events.push({ id: 'exit:' + t.id, at: t.exitTs, kind: 'Exit', label: t.exitReason === 'manual' ? 'Manual exit'
      : t.exitReason === 'stopLoss' ? 'Stop loss' : 'Take profit', symbol: t.symbol, detail: `${t.qty} @ ${t.exitPriceTicks} ticks` })
  }
  if (position) entry(position, symbol)
  return events
}

export function dayBounds(day: string) {
  const next = addSessionCalendarDays(day, 1, false)
  const from = sessionTimeTimestamp(day, 0, 0, zone)
  const to = next && sessionTimeTimestamp(next, 0, 0, zone)
  if (!from || !to || sessionDateValue(from, zone) !== day) return null
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay()
  const sessions: TimelineEvent[] = []
  if (weekday !== 0 && weekday !== 6) {
    const open = sessionTimeTimestamp(day, 9, 30, zone)
    const close = sessionTimeTimestamp(day, 16, 0, zone)
    if (open && close) sessions.push({ id: 'open:' + day, at: open, kind: 'Session', label: 'NY open' },
      { id: 'close:' + day, at: close, kind: 'Session', label: 'NY close' })
  }
  return { from, to: to - 1, sessions }
}

export function newsEvents(events: EconEventView[], cursor: number): TimelineEvent[] {
  return events.filter(e => e.released && e.ts <= cursor).map(e => ({ id: 'news:' + e.id, at: e.ts,
    kind: 'News', label: e.importance, detail: e.country + ' · ' + e.title }))
}

export function visibleEvents(from: number, to: number, ...sources: TimelineEvent[][]): TimelineEvent[] {
  const items: TimelineEvent[] = []
  const entries = new Set<string>()
  for (const source of sources) for (const item of source) {
    if (item.at < from || item.at > to) continue
    if (item.kind === 'Entry') {
      const key = `${item.symbol}:${item.at}`
      // Entry frames have no stable execution ID. A same-time screenshot
      // may belong to a previous attempt, so never attach it to a ledger row.
      if (item.label === 'Recorded entry' && entries.has(key)) continue
      if (!item.image) entries.add(key)
    }
    items.push(item)
  }
  return items.sort((a, b) => a.at - b.at || (a.order ?? 0) - (b.order ?? 0))
}
