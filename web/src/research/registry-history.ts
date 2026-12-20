import { z } from 'zod'
import { phases, saveRecord, type Catalog, type Phase, type ResearchRecord } from './records'
import { digest } from './notebook-data'

export const value = (data: FormData, name: string): string => String(data.get(name) ?? '').trim()
export const utc = (ms: number): string => Number.isFinite(ms) && Math.abs(ms) <= 8640000000000000
  ? new Date(ms).toISOString().slice(0, 19).replace('T', ' ') : 'Time unavailable'

const id = z.string().min(1).max(100)
const note = z.string().trim().min(1).max(2000)
const count = z.number().int().nonnegative()
const finite = z.number()
const snapshot = z.object({ phase: z.enum(phases), hash: z.string().regex(/^[a-f0-9]{64}$/), count, days: count,
  mean: finite.nullable(), net: z.number().int(), drawdown: count, screen: note })
const policy = z.object({ width: z.union([z.literal(20), z.literal(50), z.literal(100)]),
  minMean: z.number().int().min(-1e9).max(1e9), minWin: finite.min(0).max(100), minPF: finite.nonnegative().max(1000), maxCost: count.max(1e9),
  shift: finite.positive().max(1), allowance: count.max(1e9), limit: count.positive().max(1e9), live: id.nullable() })
const stage = z.enum(['Research', 'Candidate', 'Validated', 'Forward testing', 'Active', 'Watchlist', 'Suspended', 'Revalidate'])
const design = z.object({ type: z.literal('design'), parameters: note, features: note, validation: note,
  previous: id.nullable() })
const decision = z.object({ type: z.literal('decision'), verdict: z.enum(['Accepted', 'Rejected', 'Inconclusive']),
  reason: note, sample: snapshot.nullable(), result: id.nullable(), phase: z.enum(phases) })
const lock = z.object({ type: z.literal('lock'), policy })
const move = z.object({ type: z.literal('move'), stage, reason: note, evidence: note })
const envelope = z.strictObject({ format: z.literal('market-replay/audit-v1'), seq: count,
  event: z.discriminatedUnion('type', [design, decision, lock, move]) })
export type Policy = z.infer<typeof policy>
export type Stage = z.infer<typeof stage>
export type AuditEvent = z.infer<typeof envelope>['event']
export type Entry = { id: string; at: number; event: AuditEvent }
export type Receipt = Extract<ResearchRecord, { type: 'result' }>
export const moves: Record<Stage, Stage[]> = { Research: ['Candidate'], Candidate: ['Validated'], Validated: ['Forward testing'],
  'Forward testing': ['Active'], Active: ['Watchlist'], Watchlist: ['Suspended', 'Active'], Suspended: ['Revalidate'], Revalidate: ['Forward testing'] }

export function auditKind(key: string): 'monitor' | 'registry' | undefined {
  if (key.startsWith('monitor-')) return 'monitor'
  if (key.startsWith('registry-')) return 'registry'
}

function validate(event: AuditEvent, entries: Entry[]): boolean {
  const first = entries[0]?.event
  switch (event.type) {
    case 'lock': return !first
    case 'move': return first?.type === 'lock' && moves[currentStage(entries)].includes(event.stage)
    case 'design': return !entries.some(e => e.event.type === 'design')
    case 'decision': return (!event.sample || event.phase === event.sample.phase) &&
      (event.verdict !== 'Accepted' || (!!event.sample && event.phase !== 'Discovery' && event.sample.count > 0 &&
        event.sample.screen.startsWith(event.phase + ' thresholds passed') && entries.some(e => e.event.type === 'design')))
  }
}

function stream(event: AuditEvent) {
  return event.type === 'lock' || event.type === 'move' ? 'monitor' : 'registry'
}

export function currentStage(entries: Entry[]): Stage {
  const last = entries.at(-1)?.event
  return last?.type === 'move' ? last.stage : 'Research'
}

interface History { monitor: Entry[]; registry: Entry[]; receipts: Receipt[]; error: string }
const journals = new WeakMap<Catalog, Map<string, History>>()

function journalIndex(catalog: Catalog): Map<string, History> {
  const index = new Map<string, History>()
  for (const record of catalog.records) {
    if (record.type !== 'result') continue
    let log = index.get(record.experimentId)
    if (!log) {
      log = { monitor: [], registry: [], receipts: [], error: '' }
      index.set(record.experimentId, log)
    }
    const kind = auditKind(record.id)
    if (!kind) { log.receipts.push(record); continue }
    const entries = log[kind]
    try {
      const { event, seq } = envelope.parse(JSON.parse(record.payload))
      if (stream(event) !== kind || seq !== entries.length || !validate(event, entries)) throw new Error('Invalid sequence')
      entries.push({ id: record.id, at: record.updatedAt, event })
    } catch { log.error = 'Invalid audit history. Check the local backup before adding records.' }
  }
  return index
}

export function history(catalog: Catalog, experimentId: string): History {
  let index = journals.get(catalog)
  if (!index) { index = journalIndex(catalog); journals.set(catalog, index) }
  return index.get(experimentId) ?? { monitor: [], registry: [], receipts: [], error: '' }
}

export function registryStatus(catalog: Catalog, experimentId: string): string {
  const { registry, monitor, error } = history(catalog, experimentId)
  if (error) return 'Check history'
  const last = registry.findLast(e => e.event.type === 'decision')?.event
  if (last?.type === 'decision' && last.phase === 'Holdout' && !catalog.records.some(r => r.type === 'reveal' &&
    r.experimentId === experimentId && r.id === 'reveal-' + experimentId)) return 'Holdout sealed'
  const verdict = last?.type === 'decision' ? last.verdict : 'Registered'
  return monitor.length ? verdict + ' · ' + currentStage(monitor) : verdict
}

// The local SQLite research journal rejects replacement. Contending tabs claim
// the same sequence key, never two contradictory successors of one revision.
export async function append(experimentId: string, entries: Entry[], event: AuditEvent): Promise<void> {
  const parsed = envelope.safeParse({ format: 'market-replay/audit-v1', seq: entries.length, event })
  if (!parsed.success || !validate(parsed.data.event, entries)) throw new Error('Check the required fields and transition.')
  const payload = JSON.stringify(parsed.data)
  if (new TextEncoder().encode(payload).length > 30000) throw new Error('Shorten the details to fit 30,000 bytes.')
  const kind = stream(event)
  const key = kind + '-' + await digest([kind, experimentId, entries.length])
  const updatedAt = Date.now()
  if (updatedAt <= (entries.at(-1)?.at ?? 0)) throw new Error('Check the local clock and refresh before saving.')
  await saveRecord({ id: key, experimentId, type: 'result', updatedAt, payload })
}

export function toolLink(study: string, phase: Phase, tool = 'Experiment registry'): string {
  return '/research?' + new URLSearchParams({ study, phase, tool })
}
