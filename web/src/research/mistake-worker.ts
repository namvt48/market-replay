import { execution, type Entry } from './process-data'
import { savedFill, tapeKey, type Tape } from './policy-data'
import { after } from './policy-shadow'
import { feedRanges, reviewFeed, type FeedRanges } from './review-feed'
import type { Assignment, Batch } from './records'
import type { Pair } from './quality-data'

export interface PairRequest { entries: Entry[]; batches: Batch[]; pins: Assignment[] }
interface Group { batch: Batch; pin?: Assignment; entries: Entry[] }

// Only load the union of policy windows. A gap encountered before settlement
// invalidates that pair; the shadow engine never carries across a missing bar.
async function compare(group: Group, ranges: FeedRanges, output: Map<Entry, Pair>) {
  const { entries, batch, pin } = group, { session } = batch
  const symbol = entries[0].row.symbol
  const saved = savedFill(batch, symbol)?.config
  if (!saved || saved.executionModel || pin && (!pin.cost || pin.cost.executionModel)) throw Error('Missing or dynamic execution costs')
  if (pin?.cost && (pin.cost.tickValueCents !== saved.tickValueCents || pin.cost.slippageTicks !== saved.slippageTicks ||
      pin.cost.symbol !== symbol || pin.cost.commissionPerSideCents !== saved.commissionPerSideCents)) throw Error('Pinned costs differ')
  const { step, through, feed, verify } = reviewFeed(ranges, session, symbol, pin)
  const tape: Tape = { batch, symbol, step, bars: [], cost: saved, expected: 0, gaps: 0, zone: 'UTC',
    news: [], provenance: pin ? 'pinned' : 'session' }
  let read = 0
  const ordered = entries.toSorted((a,b) => a.row.plan!.cursorTs - b.row.plan!.cursorTs)
  for (const { row } of ordered) {
    const plan = row.plan!, end = Math.min(through, Math.ceil(plan.policy!.expiresTs/step)*step)
    const start = Math.max(read+step, Math.floor(plan.cursorTs/step)*step)
    for (let from = start; from <= end; from += 20000*step) {
      read = Math.min(end, from+19999*step)
      const page = await feed.read(from, read)
      for (let i = 0; i < page.count; i++) tape.bars.push(page.at(i)!)
    }
  }
  await verify()
  const comparable = entries.filter(entry => {
    const plan = entry.row.plan!
    const bar = tape.bars[after(tape, plan.cursorTs)-1]
    if (bar && bar.ts === plan.bar.ts && plan.cursorTs - bar.ts < step && bar.closeTicks === plan.closeTicks &&
        bar.highTicks === plan.bar.highTicks && bar.lowTicks === plan.bar.lowTicks && bar.openTicks === plan.bar.openTicks) return true
    output.set(entry, { status: 'Missing or changed decision bar' })
    return false
  })
  const sources = { tapes: new Map([[tapeKey(session.id, symbol), tape]]), errors: [] }
  for (const [entry, pair] of execution(comparable, sources, through+1)) output.set(entry, pair)
}

export async function mistakePairs({ entries, batches, pins }: PairRequest): Promise<Pair[]> {
  const output = new Map<Entry, Pair>(), grouped = new Map<string, Group>()
  const bySession = new Map(batches.map(b => [b.session.id,b]))
  const byPin = new Map(pins.map(p => [p.sessionId,p]))
  const seen = new Set<string>(), reused = new Set<string>()
  for (const { row } of entries) if (row.plan) {
    if (seen.has(row.plan.id)) reused.add(row.plan.id)
    seen.add(row.plan.id)
  }
  for (const entry of entries) {
    const { row } = entry, { symbol, sessionId, plan } = row
    if (!plan?.policy) continue
    if (reused.has(plan.id)) { output.set(entry, { status: 'Multiple positions for one policy' }); continue }
    const batch = bySession.get(sessionId), pin = byPin.get(sessionId)
    if (!batch || batch.session.rewound || batch.changed || batch.rewound.length || pin && pin.phase !== row.phase) {
      output.set(entry, { status: 'Rewound or inconsistent source' }); continue
    }
    if (row.ambiguous || row.entryTs >= plan.policy.expiresTs || plan.cost.executionModel) {
      output.set(entry, { status: 'Ambiguous, late or dynamic execution' }); continue
    }
    const key = tapeKey(sessionId, symbol), group = grouped.get(key)
    if (group) group.entries.push(entry)
    else grouped.set(key, { entries: [entry], batch, pin })
  }
  if (grouped.size) {
    const ranges = await feedRanges()
    for (const group of grouped.values()) {
      try { await compare(group, ranges, output) }
      catch (error) { for (const entry of group.entries) output.set(entry, { status: String(error) }) }
    }
  }
  return entries.map(entry => output.get(entry) ?? { status: !entry.row.plan?.policy ? 'No pre-entry policy' : 'Outside confirmed history' })
}

self.onmessage = async ({ data }: MessageEvent<PairRequest>) => {
  try { self.postMessage({ value: await mistakePairs(data) }) }
  catch (error) { self.postMessage({ error: String(error) }) }
}
