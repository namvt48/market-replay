import { z } from 'zod'
import { preferenceStorage } from '../store/preference-sync'
import type { Catalog, Opportunity } from './records'

const tick = z.number().int().min(-2147483648).max(2147483647)
export const decisionSchema = z.object({ choice: z.enum(['Take', 'Pass']), side: z.enum(['long', 'short']),
  entry: tick, stop: tick, target: tick })
export type Answer = z.infer<typeof decisionSchema>
const progress = z.object({ attempts: z.number().int().positive(), misses: z.number().int().nonnegative(),
  streak: z.number().int().nonnegative(), due: z.number().int().positive().max(8640000000000000),
  reviewed: z.number().int().positive(), answer: decisionSchema, matched: z.boolean() })
export type Progress = z.infer<typeof progress>
export interface Card { plan: Opportunity; previous?: Progress }
interface Schedule { due: Card[]; next?: number; error?: string }

function key(plan: Opportunity) {
  return 'market-replay:practice:v1:' + JSON.stringify([plan.sessionId, plan.id, plan.updatedAt])
}

function readCard(plan: Opportunity) {
  const saved = preferenceStorage.getItem(key(plan))
  return saved === null ? undefined : progress.parse(JSON.parse(saved))
}

export function schedule(catalog: Catalog, plans: Opportunity[], now = Date.now()): Schedule {
  const revealed = new Set(catalog.records.filter(r => r.type === 'reveal').map(r => r.experimentId))
  const locked = new Set(catalog.assignments.filter(a => a.phase === 'Holdout' && !revealed.has(a.experimentId)).map(a => a.sessionId))
  const sources = new Map(catalog.sessions.filter(s => !s.sealed && !s.deletedAt && !locked.has(s.id) &&
    s.kind === 'replay' && s.status !== 'active').map(s => [s.id, s]))
  const due: Card[] = []
  let next: number | undefined
  try {
    for (const plan of plans) {
      const session = sources.get(plan.sessionId)
      if (!session || plan.cursorTs < session.startTs || plan.cursorTs > session.cursorTs || plan.bar.ts > plan.cursorTs ||
          plan.cursorTs > 0xffffffff || plan.disposition === 'Rule violation') continue
      const previous = readCard(plan)
      if (!previous || previous.due <= now) due.push({ plan, previous })
      else next = Math.min(next ?? Infinity, previous.due)
    }
  } catch { return { due: [], error: 'Cannot read the practice schedule in this browser.' } }
  due.sort((a, b) => (a.previous?.due ?? now) - (b.previous?.due ?? now) ||
    (b.previous?.misses ?? 0) - (a.previous?.misses ?? 0) || a.plan.updatedAt - b.plan.updatedAt)
  return { due, next }
}

export function practiceDue(catalog: Catalog, now = Date.now()) {
  const { due, error } = schedule(catalog, catalog.plans, now)
  return { count: due.length, sessionId: due[0]?.plan.sessionId, error }
}

export function compareDecision(plan: Opportunity, answer: Answer) {
  const take = plan.disposition === 'Planned'
  const choice = take ? 'Take' : 'Pass'
  const levels = plan.policy
  const comparisons = [
    { field: 'Decision', yours: answer.choice, original: choice },
    { field: 'Direction', yours: answer.side, original: plan.side },
    { field: 'Entry', yours: answer.entry, original: levels?.entryTicks },
    { field: 'Invalidation', yours: answer.stop, original: levels?.stopTicks },
    { field: 'Target', yours: answer.target, original: levels?.targetTicks },
  ]
  return comparisons.map(c => ({ ...c, same: c.original === undefined ? undefined : c.original === c.yours }))
}

export function saveAnswer({ plan, previous }: Card, input: Answer, now = Date.now()): Progress {
  const answer = decisionSchema.parse(input)
  const direction = answer.side === 'long' ? 1 : -1
  if ((answer.entry-answer.stop)*direction <= 0 || (answer.target-answer.entry)*direction <= 0) {
    throw Error('Place invalidation on the risk side and target on the profit side of entry.')
  }
  if (readCard(plan)?.reviewed !== previous?.reviewed || previous && previous.due > now) {
    throw Error('This setup has already been reviewed. Refresh the queue.')
  }
  const matched = compareDecision(plan, answer).every(c => c.same !== false)
  const streak = matched ? (previous?.streak ?? 0)+1 : 0
  const misses = (previous?.misses ?? 0) + Number(!matched)
  // Repeated mismatches shorten subsequent successful intervals as well.
  const days = matched ? Math.max(1, Math.floor([1, 3, 7, 14, 30, 60][Math.min(5, streak-1)] / (1 + misses))) : 0
  const due = now + (days ? days * 86400000 : 600000)
  const result = progress.parse({ answer, matched, streak, misses, attempts: (previous?.attempts ?? 0)+1, due, reviewed: now })
  const payload = JSON.stringify(result)
  preferenceStorage.setItem(key(plan), payload)
  if (preferenceStorage.getItem(key(plan)) !== payload) throw Error('Cannot save practice in this browser. Enable site storage and retry.')
  return result
}
