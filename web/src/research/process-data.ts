import type { HistoryTrade, Opportunity, Playbook } from './records'
import type { LabProps } from './workbench'
import { measure, type Row, type WindowStats } from './metrics'
import { savedFill, tapeKey, type Sources } from './policy-data'
import { shadow } from './policy-shadow'

const day = 86400
export type Interval = 'Daily' | 'Weekly'
export function periodStart(ts: number, interval: Interval): number {
  const date = Math.floor(ts / day)
  // Unix day zero was a Thursday. Weeks begin Monday at 00:00 UTC.
  return (interval === 'Daily' ? date : date - (date + 3) % 7) * day
}

export interface Entry {
  row: Row
  fills: Row[]
  priorLosses: number
  priorEntries: number
  simultaneous: number
  rules: Map<string, boolean | undefined>
  failed: string[]
  checklist?: number
  score?: number
  process: 'Good' | 'Bad' | 'Unknown'
}

function evaluate(row: Row, fills: Row[], book?: Playbook) {
  const plan = row.plan, policy = plan?.policy, checks = plan?.checks
  const rules = new Map<string, boolean | undefined>()
  let checklist: number | undefined
  if (book && checks && checks.length === book.rules.length && checks.length) {
    checklist = checks.filter(Boolean).length / checks.length
    book.rules.forEach((rule, i) => rules.set(book.strategy + ' / ' + book.setup + ' · ' + book.version + ' · ' + (i+1) + '. ' + rule, checks[i]))
  } else rules.set('Checklist', undefined)
  const risk = row.initialRiskCents
  rules.set('Risk budget', plan && risk != null && risk > 0 ? risk <= plan.riskCents : undefined)
  rules.set('Position size', policy && row.qty === policy.qty)
  rules.set('Entry before expiry', policy && row.entryTs < policy.expiresTs)
  rules.set('Initial stop', policy && fills.every(t => t.initialStopTicks != null) ? fills.every(t => t.initialStopTicks === policy.stopTicks) : undefined)
  rules.set('Initial target', policy && fills.every(t => t.initialTakeProfitTicks != null) ? fills.every(t => t.initialTakeProfitTicks === policy.targetTicks) : undefined)
  rules.set('Fixed protection', policy && fills.every(t => t.protectionAdjustments != null) ? fills.every(t => !t.protectionAdjustments.some(a =>
    a.ts >= t.entryTs && a.ts <= t.exitTs && a.priceTicks !== (a.role === 'stopLoss' ? policy.stopTicks : policy.targetTicks))) : undefined)
  rules.set('No early manual exit', policy && fills.every(t => t.exitReason != null) ? fills.every(t => t.exitReason !== 'manual' || t.exitTs >= policy.expiresTs) : undefined)
  // A timed flatten happens at the first base-bar open at or after expiry.
  // Without a feed pin a close inside the next minute may be on time.
  rules.set('Exit by expiry', policy && (row.exitTs <= policy.expiresTs ? true :
    row.exitTs > Math.ceil(policy.expiresTs / 60) * 60 ? false : undefined))
  const failed: string[] = []
  let unknown = false
  for (const [name, value] of rules) {
    if (value === false) failed.push(name)
    if (value === undefined) unknown = true
  }
  const process: Entry['process'] = failed.length ? 'Bad' : unknown ? 'Unknown' : 'Good'
  const score = unknown ? undefined : (rules.size - failed.length) / rules.size
  return { rules, failed, process, score, checklist }
}

const positionKey = (r: HistoryTrade): string => JSON.stringify([r.sessionId, r.symbol, r.side, r.entryTs])
interface Position {
  session: string
  entry: number
  exit: number
  net: number
  count: number
  open: boolean
  fills: Row[]
}

// Retain activity outside the selected slice for the pre-entry sequence only.
function ledger(batches: LabProps['batches'], selected: Row[]): Position[] {
  const positions = new Map<string, Position>()
  for (const batch of batches) {
    const s = batch.session
    if (s.sealed) continue
    const open = new Map<string, number | undefined>()
    for (const trade of batch.trades) {
      if (trade.rewoundAt || trade.sessionId !== s.id || trade.exitTs < trade.entryTs ||
        s.kind !== 'live' && (trade.exitTs > s.cursorTs || trade.entryTs < s.startTs)) continue
      const key = positionKey(trade)
      if (!open.has(trade.symbol)) open.set(trade.symbol, savedFill(batch, trade.symbol)?.position?.entryTs)
      let p = positions.get(key)
      if (!p) {
        p = { session:s.id, entry:trade.entryTs, exit:trade.exitTs, net:0, count:0,
          open:open.get(trade.symbol) === trade.entryTs, fills:[] }
        positions.set(key,p)
      }
      p.count++
      p.net += trade.realizedCents
      p.exit = Math.max(p.exit, trade.exitTs)
    }
  }
  for (const r of selected) if (!r.rewoundAt) positions.get(positionKey(r))?.fills.push(r)
  return [...positions.values()].sort((a,b) => a.entry - b.entry)
}

function aggregate(p: Position, plans: Map<string, Opportunity>): Row {
  const first = p.fills[0]
  let risk = 0, feesCents = 0, qty = 0
  for (const r of p.fills) {
    risk += r.initialRiskCents && r.initialRiskCents > 0 ? r.initialRiskCents : NaN
    qty += r.qty
    feesCents += r.feesCents
  }
  const link = first.plan && plans.get(first.plan.id)
  const plan = link && link.disposition === 'Planned' && link.sessionId === first.sessionId &&
    link.symbol === first.symbol && link.side === first.side && link.cursorTs < first.entryTs &&
    p.fills.every(r => r.plan?.id === link.id) ? link : undefined
  const initialRiskCents = Number.isSafeInteger(risk) ? risk : undefined
  return { ...first, plan, exitTs:p.exit, qty, feesCents, initialRiskCents, realizedCents:p.net,
    ambiguous:p.fills.some(t => t.ambiguous), rMultiple:initialRiskCents ? p.net / initialRiskCents :
      p.count === 1 ? first.rMultiple : null }
}

type ReviewSource = Pick<LabProps, 'rows' | 'all' | 'plans' | 'batches' | 'catalog' | 'phase'>
export function reviewData({ batches, rows, plans, catalog, all, phase }: ReviewSource) {
  const rewound = all.some(r => r.rewoundAt)
  const sessions = new Map(batches.filter(b => !b.session.sealed).map(b => [b.session.id,b.session]))
  const visible = rewound ? [] : plans.filter(p => {
    const s = sessions.get(p.sessionId)
    return s && p.cursorTs >= s.startTs && p.cursorTs <= s.cursorTs
  })
  const logged = new Map(visible.map(p => [p.id,p]))
  const books = new Map(catalog.playbooks.map(b => [b.id,b]))
  const items = rewound ? [] : ledger(batches, rows.filter(r => r.phase === phase))
  const { entries, used } = sequence(items,logged,books)
  return { entries, plans:visible, omitted:rows.length-used, rewound }
}

function sequence(items: Position[], logged: Map<string,Opportunity>, books: Map<string,Playbook>) {
  const entries: Entry[] = []
  const closes = items.filter(p => !p.open).sort((a,b) => a.exit - b.exit)
  let cursor = 0, used = 0
  const days = new Map<string, { count:number; losses:number }>()
  const state = (session: string, ts: number) => {
    const key = session + ':' + Math.floor(ts/day)
    let value = days.get(key)
    if (!value) { value = { count:0, losses:0 }; days.set(key,value) }
    return value
  }
  for (let i = 0; i < items.length;) {
    const at = items[i].entry
    while (cursor < closes.length && closes[cursor].exit < at) {
      const previous = closes[cursor++], current = state(previous.session,previous.exit)
      current.losses = previous.net < 0 ? current.losses + 1 : 0
    }
    const simultaneous = new Map<string,number>()
    let end = i
    while (end < items.length && items[end].entry === at) {
      const id = items[end++].session
      simultaneous.set(id,(simultaneous.get(id) ?? 0) + 1)
    }
    for (; i < end; i++) {
      const p = items[i]
      if (p.open || p.fills.length !== p.count) continue
      const row = aggregate(p,logged), prior = state(p.session,at)
      entries.push({ row, fills:p.fills, priorLosses:prior.losses, priorEntries:prior.count, simultaneous:simultaneous.get(p.session)!,
        ...evaluate(row,p.fills,row.plan?.playbookId ? books.get(row.plan.playbookId) : undefined) })
      used += p.count
    }
    for (const [id,count] of simultaneous) state(id,at).count += count
  }
  entries.sort((a,b) => a.row.exitTs - b.row.exitTs)
  return { entries, used }
}

export function volume(e: Entry, cap: number): string {
  return e.priorEntries >= cap ? 'Over limit' : e.priorEntries + e.simultaneous <= cap ? 'Within limit' : 'Tied at limit'
}
export const streak = (e: Entry): string => e.priorLosses === 0 ? 'No prior streak' : e.priorLosses === 1 ? 'After 1 loss' : 'After 2+ losses'
export const outcome = (e: Entry): string => e.row.realizedCents > 0 ? 'win' : e.row.realizedCents < 0 ? 'loss' : 'flat'
export const setup = (e: Entry): string => e.row.plan?.setup ?? 'No linked setup'
export const hour = (e: Entry): string => new Date(e.row.entryTs * 1000).toISOString().slice(11,13) + ':00 UTC'
export type Split = (entry: Entry) => string
export interface Group { label:string; entries:Entry[]; stats:WindowStats }
export function groupBy(entries: Entry[], split: Split): Group[] {
  const groups = new Map<string,Entry[]>()
  for (const e of entries) {
    const key = split(e), items = groups.get(key)
    if (items) items.push(e)
    else groups.set(key,[e])
  }
  return Array.from(groups, ([label,items]) => ({ label,entries:items,stats:measure(items.map(e => e.row)) }))
    .sort((a,b) => b.stats.net - a.stats.net)
}

export function periods(entries: Entry[], plans: Opportunity[], interval: Interval) {
  const spans = new Map<number, { start:number; end:number; entries:Entry[]; plans:Opportunity[] }>()
  function span(ts: number) {
    const start = periodStart(ts,interval)
    let item = spans.get(start)
    if (!item) {
      item = { start, end:start + (interval === 'Daily' ? day : day * 7), entries:[], plans:[] }
      spans.set(start,item)
    }
    return item
  }
  for (const e of entries) span(e.row.exitTs).entries.push(e)
  for (const p of plans) span(p.cursorTs).plans.push(p)
  return [...spans.values()].sort((a,b) => b.start - a.start)
}

export function execution(entries: Entry[], sources: Sources, end: number) {
  const gaps = new Map<Entry, { status:string; planned?:number; cost?:number }>()
  for (const e of entries) {
    const { row:r } = e, p = r.plan
    if (!p?.policy || r.exitTs >= end) continue
    const tape = sources.tapes.get(tapeKey(r.sessionId,r.symbol))
    if (!tape || tape.batch.session.rewound || tape.batch.rewound.length || tape.batch.changed ||
      tape.cost.tickValueCents !== p.cost.tickValueCents || tape.cost.commissionPerSideCents !== p.cost.commissionPerSideCents ||
      tape.cost.slippageTicks !== p.cost.slippageTicks || e.fills.some(t => t.fillTickValueCents != null && t.fillTickValueCents !== p.cost.tickValueCents)) {
      gaps.set(e,{ status:'No comparable history or costs' }); continue
    }
    const { batch } = tape
    const cursorTs = Math.min(batch.session.cursorTs, end-1)
    if (r.exitTs > cursorTs || p.cost.symbol !== p.symbol || e.fills.some(t =>
      t.feesCents !== t.qty * 2 * p.cost.commissionPerSideCents ||
      t.stopSlippageCents != null && t.stopSlippageCents !== Math.round(t.qty*p.cost.tickValueCents*p.cost.slippageTicks))) {
      gaps.set(e,{ status:'Ledger costs or cursor mismatch' }); continue
    }
    try {
      const result = shadow(p,{ ...tape, batch:{ ...batch,session:{ ...batch.session,cursorTs } } },r.phase)
      if (!result.trade) { gaps.set(e,{ status:result.status }); continue }
      if (r.ambiguous || result.trade.ambiguous) { gaps.set(e,{ status:'Ambiguous path' }); continue }
      const planned = result.trade.realizedCents, cost = planned - r.realizedCents
      if (!Number.isSafeInteger(cost)) throw new Error('Unsafe paired difference')
      gaps.set(e,{ status:result.status,planned,cost })
    } catch (error) { gaps.set(e,{ status:String(error) }) }
  }
  return gaps
}
