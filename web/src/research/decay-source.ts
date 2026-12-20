import { useSealedSessions } from '../components/sessions/session-library'
import { lockedRows, sourceRows, type ComparisonSource } from './comparison-data'
import { keyOf } from './ResearchTables'
import { contextsFor, type LabProps } from './workbench'
import { loadBatches, phases, type Batch, type Catalog } from './records'
import { ordered, visibleSource } from './registry-scope'
import type { Cohort } from './decay-core'

export function liveSources(catalog: Catalog) {
  const sealed = useSealedSessions.getState()
  return catalog.sessions.filter(s => s.kind === 'live' && !s.deletedAt && !s.sealed && !sealed.has(s.id) && !s.studyPhase &&
    !catalog.assignments.some(p => p.sessionId === s.id))
}

function notesFor(batches: Batch[], overlap: boolean): string[] {
  const notes: string[] = []
  if (overlap) notes.push('Overlapping, out-of-order or missing UTC dates')
  if (batches.some(b => b.changed)) notes.push('Cost or data drift')
  if (batches.some(b => b.rewound.length || b.session.rewound)) notes.push('Rewinds recorded')
  if (batches.some(b => b.session.status !== 'stopped')) notes.push('Open sample')
  return notes
}

async function replay(source: ComparisonSource, lab: LabProps, overlap: boolean, at: number, signal: AbortSignal): Promise<Cohort> {
  const local = source.phase === lab.phase && source.sessions.length === lab.batches.length &&
    source.sessions.every((s,i) => lab.batches[i].session === s)
  const batches = local ? lab.batches : await loadBatches(source.sessions, source.pins, signal)
  signal.throwIfAborted()
  if (batches.some(({session: s, trades}) => trades.some(t => t.entryTs < s.startTs || t.exitTs > s.cursorTs || t.rewoundAt || t.sessionId !== s.id))) {
    throw new Error('Ledger no longer matches this cursor. Refresh Strategy Lab.')
  }
  const rows = local ? lab.all : sourceRows(source, batches, lab.catalog.plans)
  const points = !local && source.study?.condition ? await contextsFor(rows, signal) : undefined
  signal.throwIfAborted()
  const selected = points ? lockedRows(rows, source.study, row => points.get(keyOf(row))) : rows
  const notes = notesFor(batches, overlap)
  const after = new Set(source.pins.filter(pin => pin.updatedAt > at && pin.cost && pin.dataset !== 'external').map(p => p.sessionId))
  const independent = source.phase !== 'Discovery' && !notes.length && source.pins.every(p => p.cost && p.dataset !== 'external')
  const eligible = !!at && independent
  const prospective = !eligible ? undefined : after.size === source.pins.length ? selected : selected.filter(row => after.has(row.sessionId))
  if (eligible && after.size !== source.pins.length) notes.push('Earlier enrollments excluded from alarms')
  return { label: source.phase, rows: selected, notes, prospective, independent }
}

async function liveAccount(lab: LabProps, live: string, at: number, signal: AbortSignal): Promise<Cohort> {
  const account = liveSources(lab.catalog).find(s => s.id === live)
  if (!account) throw new Error('Live account unavailable. Check the current session list.')
  const batches = await loadBatches([account], [], signal)
  signal.throwIfAborted()
  const source = { id: live, sessions: [account], pins: [], phase: 'Discovery' as const }
  const now = Date.now()
  const ledger = sourceRows(source, batches, []).filter(row => row.exitTs * 1000 <= now)
  const conditions = lab.study?.condition
  const needsContext = conditions?.some(([field]) => field !== 'side' && field !== 'setup')
  const points = needsContext ? await contextsFor(ledger, signal) : undefined
  signal.throwIfAborted()
  const rows = lockedRows(ledger, lab.study, row => points?.get(keyOf(row)))
  const notes = ['User-linked account · ' + rows.length + ' of ' + ledger.length + ' closes match locked filters. Strategy execution is not verified.']
  if (conditions?.some(([field]) => field === 'setup')) notes.push('Live imports lack pre-entry setup plans')
  const prospective = at ? rows.filter(r => r.entryTs * 1000 > at) : undefined
  return { label: 'Live', rows, notes, prospective }
}

export async function cohortsFor(lab: LabProps, live: string, at: number, signal: AbortSignal) {
  const { study, catalog } = lab
  const cohorts: Cohort[] = [], unavailable: string[] = []
  if (!study) {
    const s = lab.batches[0]?.session
    if (s && s.kind !== 'eval' && (s.kind === 'live' || s.status !== 'active')) {
      const now = Date.now()
      const rows = lab.all.filter(r => r.sessionId === s.id && (s.kind === 'live' ? r.exitTs * 1000 <= now : r.exitTs <= s.cursorTs && r.entryTs >= s.startTs))
      cohorts.push({ label: s.kind === 'live' ? 'Live' : 'Journal', rows, notes: notesFor(lab.batches, false) })
    }
    return { cohorts, unavailable }
  }
  const overlap = !ordered(catalog, study)
  for (const phase of phases) {
    const source = visibleSource(catalog, study, phase)
    if (!source) { unavailable.push(phase); continue }
    cohorts.push(await replay(source, lab, overlap, at, signal))
  }
  if (live && liveSources(catalog).some(s => s.id === live)) cohorts.push(await liveAccount(lab, live, at, signal))
  else unavailable.push(live ? 'Linked live account unavailable' : 'Live')
  return { cohorts, unavailable }
}
