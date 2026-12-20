import { checkRows } from './decay-core'
import { digest } from './notebook-data'
import { measure, screen, type Row, type WindowStats } from './metrics'
import type { AuditEvent } from './registry-history'
import type { Assignment, Batch, Experiment, Phase } from './records'

export interface RegistryInput {
  study: Experiment
  phase: Phase
  pins: Assignment[]
  batches: Batch[]
  rows: Row[]
  overlap: boolean
}

export interface RegistryOutput {
  stats: WindowStats
  passed: boolean
  sample: NonNullable<Extract<AuditEvent, { type: 'decision' }>['sample']>
}

export async function evaluate({ study, phase, pins, batches, rows, overlap }: RegistryInput): Promise<RegistryOutput> {
  const sources = new Map(batches.map(b => [b.session.id, b.session]))
  if (sources.size !== pins.length || new Set(pins.map(p => p.sessionId)).size !== pins.length ||
      pins.some(p => !sources.has(p.sessionId) || p.experimentId !== study.id || p.phase !== phase)) {
    throw new Error('Incomplete or mismatched session pins.')
  }
  checkRows(rows)
  for (const row of rows) {
    const session = sources.get(row.sessionId)
    if (!session || session.sealed || session.kind !== 'replay' || row.phase !== phase ||
        row.entryTs < session.startTs || row.exitTs > session.cursorTs) throw new Error('Sample outside the visible ledger.')
  }
  // Bind the exact ordered outcomes and locked inputs, not a mutable display name or wall clock.
  const chunks: string[] = []
  for (let i = 0; i < rows.length; i += 1000) {
    chunks.push(await digest(rows.slice(i, i + 1000).map(t => [t.sessionId, t.id, t.symbol, t.side, t.entryTs, t.exitTs,
      t.qty, t.entryPriceTicks, t.exitPriceTicks, t.realizedCents, t.feesCents, t.stopSlippageCents ?? null, t.rMultiple,
      t.ambiguous ?? false, t.plan?.id ?? null])))
  }
  const sessions = batches.map(({ session: s, changed, rewound }) => [s.id, s.cursorTs, s.status, changed, !!s.rewound || !!rewound.length])
  const hash = await digest({ format: 'study-ledger-v1', study, phase, pins, sessions, chunks })
  const stats = measure(rows)
  const verdict = screen(study, phase, batches, stats, false, overlap)
  const { count, days, mean, net, drawdown } = stats
  return { stats, passed: verdict.startsWith(phase + ' thresholds passed'), sample: { phase, hash, count, days, mean, net, drawdown, screen: verdict } }
}
