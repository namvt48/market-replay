import { matchesCondition } from './discovery-core'
import { journalRows, measure, type Row } from './metrics'
import type { Assignment, Batch, Catalog, Experiment, Phase } from './records'
import { dayOf, defaultSeed, generator, quantile } from './risk-paths'
import type { MarketContext } from './market-data'

interface Source {
  id: string
  study?: Experiment
  sessions: Catalog['sessions']
  pins: Assignment[]
  phase: Phase
}

// An incomplete assignment group cannot donate even one session to a holdout comparison.
export function comparisonSources(catalog: Catalog, phase: Phase, mode: 'studies' | 'pinned' | 'unassigned'): Source[] {
  const sessions = new Map(catalog.sessions.map(s => [s.id, s]))
  const assigned = new Set<string>(), duplicate = new Set<string>()
  const groups = new Map<string, Assignment[]>()
  for (const pin of catalog.assignments) {
    if (assigned.has(pin.sessionId)) duplicate.add(pin.sessionId)
    assigned.add(pin.sessionId)
    if (pin.phase !== phase) continue
    const group = groups.get(pin.experimentId)
    if (group) group.push(pin)
    else groups.set(pin.experimentId, [pin])
  }
  if (mode === 'unassigned') {
    if (phase !== 'Discovery') return []
    return catalog.sessions.filter(s => !assigned.has(s.id) && !s.studyPhase && !s.sealed && !s.deletedAt)
      .map(s => ({ id: s.id, phase, sessions: [s], pins: [] }))
  }
  const revealed = new Set(catalog.records.filter(r => r.type === 'reveal').map(r => r.experimentId))
  const sources: Source[] = []
  for (const study of catalog.studies) {
    const pins = groups.get(study.id)
    if (!pins || (phase === 'Holdout' && !revealed.has(study.id))) continue
    const members: Catalog['sessions'] = []
    for (const { sessionId } of pins) {
      const s = sessions.get(sessionId)
      if (!s || s.sealed || s.deletedAt || duplicate.has(s.id) || (s.studyPhase && s.studyPhase !== phase)) break
      if (phase === 'Holdout' && s.status !== 'stopped') break
      members.push(s)
    }
    if (members.length !== pins.length) continue
    if (mode === 'studies') sources.push({ id: study.id, study, phase, sessions: members, pins })
    else members.forEach((s, i) => sources.push({ id: s.id, study, phase, sessions: [s], pins: [pins[i]] }))
  }
  return sources
}

export type ComparisonSource = Source

export function sourceRows(source: Source, batches: Batch[], plans: Catalog['plans']): Row[] {
  const cursors = new Map(source.sessions.map(s => [s.id, s.cursorTs]))
  if (batches.length !== cursors.size || batches.some(({ session, trades }) => !cursors.has(session.id)
    || trades.some(t => t.sessionId !== session.id || t.rewoundAt || (session.kind !== 'live' && t.exitTs > session.cursorTs)))) {
    throw new Error('Journal no longer matches the selected sessions. Refresh Strategy Lab and compare again.')
  }
  const visible = plans.filter(p => p.cursorTs <= (cursors.get(p.sessionId) ?? -1))
  return journalRows(batches, visible, source.phase, false)
}

export function lockedRows(rows: Row[], study: Experiment | undefined, point: (row: Row) => MarketContext | undefined): Row[] {
  const condition = study?.condition
  return condition ? rows.filter(row => matchesCondition(row, point(row), condition)) : rows
}

function summarize(rows: Row[], extra: number) {
  const days = new Map<number, number>()
  let recorded = 0, bound = 0
  for (const row of rows) {
    const day = dayOf(row), cost = 2 * extra * row.qty, pnl = row.realizedCents - cost
    bound += Math.abs(row.realizedCents) + cost + Math.abs(row.feesCents)
    if (!Number.isSafeInteger(bound) || !Number.isSafeInteger(row.qty) || row.qty <= 0 || !Number.isSafeInteger(day)) {
      throw new RangeError('Invalid trade or cost exceeds safe cents precision.')
    }
    recorded += row.realizedCents
    days.set(day, (days.get(day) ?? 0) + pnl)
  }
  return { recorded, days, bound, stats: measure(rows, extra) }
}

// Resampling a day difference carries every scale-out on both sides in the same draw.
function pairedInterval(deltas: number[]): [number, number] | null {
  const n = deltas.length
  if (n < 2) return null
  const random = generator(defaultSeed), means = new Float64Array(2000)
  for (let i = 0; i < means.length; i++) {
    let sum = 0
    for (let j = 0; j < n; j++) sum += deltas[Math.floor(random() * n)]
    means[i] = sum / n
  }
  means.sort()
  return [quantile(means, 0.05), quantile(means, 0.95)]
}

export function comparisonStats(a: Row[], b: Row[], extra: number) {
  if (!Number.isSafeInteger(extra) || extra < 0 || extra > 1000000) throw new RangeError('Use 0 to 1,000,000 whole cents.')
  const baseline = summarize(a, extra), variant = summarize(b, extra)
  const common = new Set<number>(), deltas: number[] = []
  let baseTotal = 0, variantTotal = 0, largest = 0
  for (const [day, pnl] of baseline.days) {
    const other = variant.days.get(day)
    if (other === undefined) continue
    common.add(day)
    baseTotal += pnl
    variantTotal += other
    deltas.push(other - pnl)
    largest = Math.max(largest, Math.abs(other - pnl))
  }
  if (!Number.isSafeInteger(baseline.bound + variant.bound) || !Number.isSafeInteger(largest * common.size)) {
    throw new RangeError('Comparison exceeds safe cents precision.')
  }
  const mean = common.size ? (variantTotal - baseTotal) / common.size : null
  return { baseline, variant, common, baseTotal, variantTotal, mean, interval: pairedInterval(deltas) }
}
