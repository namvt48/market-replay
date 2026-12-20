import { z } from 'zod'
import { marketSchema } from './market-data'
import { executionModelSchema } from '../fill-engine/execution-model'
import { fetchApi, fetchSessions, fetchSymbols, fetchTrades } from '../api/client'
import type { ClosedTrade, ReplaySession } from '../api/types'

const text = z.string().trim().min(1).max(4000)
const id = z.string().min(1).max(100)
const ts = z.number().int().positive()
const common = { id, updatedAt: ts }
export const phases = ['Discovery', 'Validation', 'Holdout', 'Forward'] as const
const experiment = z.object({ ...common, type: z.literal('experiment'), strategy: text, version: text,
  condition: z.array(z.tuple([id, id])).min(1).max(10).optional(), discoveryThrough: ts.optional(),
  hypothesis: text, entry: text, invalidation: text, exit: text, exclusions: text,
  minDays: z.number().int().min(2), maxDrawdownCents: z.number().int().positive(), minR: z.number().finite(),
})
const cost = z.object({ symbol: text, executionModel: executionModelSchema.optional(), commissionPerSideCents: z.number().int().nonnegative(),
  slippageTicks: z.number().finite().nonnegative(), tickValueCents: z.number().int().positive() })
const assignment = z.object({ ...common, type: z.literal('assignment'), experimentId: id, sessionId: id,
  phase: z.enum(phases), startTs: ts, tf: text, feed: z.enum(['5s', '1m']), dataset: text, cost: cost.nullable(),
  policy: z.literal('ledger-v2/stop-first'), seed: z.literal(20250816),
})
export const dispositions = ['Planned', 'Skipped', 'Missed', 'Invalidated', 'Rule violation'] as const
const playbook = z.object({ ...common, type:z.literal('playbook'), strategy:text, setup:text, version:id,
  hypothesis:text, entry:text, invalidation:text, exit:text, exclusions:text, pitfalls:text,
  rules:z.array(text).min(1).max(30), status:z.enum(['Draft','Testing','Approved','Retired']),
  example:z.string().regex(/^\/api\/v1\/images\/[\w-]+$/).optional() })
export type Playbook = z.infer<typeof playbook>
export const moods = ['Calm','Focused','Anxious','Frustrated','FOMO','Fatigued'] as const
const opportunity = z.object({ ...common, type: z.literal('opportunity'), sessionId: id, cursorTs: ts,
  playbookId:id.optional(), checks:z.array(z.boolean()).max(30).optional(), mood:z.enum(moods).optional(),
  context: marketSchema.optional(),
  policy: z.object({entryTicks:z.number().int(),stopTicks:z.number().int(),targetTicks:z.number().int(),qty:z.number().int().positive(),expiresTs:ts}).optional(),
  symbol: text, side: z.enum(['long', 'short']), setup: text, thesis: text, confidence: z.number().int().min(1).max(5),
  disposition: z.enum(dispositions), closeTicks: z.number().int(), riskCents: z.number().int().positive(),
  captured: z.string().regex(/^\/api\/v1\/images\/[\w-]+$/).optional(),
  bar: z.object({ ts, openTicks: z.number().int(), highTicks: z.number().int(), lowTicks: z.number().int(), volume: z.number() }),
  priorTrades: z.number().int().nonnegative(), priorNetCents: z.number().int(), cost,
})
const record = z.discriminatedUnion('type', [experiment, assignment, opportunity, playbook,
  z.object({ ...common, type: z.literal('result'), experimentId: id, payload: z.string().min(1).max(30000) }),
  z.object({ ...common, type: z.literal('reveal'), experimentId: id }),
  z.object({ ...common, type: z.literal('filter'), experimentId: id, criteria: text }),
])
export type ResearchRecord = z.infer<typeof record>
export type Experiment = z.infer<typeof experiment>
export type Assignment = z.infer<typeof assignment>
export type Opportunity = z.infer<typeof opportunity>
export type Phase = Assignment['phase']
export type HistoryTrade = ClosedTrade & { rewoundAt?: number }
export type Batch = { session: ReplaySession; trades: HistoryTrade[]; rewound: HistoryTrade[]; changed: boolean }
export type Catalog = Awaited<ReturnType<typeof loadCatalog>>

export async function loadCatalog() {
  const [sessions, raw] = await Promise.all([fetchSessions({ summary: true }), fetchApi('/api/v1/research').then((r) => r.json())])
  const records = Object.values(z.record(id, record).parse(raw)).sort((a, b) => a.updatedAt - b.updatedAt)
  return { sessions, records, playbooks: records.filter(r=>r.type==='playbook'), studies: records.filter((r) => r.type === 'experiment'),
    assignments: records.filter((r) => r.type === 'assignment'), plans: records.filter((r) => r.type === 'opportunity') }
}

export async function saveRecord(input: ResearchRecord) {
  const value = record.parse(input)
  await fetchApi('/api/v1/research/' + encodeURIComponent(value.id), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), signal: AbortSignal.timeout(10000),
  })
}

async function dataset(symbol: string, feed: string) {
  const response = await fetchApi('/api/v1/data-version?' + new URLSearchParams({ symbol, tf: feed }))
  return z.object({ tag: text }).parse(await response.json()).tag
}

export async function enroll(session: ReplaySession, study: Experiment, phase: Phase) {
  const fill = z.object({ fill: z.object({ config: cost }) }).safeParse(session.config)
  const config = fill.success && fill.data.fill.config.symbol === session.symbol ? fill.data.fill.config : null
  if (phase !== 'Discovery' && (!config || session.rewound || session.tradeCount !== 0 || session.startTs !== session.cursorTs)) {
    throw new Error('Use an untouched replay with saved execution costs for validation, holdout or forward.')
  }
  if (phase !== 'Discovery' && study.discoveryThrough && Math.floor(session.startTs/86400) <= Math.floor(study.discoveryThrough/86400)) throw new Error('Use an independent day after the discovery window.')
  const meta = (await fetchSymbols()).find((item) => item.symbol === session.symbol)
  const feed = meta?.ranges['5s'] ? '5s' : '1m'
  const tag = meta ? await dataset(session.symbol, feed) : 'external'
  await saveRecord({ type: 'assignment', id: 'session-' + session.id, experimentId: study.id,
    phase, sessionId: session.id, updatedAt: Date.now(), startTs: session.startTs, tf: session.tf, feed, dataset: tag,
    cost: config, seed: 20250816, policy: 'ledger-v2/stop-first' })
}

const revisions = z.array(z.object({ id: text, sessionId: id, entryTs: ts, exitTs: ts, symbol: text, side: z.enum(['long', 'short']),
  qty: z.number().int(), entryPriceTicks: z.number().int(), exitPriceTicks: z.number().int(), realizedCents: z.number().int(),
  fillTickValueCents: z.number().int().optional(), entryCostCents: z.number().int().nullish().transform(v => v ?? undefined), initialRiskCents: z.number().int().nullish().transform(v => v ?? undefined), stopSlippageCents: z.number().int().nullish().transform(v => v ?? undefined),
  feesCents: z.number().int(), mfeTicks: z.number(), maeTicks: z.number(), rMultiple: z.number().nullable(),
  initialStopTicks: z.number().nullable(), initialTakeProfitTicks: z.number().nullable(), exitReason: z.enum(['manual','stopLoss','takeProfit']),
  ambiguous: z.boolean(), protectionAdjustments: z.array(z.object({ role: z.enum(['stopLoss', 'takeProfit']), ts, priceTicks: z.number() })),
  createdAt: ts, rewoundAt: ts,
}))

async function readSession(session: ReplaySession, frozen?: Assignment): Promise<Batch> {
  const revisionPath = '/api/v1/sessions/' + encodeURIComponent(session.id) + '/revisions'
  const [rows, rewound, tag] = await Promise.all([fetchTrades(session.id),
    session.kind === 'replay' ? fetchApi(revisionPath).then(async (res) => revisions.parse(await res.json())) : [],
    frozen && frozen.dataset !== 'external' ? dataset(session.symbol, frozen.feed) : null])
  const trades = session.kind !== 'live' ? rows : rows.map((row) => ({ ...row, entryTs: Math.floor(row.entryTs / 1000), exitTs: Math.floor(row.exitTs / 1000) }))
  const saved = z.object({ fill: z.object({ config: cost }) }).safeParse(session.config)
  const changed = !!frozen && (tag !== frozen.dataset || !saved.success || !frozen.cost ||
    JSON.stringify(saved.data.fill.config) !== JSON.stringify(frozen.cost) || trades.some((row) => row.symbol !== session.symbol ||
      (row.fillTickValueCents != null && row.fillTickValueCents !== frozen.cost?.tickValueCents)))
  return { session, trades, rewound, changed }
}

export async function loadBatches(sessions: ReplaySession[], assignments: Assignment[], signal: AbortSignal) {
  const batches: Batch[] = []
  const pins = new Map(assignments.map((a) => [a.sessionId, a]))
  for (let i = 0; i < sessions.length; i += 4) {
    signal.throwIfAborted()
    batches.push(...await Promise.all(sessions.slice(i, i + 4).map((s) => readSession(s, pins.get(s.id)))))
  }
  return batches
}
