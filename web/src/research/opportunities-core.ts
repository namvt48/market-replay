import { z } from 'zod'
import { DetectorFeed } from '../replay/pause-history'
import { conditions, initialRule, type Condition, type Detector, type Hit, type RuleSet, type ScanSide } from '../replay/pause-detectors'
import type { Bar1m } from '../fill-engine/types'
import { shadow } from './policy-shadow'
import { savedFill, type Tape } from './policy-data'
import { measure, type Row, type WindowStats } from './metrics'
import type { Assignment, Batch, Opportunity, Phase } from './records'

export interface Definition { name: string; rule: RuleSet; side: ScanSide; description: string }
export function definitions(saved?: RuleSet): Definition[] {
  const preset = (key: Condition, name: string, description: string, side: ScanSide = 'signal'): Definition => ({
    name, side, description, rule: { ...initialRule, terms: [key], direction: side === 'short' ? 'short' : 'long' },
  })
  const choices = [
    preset('sweep', '20m failed break', 'Fade one breached extreme after a close inside the prior 20-minute range.'),
    preset('breakout', '20m breakout', 'Follow a close beyond the prior 20-minute range.'),
    preset('fvg', 'Fair value gap', 'Follow the gap between bars one and three.'),
    preset('vwap', 'Return to VWAP', 'Buy a return from above, sell a return from below. HLC3 resets at 18:00 and 09:30 NY.'),
    preset('highSweep', 'Sweep PDH', 'Sell a breach and close below the prior NY regular-session high.', 'short'),
    preset('lowSweep', 'Sweep PDL', 'Buy a breach and close above the prior NY regular-session low.', 'long'),
  ]
  if (saved) {
    const label = (key: Condition) => conditions[key] + (key === 'volume' ? ' > ' + saved.volume : key === 'before' ? ' · ' + saved.minutes + ' min' : '')
    const parts = saved.terms.map(label)
    if (saved.book) parts.push(saved.book.name + ' (' + saved.book.checks.map(label).join(' AND ') + ')')
    choices.push({ name: 'Saved pause rules', rule: saved, side: saved.direction,
      description: saved.direction + ' · ' + parts.join(' ' + saved.mode + ' ') })
  }
  return choices
}
export interface CensusInput {
  batches: Batch[]; pins: Assignment[]; phase: Phase; plans: Opportunity[]; definition: Definition
}
export interface Coverage {
  name: string; symbol: string; step: number; start: number; end: number; bars: number; gaps: number
  evaluated: number; unknown: number; count: number; costs: string; version: string
}
export interface Observation {
  name: string; symbol: string; at: number; side: Row['side']; reasons: string[]; plan?: string
  spotted: boolean; taken: boolean; offPlan: boolean; choice: string; actual: Row[]; open: boolean
  status: string; shadow?: Row; stop?: number; target?: number; effects?: Effects
}
interface Effects { execution: number; management: number; sizing: number; ledger: number }
interface Position { ts: number; side: Row['side']; actual: Row[]; open: boolean }
type ScanTape = Tape | (Omit<Tape, 'cost'> & { excluded: string })
interface FeedContext {
  name: string; seconds: number; tape: ScanTape; phase: Phase; definition: Definition
  positions: Map<string, Position[]>; decisions: Map<string, Opportunity[]>; seen: Set<string>; observed: Set<number>
}
export interface Report {
  counts: Record<string, number>; coverage: Coverage[]; errors: string[]; samples: [string, WindowStats][]
  effects: Effects & { count: number; baseline: number }; total: number; censored: number; settled: number
}
export const categories = ['All setups','Spotted','Taken','Skipped','Missed','Unlogged','Off-plan','Outside detector','Unclassified','Unsettled']
export function matches(e: Observation, category: string): boolean {
  if (category === 'Off-plan') return e.offPlan
  if (category === 'Outside detector' || category === 'Unclassified') return e.choice === category
  if (!e.reasons.length) return false
  if (category === 'Spotted') return e.spotted
  if (category === 'Taken') return e.taken
  if (category === 'Unsettled') return !e.shadow
  return category === 'All setups' || category === e.choice
}

// One position per session, symbol, side and entry second. Scale-outs share a
// selection. A still-open position is a take but not a settled ledger result.
function indexLedger(tape: ScanTape, phase: Phase, seconds: number, plans: Opportunity[]) {
  const { batch, symbol } = tape
  const { session } = batch
  const grouped = new Map<string, Position>()
  function position(ts: number, side: Row['side']) {
    const key = ts + side
    let p = grouped.get(key)
    if (!p) { p = { ts, side, actual: [], open: false }; grouped.set(key, p) }
    return p
  }
  for (const row of batch.trades) {
    if (row.symbol !== symbol || row.sessionId !== session.id || row.rewoundAt || row.entryTs < session.startTs ||
        row.exitTs > session.cursorTs || row.exitTs < row.entryTs || row.qty <= 0) continue
    position(row.entryTs, row.side).actual.push({ ...row, phase, kind: session.kind, title: session.name || symbol })
  }
  const saved = z.object({ position: z.object({ entryTs: z.number().int(), qty: z.number().int() }) })
  const cfg = session.config
  const by = cfg?.bySymbol
  const open = saved.safeParse(by && typeof by === 'object' && Object.hasOwn(by, symbol)
    ? (by as Record<string, unknown>)[symbol] : symbol === session.symbol ? cfg?.fill : null)
  if (open.success) {
    const { entryTs, qty } = open.data.position
    if (qty && entryTs >= session.startTs && entryTs <= session.cursorTs) position(entryTs, qty > 0 ? 'long' : 'short').open = true
  }
  const positions = new Map<string, Position[]>()
  for (const p of [...grouped.values()].sort((a,b) => a.ts - b.ts)) {
    const key = Math.floor(p.ts / seconds) + p.side
    const group = positions.get(key)
    if (group) group.push(p); else positions.set(key, [p])
  }
  const decisions = new Map<string, Opportunity[]>()
  for (const plan of plans) {
    if (plan.symbol !== symbol || plan.sessionId !== session.id || plan.cursorTs < session.startTs || plan.cursorTs > session.cursorTs) continue
    const key = Math.floor((plan.cursorTs + tape.step) / seconds) + plan.side
    const group = decisions.get(key)
    if (group) group.push(plan); else decisions.set(key, [plan])
  }
  return { positions, decisions, seen: new Set<string>(), observed: new Set<number>() }
}

// At actual quantity hold the shadow exit fixed and replace only entry
// notionals. The remainder is the realized exit / management effect net of
// fees. Never infer an accounting basis from a rounded chart price.
function bridge(sh: Row, rows: Row[]): Effects | undefined {
  if (!rows.length || sh.entryCostCents == null || sh.ambiguous || sh.exitTs < rows[0].entryTs) return
  let qty = 0, actualEntry = 0, ledger = 0
  for (const row of rows) {
    if (row.entryCostCents == null || row.ambiguous || row.fillTickValueCents !== sh.fillTickValueCents) return
    qty += row.qty; actualEntry += row.entryCostCents; ledger += row.realizedCents
  }
  const execution = (sh.side === 'long' ? 1 : -1) * (sh.entryCostCents * qty - actualEntry)
  const sizing = sh.realizedCents * (qty - 1)
  const management = ledger - sh.realizedCents * qty - execution
  if (![execution, management, sizing, ledger].every(Number.isSafeInteger)) throw Error('Unsafe attribution amount')
  return { execution, management, sizing, ledger }
}

function classify(plan: Opportunity | undefined, taken: boolean, expired: boolean, mismatch: boolean) {
  const choice = plan?.disposition ?? (taken ? 'Unlogged take' : expired ? 'Unlogged' : 'Pending decision')
  const spotted = !!plan && choice !== 'Missed'
  const offPlan = choice === 'Rule violation' || taken && (mismatch || !!plan &&
    (choice !== 'Planned' || plan.checks?.includes(false) === true))
  return { choice, spotted, taken, offPlan }
}

function observe(ctx: FeedContext, hit: Hit): Observation {
  const { tape, seconds, definition, phase } = ctx
  const { symbol, step, batch: { session } } = tape
  const { bar, side } = hit
  const at = bar.ts
  const key = Math.floor((at + step) / seconds) + side
  const p = ctx.positions.get(key)?.[0]
  const book = hit.reasons.includes('book') ? definition.rule.book : undefined
  const decisions = ctx.decisions.get(key)
  const plan = decisions?.findLast(d => d.cursorTs >= at && d.cursorTs < (p?.ts ?? Infinity) && (!book || d.playbookId === book.id))
  const actual = p?.actual ?? []
  const stop = side === 'long' ? bar.lowTicks - 1 : bar.highTicks + 1
  const target = bar.closeTicks + 2 * (bar.closeTicks - stop)
  const id = JSON.stringify([session.id, symbol, at, side])
  const outcome = 'excluded' in tape ? { status: tape.excluded } : shadow({ id, sessionId: session.id, symbol, side,
    cursorTs: at, closeTicks: bar.closeTicks, cost: tape.cost, disposition: 'Detected', setup: definition.name,
    policy: { entryTicks: bar.closeTicks, stopTicks: stop, targetTicks: target, qty: 1, expiresTs: at + step + 1800 } }, tape, phase)
  const classification = classify(plan, !!p, at + seconds <= session.cursorTs, !!book && !plan)
  const effects = !p?.open && outcome.trade && !classification.offPlan ? bridge(outcome.trade, actual) : undefined
  ctx.seen.add(key)
  return { name: ctx.name, symbol, at, side, stop, target, ...classification, actual, open: !!p?.open,
    plan: plan?.setup, reasons: hit.reasons.map(k => k === 'book' ? book!.name : conditions[k]),
    status: outcome.status, shadow: outcome.trade, effects }
}

function outside(ctx: FeedContext, events: Observation[]) {
  for (const [key, positions] of ctx.positions) {
    const start = ctx.seen.has(key) ? 1 : 0
    for (let i = start; i < positions.length; i++) {
      const p = positions[i]
      const observed = ctx.observed.has(Math.floor(p.ts / ctx.seconds))
      events.push({ name: ctx.name, symbol: ctx.tape.symbol, at: p.ts, side: p.side, actual: p.actual, open: p.open,
        reasons: [], spotted: false, taken: true, offPlan: observed, choice: observed ? 'Outside detector' : 'Unclassified',
        status: !observed ? 'Signal window unavailable' : start ? 'Additional entry' : 'No matching signal' })
    }
  }
}

const tagSchema = z.object({ tag: z.string().min(1) })
async function digest(symbol: string, tf: string): Promise<string> {
  const res = await fetch('/api/v1/data-version?' + new URLSearchParams({ symbol, tf }), { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw Error('Dataset version unavailable')
  return tagSchema.parse(await res.json()).tag
}

async function scanPages(feed: DetectorFeed, detector: Detector, ctx: FeedContext, events: Observation[]) {
  const { tape } = ctx
  const { step, batch: { session } } = tape
  const length = 20000 * step
  let count = 0
  let carry: Bar1m[] = []
  for (let start = Math.ceil(session.startTs / step) * step; start <= session.cursorTs; start += length) {
    const end = Math.min(start + length - step, session.cursorTs)
    const page = await feed.read(start, end)
    const bars = carry
    for (let i = 0; i < page.count; i++) bars.push(page.at(i)!)
    count += page.count
    tape.bars = bars
    // Resolve a signal only when its complete 30-minute horizon is loaded
    // (or at the real cursor). Retain one bounded suffix across pages.
    const cutoff = end + step > session.cursorTs ? end : end - 1800 - step
    let i = 0
    while (i < bars.length && bars[i].ts <= cutoff) {
      const previous = detector.evaluated
      const bar = bars[i++]
      const hit = detector.push(bar)
      if (ctx.positions.size && detector.evaluated !== previous) {
        const next = Math.floor((bar.ts + step) / ctx.seconds)
        if (ctx.positions.has(next + 'long') || ctx.positions.has(next + 'short')) ctx.observed.add(next)
      }
      if (hit) events.push(observe(ctx, hit))
    }
    carry = bars.slice(i)
  }
  return count
}

export async function scanFeed(input: CensusInput, batch: Batch, symbol: string, step: number, pin?: Assignment) {
  const { session } = batch
  const { startTs: start, cursorTs: end } = session
  const { definition, phase } = input
  const tf = step === 5 ? '5s' : '1m'
  if (pin && (pin.feed !== tf || pin.startTs !== start || pin.phase !== phase || symbol !== session.symbol)) throw Error('Feed or phase differs from pin')
  const saved = savedFill(batch, symbol)?.config
  const config = pin?.cost ?? saved
  const dynamic = saved?.executionModel || pin?.cost?.executionModel
  const feed = new DetectorFeed(symbol, step)
  const first = Math.ceil(start / step) * step
  const detector = await feed.warm(first - step, definition.rule, definition.side)
  const expected = Math.floor((end - first) / step) + 1
  const base: Omit<Tape, 'cost'> = { batch, symbol, step, expected, gaps: 0, bars: [], zone: 'America/New_York',
    news: [], provenance: pin?.cost ? 'pinned' : 'session' }
  const tape: ScanTape = dynamic ? { ...base, excluded: 'Dynamic execution excluded' }
    : !config || config.symbol !== symbol ? { ...base, excluded: 'Missing costs' } : { ...base, cost: config }
  const ctx = { tape, name: session.name || session.id, phase, definition, seconds: detector.seconds,
    ...indexLedger(tape, phase, detector.seconds, input.plans) }
  const events: Observation[] = []
  const bars = await scanPages(feed, detector, ctx, events)
  const version = await digest(symbol, tf)
  if (pin && pin.dataset !== version) throw Error('Dataset no longer matches pin')
  if (!bars) throw Error('No native bars within replay bounds')
  const costs = 'excluded' in tape ? tape.excluded : tape.provenance + ' · ' + tape.cost.tickValueCents + '¢ / ' + tape.cost.commissionPerSideCents + '¢ / ' + tape.cost.slippageTicks + 't'
  const coverage: Coverage = { name: ctx.name, symbol, start, end, step, bars, gaps: expected - bars, costs, version,
    evaluated: detector.evaluated, unknown: detector.unknown, count: events.length }
  outside(ctx, events)
  return { events, coverage }
}

export function summarize(events: Observation[], coverage: Coverage[], errors: string[]): Report {
  const counts: Record<string, number> = Object.fromEntries(categories.map(k => [k, 0]))
  const effects = { count: 0, baseline: 0, execution: 0, management: 0, sizing: 0, ledger: 0 }
  const samples: [string, WindowStats][] = []
  const all: Row[] = [], taken: Row[] = [], passed: Row[] = [], ledger: Row[] = [], matched: Row[] = []
  let censored = 0
  for (const event of events) {
    for (const key of categories) if (matches(event, key)) counts[key]++
    if (event.choice === 'Pending decision') censored++
    if (!event.shadow) continue
    all.push(event.shadow)
    if (event.taken) taken.push(event.shadow)
    else if (event.choice !== 'Pending decision') passed.push(event.shadow)
    const e = event.effects
    if (!e) continue
    effects.count++
    effects.baseline += event.shadow.realizedCents
    effects.execution += e.execution; effects.management += e.management; effects.sizing += e.sizing; effects.ledger += e.ledger
    ledger.push(...event.actual); matched.push(event.shadow)
  }
  if (!Object.values(effects).every(Number.isSafeInteger) || effects.baseline + effects.execution + effects.management + effects.sizing !== effects.ledger) throw Error('Attribution did not reconcile')
  const groups: [string, Row[]][] = [['Setup · all shadows', all], ['Selection · taken', taken], ['Selection · not taken', passed]]
  for (const key of ['Spotted', 'Skipped', 'Missed', 'Unlogged', 'Off-plan']) {
    const subset: Row[] = []
    for (const event of events) if (event.shadow && matches(event, key)) subset.push(event.shadow)
    groups.push([key, subset])
  }
  groups.push(['Paired shadows', matched], ['Paired ledger · exits', ledger])
  for (const [name, rows] of groups) if (rows.length) samples.push([name, measure(rows.sort((a,b) => a.exitTs-b.exitTs))])
  return { total: counts['All setups'], settled: all.length, counts, coverage, errors, samples, effects, censored }
}
