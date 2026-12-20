import { fetchAnalyticsPerformance, type AnalyticsPerformance, type AnalyticsSource } from '../../api/analytics'
import { chartTimezoneIntlContext, chartTimezoneQueryValue, type ChartTimezone } from '../../replay/chart-timezone'
import { comparisonSources, lockedRows, sourceRows, type ComparisonSource } from '../../research/comparison-data'
import { loadBatches, phases, type Catalog } from '../../research/records'
import { contextsFor } from '../../research/workbench'
import { journalKey as keyOf } from '../../research/journal-query'
import { closedPoints } from './report-model'

export interface Scope {
  key: string
  name: string
  cohort: ComparisonSource
  report?: AnalyticsSource
}
export interface Close {
  id: string
  at: number
  date: string
  cents: number
  r: number | null
  ticks?: number
  entryHour?: number
  entryDay?: number
  symbol?: string
  mae?: number
  mfe?: number
  setup?: string
  regime?: string
}
export interface Sample {
  name: string
  rows: Close[]
  capital: number
  notes: string[]
}
export const sourceKey = (source: AnalyticsPerformance['source'] | AnalyticsSource) => source.type + ':' + source.id

// Intersect the server's report list (no challenges or sealed sessions) with
// Lab's phase, enrollment completeness and holdout release checks.
export function permittedScopes(catalog: Catalog, sources: AnalyticsSource[]): Scope[] {
  const reports = new Map(sources.map(s => [sourceKey(s), s]))
  const choices: Scope[] = []
  for (const phase of phases) {
    const singles = [...comparisonSources(catalog, phase, 'unassigned'), ...comparisonSources(catalog, phase, 'pinned')]
    for (const cohort of singles) {
      const { kind, id } = cohort.sessions[0]
      const key = (kind === 'live' ? 'live' : kind === 'eval' ? 'evaluation' : 'session') + ':' + id
      const report = reports.get(key)
      if (report) choices.push({ key, name: report.title, cohort: { ...cohort, study: undefined, pins: [] }, report })
    }
    const allowed = new Set(choices.filter(c => c.cohort.phase === phase && c.report).map(c => c.report!.id))
    for (const cohort of comparisonSources(catalog, phase, 'studies')) {
      if (!cohort.study || !cohort.sessions.every(s => allowed.has(s.id))) continue
      choices.push({ key: 'strategy:' + phase + ':' + cohort.id, cohort,
        name: cohort.study.strategy + ' / ' + cohort.study.version })
    }
  }
  return choices
}

function clock(zone: ChartTimezone) {
  const { timeZone, offsetSeconds } = chartTimezoneIntlContext(zone)
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' })
  return {
    date: (at: number) => day.format((at + offsetSeconds) * 1000),
    hour: (at: number) => Number(hour.format((at + offsetSeconds) * 1000)),
  }
}

export function reportSample(report: AnalyticsPerformance, zone: ChartTimezone): Sample {
  const time = clock(zone), rows: Close[] = [], notes: string[] = []
  for (const p of closedPoints(report)) {
    if (p.closed === null || !Number.isFinite(p.closed)) continue
    rows.push({ id: p.id, at: p.closed, date: time.date(p.closed), r: p.rr, cents: p.cents })
  }
  if (rows.length !== report.overview.totalTrades) notes.push('Incomplete close series. Only dated closes are included.')
  return { name: report.source.title, rows, capital: Math.round(report.source.initialBalance * 100), notes }
}

async function journal(scope: Scope, plans: Catalog['plans'], zone: ChartTimezone, signal: AbortSignal): Promise<Sample> {
  const { cohort } = scope, notes: string[] = []
  const batches = await loadBatches(cohort.sessions, cohort.pins, signal)
  signal.throwIfAborted()
  if (batches.some(b => b.changed)) notes.push('Dataset or cost pins differ or could not be verified.')
  if (batches.some(b => b.rewound.length || b.session.rewound)) notes.push('Rewinds excluded.')
  if (batches.some(b => b.session.status !== 'stopped')) notes.push('Open sessions may change.')
  const all = sourceRows(cohort, batches, plans)
  const points = await contextsFor(all, signal).catch(() => {
    signal.throwIfAborted()
    notes.push('Market history unavailable. Using only recorded pre-entry context.')
    return undefined
  })
  const context = (t: typeof all[number]) => {
    const c = points?.get(keyOf(t)) ?? t.plan?.context ?? t.context
    if (c && c.symbol === t.symbol && c.at <= t.entryTs && (c.values.barEnd ?? c.at) <= c.at) return c
  }
  const matched = lockedRows(all, cohort.study, context)
  if (cohort.study?.condition) notes.push('Locked filter: ' + matched.length + ' of ' + all.length + ' closes.')
  const time = clock(zone)
  const rows: Close[] = matched.map(t => {
    const tick = t.fillTickValueCents, label = context(t)?.labels.volatility
    if (!Number.isSafeInteger(t.realizedCents) || t.entryTs > t.exitTs || t.entryTs <= 0) throw new Error('Invalid journal close.')
    return { id: t.id, at: t.exitTs, date: time.date(t.exitTs), cents: t.realizedCents, r: t.rMultiple,
      entryHour: time.hour(t.entryTs), entryDay: new Date(time.date(t.entryTs)).getUTCDay(), symbol: t.symbol,
      ticks: tick && tick > 0 && t.qty > 0 ? t.realizedCents / (tick * t.qty) : undefined,
      mae: Math.abs(t.maeTicks), mfe: t.mfeTicks, setup: t.plan?.setup,
      regime: label && label !== 'Unavailable' ? label : undefined }
  })
  const capital = cohort.sessions.reduce((sum, s) => sum + (s.initialBalanceCents ?? 0), 0)
  return { rows, name: scope.name, notes, capital: cohort.sessions.every(s => (s.initialBalanceCents ?? 0) > 0) ? capital : 0 }
}

export async function readSample(scope: Scope, current: AnalyticsPerformance, plans: Catalog['plans'], zone: ChartTimezone, signal: AbortSignal) {
  if (!scope.report) return journal(scope, plans, zone, signal)
  const report = scope.key === sourceKey(current.source) ? current : await fetchAnalyticsPerformance(
    scope.report.type, scope.report.id, 0, chartTimezoneQueryValue(zone), signal)
  if (sourceKey(report.source) !== scope.key) throw new Error('Report source changed.')
  const fallback = reportSample(report, zone)
  try {
    const enriched = await journal(scope, plans, zone, signal)
    const byId = new Map(enriched.rows.map(row => [row.id, row]))
    if (byId.size !== fallback.rows.length || byId.size !== enriched.rows.length) throw new Error('Stale journal.')
    const rows = fallback.rows.map(p => {
      const row = byId.get(p.id)
      if (!row || row.at !== p.at || row.cents !== p.cents || row.r !== p.r) throw new Error('Stale journal.')
      return row
    })
    return { ...enriched, rows, capital: fallback.capital, notes: [...fallback.notes, ...enriched.notes] }
  } catch {
    signal.throwIfAborted()
    return { ...fallback, notes: [...fallback.notes, 'Journal unavailable or changed. Showing report closes only.'] }
  }
}
