import { comparisonSources, lockedRows, sourceRows, type ComparisonSource } from './comparison-data'
import { loadBatches, type Batch, type Catalog, type Phase } from './records'
import { contextsFor } from './workbench'
import { keyOf } from './ResearchTables'
import type { HistoryColumn } from './testing-matrix'

function signature(source: ComparisonSource) {
  const [first] = source.sessions
  const capital = first.initialBalanceCents
  if (!capital || !Number.isSafeInteger(capital) || capital < 0 || source.phase === 'Holdout') return
  const sessions = [...source.sessions].sort((a, b) => a.startTs - b.startTs)
  if (sessions.some((s, i) => s.kind !== 'replay' || s.status !== 'stopped' || s.sealed || s.rewound || s.deletedAt ||
    s.initialBalanceCents !== capital || s.cursorTs < s.startTs || !Number.isSafeInteger(s.tradeCount) ||
    (i > 0 && Math.floor(s.startTs / 86400) <= Math.floor(sessions[i - 1].cursorTs / 86400)))) return
  const keys = new Set<string>()
  for (let i = 0; i < source.pins.length; i++) {
    const p = source.pins[i], s = source.sessions[i]
    if (p.startTs !== s.startTs || p.tf !== s.tf || p.cost?.symbol !== s.symbol || p.dataset === 'external') return
    keys.add(JSON.stringify([s.symbol, p.tf, p.feed, p.dataset, p.policy, p.cost, capital]))
  }
  if (keys.size === 1) return [...keys][0]
}

export function families(catalog: Catalog, phase: Phase) {
  const groups = new Map<string, ComparisonSource[]>()
  if (phase === 'Holdout') return []
  for (const source of comparisonSources(catalog, phase, 'studies')) {
    const key = signature(source)
    if (!key) continue
    const group = groups.get(key)
    if (group) group.push(source)
    else groups.set(key, [source])
  }
  return [...groups.values()].filter(group => group.length >= 2)
}

export function titleOf(source: ComparisonSource) {
  return source.study!.strategy + ' / ' + source.study!.version + ' · ' + source.id
}

function validateRun({ changed, rewound, session, trades }: Batch) {
  if (changed || rewound.length || trades.length !== session.tradeCount || trades.some(t => t.entryTs < session.startTs ||
    t.exitTs < t.entryTs || t.exitTs > session.cursorTs || t.symbol !== session.symbol || t.sessionId !== session.id ||
    t.rewoundAt || !Number.isSafeInteger(t.feesCents) || !Number.isSafeInteger(t.realizedCents))) {
    throw new Error('Rewound, changed or incomplete replay. Refresh and verify costs, datasets and journal boundaries.')
  }
  const fill = session.config?.fill, variants = session.config?.bySymbol
  const states = [fill, ...Object.values(variants ?? {})]
  if (states.some(state => !state || typeof state !== 'object' || !('position' in state) || state.position !== null)) {
    throw new Error('Open or unverifiable positions. Use flat, stopped replays.')
  }
  if (variants && typeof variants === 'object' && session.symbol in variants) {
    const active = (variants as Record<string, { config?: unknown }>)[session.symbol]
    if (!fill || typeof fill !== 'object' || !('config' in fill) || JSON.stringify(active.config) !== JSON.stringify(fill.config)) {
      throw new Error('Symbol-specific execution costs differ from the primary replay.')
    }
  }
}

export async function historyColumns(catalog: Catalog, sources: ComparisonSource[], signal: AbortSignal) {
  if (sources.length < 2 || sources.length > 64) throw new Error('Select 2–64 comparable strategies.')
  const sessions = sources.flatMap(s => s.sessions)
  if (new Set(sessions.map(s => s.id)).size !== sessions.length) throw new Error('Reused replay in the test family.')
  if (sessions.length > 512 || sessions.reduce((total, s) => total + (s.tradeCount ?? 0), 0) > 200000) {
    throw new RangeError('Select up to 512 replays or 200,000 closes.')
  }
  const batches = await loadBatches(sessions, sources.flatMap(s => s.pins), signal)
  signal.throwIfAborted()
  batches.forEach(validateRun)
  const columns: HistoryColumn[] = []
  let offset = 0
  for (const source of sources) {
    const members = batches.slice(offset, offset + source.sessions.length)
    offset += members.length
    const rows = sourceRows(source, members, catalog.plans)
    const condition = source.study?.condition
    const market = condition?.some(([k]) => k !== 'side' && k !== 'setup') ? await contextsFor(rows, signal) : undefined
    signal.throwIfAborted()
    const matched = lockedRows(rows, source.study, row => market?.get(keyOf(row)))
    columns.push({ id: source.id, pins: source.pins, name: titleOf(source), capital: source.sessions[0].initialBalanceCents!,
      windows: source.sessions.map(s => ({ sessionId: s.id, cursorTs: s.cursorTs })), condition, total: rows.length,
      trades: matched.map(({ entryTs, exitTs, realizedCents, ambiguous }) => ({ entryTs, exitTs, realizedCents, ambiguous })) })
  }
  return columns
}
