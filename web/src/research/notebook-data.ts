import type { Row } from './metrics'
import type { LabProps, MarketContext } from './workbench'

export const format = 'market-replay/notebook-v1'
export const dictionary = {
  'format · datasetHash': 'Notebook v1 · SHA-256 of the canonical snapshot except datasetHash. See market_replay.canonical. No export clock.',
  'experiment · phase · scope': 'Locked rules and assigned window, or null rules for an unassigned journal. Journal views do not apply study conditions.',
  'sessions · pins': 'Source IDs, session state, revisions and drift. Pins retain the enrolled dataset, execution policy, feed, cost and seed.',
  'rows': 'Selected closed fills in exit order, recorded costs only. A partial exit is one row. Key: sessionId + id. link opens its trade review.',
  'entryTs · exitTs': 'Unix seconds UTC, including normalized live fills. updatedAt on research records is in milliseconds.',
  'qty · side · symbol': 'Contracts, long or short, traded instrument. Prices, stops, targets, MAE and MFE are ticks.',
  'realizedCents · feesCents': 'Net P/L after costs and fees paid, USD cents. Do not subtract fees twice. R is realized over initial risk; null means unavailable.',
  'ambiguous · protectionAdjustments': 'Fill ambiguity and later changes to protection. Outcomes, excursions and adjustments are not entry features.',
  'decisions': 'All logged opportunities through each visible session cursor, including missed and skipped setups, independent of trade filters. No images.',
  'decisionId': 'Inferred planned decision before entry, not proof of compliance. Join decisions.id for setup, thesis, confidence, decision bar and prior history.',
  'contextSource · context.at': 'Saved decision snapshot, saved fill snapshot, or reconstruction as of entry. Times are Unix seconds; no later bars.',
  'context.feed · digest · gaps': 'Primary market feed, source file fingerprint and gap count. Unavailable labels and missing values are not zero.',
  'context.labels': 'Categorical features from completed bars, New York clock, cross-market observations and economic calendar.',
  'context.values': 'Numeric features: *Ticks in ticks, *ATR in ATR units, minutesFromOpen from 09:30 NY, barEnd/vixBarEnd in UTC seconds.',
  'context.path': 'Up to 100 trailing completed minute closes in ticks, oldest first. Check gaps and length before modeling.',
}

// Sort object keys, never reorder arrays. Binary64 tokens avoid JS/Python differences
// in decimal and exponent formatting. The downloadable JSON still has typed numbers.
function canonical(value: unknown): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Invalid number in notebook data.')
    if (!Number.isSafeInteger(value)) {
      const bytes = new Uint8Array(8)
      new DataView(bytes.buffer).setFloat64(0, value)
      return '#' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
    }
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>
    return '{' + Object.keys(fields).sort().filter(k => fields[k] !== undefined)
      .map(k => JSON.stringify(k) + ':' + canonical(fields[k])).join(',') + '}'
  }
  return JSON.stringify(value)
}

export async function digest(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Use localhost or HTTPS to calculate the dataset fingerprint.')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

function fill(row: Row, context?: MarketContext) {
  if (!context || context.symbol !== row.symbol || context.at > row.entryTs) throw new Error('Missing or misaligned entry context.')
  const { plan, kind, title, createdAt, rewoundAt, ...trade } = row
  const saved = plan?.context ?? trade.context
  const captured = saved && saved.symbol === row.symbol && saved.at <= row.entryTs
  const contextSource = !captured ? 'reconstructed' : plan?.context ? 'decision' : 'fill'
  return { ...trade, context, contextSource, decisionId: plan?.id ?? null,
    link: '/research?' + new URLSearchParams({ session: row.sessionId, trade: row.id }) }
}

type Source = Pick<LabProps, 'rows' | 'phase' | 'study' | 'catalog' | 'pins' | 'batches' | 'plans' | 'contexts'>
export async function snapshot(source: Source, keyOf: (row: Row) => string) {
  const { rows, study, catalog, pins, batches, plans, contexts } = source
  const phase = study ? source.phase : pins[0]?.phase ?? 'Discovery'
  const experiment = study ?? catalog.studies.find(s => s.id === pins[0]?.experimentId) ?? null
  const revealId = phase === 'Holdout' && experiment ? catalog.records.find(r =>
    r.type === 'reveal' && r.experimentId === experiment.id && r.id === 'reveal-' + experiment.id)?.id : null
  if ((phase === 'Holdout' && !revealId) || batches.some(b => b.session.sealed) ||
    pins.some(p => p.phase !== phase || p.experimentId !== experiment?.id)) throw new Error('This sample is sealed or misaligned.')
  if (rows.some(row => row.rewoundAt)) throw new Error('Switch to current fills. Rewound trades have no active review link.')
  const sessions = batches.map(({ session: s, changed, rewound }) => ({ id: s.id, kind: s.kind, status: s.status,
    cursorTs: s.cursorTs, changed, rewound: !!s.rewound || rewound.length > 0 }))
  const data = { format, dictionary, scope: study ? 'experiment' : 'journal', experiment, phase, sealed: false,
    revealId: revealId ?? null, sessions, pins, decisions: plans.map(({ captured, ...decision }) => decision),
    rows: rows.map(row => fill(row, contexts.get(keyOf(row)))) }
  return { ...data, datasetHash: await digest(data) }
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>
