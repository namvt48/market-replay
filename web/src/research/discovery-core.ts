import type { Row } from './metrics'
import type { MarketContext } from './workbench'
import { compare, summarize, type Contrast, type Design, type Sample } from './discovery-stats'

export type Condition = [string, string][]
export interface Finding extends Contrast {
  condition: Condition
  reference: Condition
  sample: Omit<Sample, 'blocks'>
  days: number
}
export interface Search {
  design: Design
  baseline: Sample
  findings: Finding[]
  singles: number
  skipped: number
}
export interface Observation { row: Row; context?: MarketContext }
interface Term {
  pair: [string, string]
  rows: number[]
  days: number
  lastDay: number
}
interface Index { terms: Term[]; observations: Observation[]; byRow: Term[][]; familySize: number }
const trends = ['H1', 'M15', 'M5']

function feature(row: Row, context: MarketContext | undefined, key: string): string | undefined {
  if (key === 'side') return row.side
  if (key === 'setup') return row.plan && row.plan.cursorTs < row.entryTs ? row.plan.setup : undefined
  if (!context || context.symbol !== row.symbol || context.at > row.entryTs) return
  if (key.startsWith('alignment')) {
    const trend = context.labels['trend' + key.slice('alignment'.length)]
    if (trend === 'Range') return 'Range'
    if (trend === 'Uptrend' || trend === 'Downtrend') return (trend === 'Uptrend') === (row.side === 'long') ? 'Aligned' : 'Against'
    return
  }
  const value = context.labels[key]
  if (value && value !== 'Unavailable') return value
}

export function matchesCondition(row: Row, context: MarketContext | undefined, condition: [string, string][]): boolean {
  return condition.every(([key, value]) => feature(row, context, key) === value)
}

// Index observed levels once. Include every distinct-key Cartesian pair in
// the Bonferroni denominator, even empty cells and cells below day support.
export function indexFeatures(observations: Observation[]): Index {
  const keys = new Set(['side', 'setup', ...trends.map(t => 'alignment' + t)])
  for (const { context } of observations) if (context) for (const key of Object.keys(context.labels)) keys.add(key)
  const terms: Term[] = [], byRow = observations.map((): Term[] => [])
  let familySize = 0
  for (const key of keys) {
    if (!key.length || key.length > 100) continue
    const levels = new Map<string, Term>()
    for (let i = 0; i < observations.length; i++) {
      const { row, context } = observations[i]
      const value = feature(row, context, key)
      if (!value || value.length > 100) continue
      let term = levels.get(value)
      if (!term) {
        term = { pair: [key, value], rows: [], days: 0, lastDay: -1 }
        levels.set(value, term)
      }
      term.rows.push(i)
      byRow[i].push(term)
      const day = Math.floor(row.exitTs / 86400)
      if (row.rMultiple !== null && day !== term.lastDay) { term.days++; term.lastDay = day }
    }
    familySize += (1 + terms.length) * levels.size
    for (const term of levels.values()) terms.push(term)
  }
  return { terms, observations, byRow, familySize }
}

export function prepare(rows: Row[], minDays: number, extraCents: number, familySize: number): Search {
  const baseline = summarize(rows, extraCents)
  const days = [...baseline.blocks.keys()]
  const splitDay = days[Math.floor(days.length / 2)] ?? 0
  return { baseline, design: { minDays, extraCents, familySize, splitDay }, findings: [], singles: 0, skipped: 0 }
}

function finding(search: Search, cutoffs: Map<number, number>, sample: Sample, condition: Condition,
  reference: Condition = [], base = search.baseline): Finding {
  const { blocks, ...summary } = sample
  return { condition, reference, sample: summary, days: blocks.size, ...compare(sample, base, search.design, cutoffs) }
}

// Stream one anchor at a time. A pair can never cover more dates than
// either of its constituents. No outcome-based pruning before correction.
export function discover(index: Index, search: Search): Search {
  const { terms, byRow, observations } = index
  const { extraCents, minDays, familySize } = search.design
  const cutoffs = new Map<number, number>(), findings: Finding[] = []
  function score(rows: Row[], condition: Condition): void {
    const sample = summarize(rows, extraCents)
    if (sample.blocks.size < minDays) return
    const result = finding(search, cutoffs, sample, condition)
    if (result.otherDays >= minDays) findings.push(result)
  }
  for (const term of terms) {
    if (term.days < minDays) continue
    const hits: Row[] = []
    const pairs = new Map<Term, Row[]>()
    for (const i of term.rows) {
      const row = observations[i].row
      hits.push(row)
      for (const second of byRow[i]) {
        if (second.days < minDays || second.pair[0] <= term.pair[0]) continue
        const group = pairs.get(second)
        if (group) group.push(row)
        else pairs.set(second, [row])
      }
    }
    score(hits, [term.pair])
    for (const [second, rows] of pairs) if (rows.length >= minDays) score(rows, [term.pair, second.pair])
  }
  findings.sort((a, b) => Number(b.status === 'Discovery candidate') - Number(a.status === 'Discovery candidate')
    || (b.interval?.[0] ?? -Infinity) - (a.interval?.[0] ?? -Infinity) || b.days - a.days)
  return { ...search, findings, singles: terms.length, skipped: familySize - findings.length }
}

export function confluence(index: Index, search: Search, condition: Condition): Search {
  const cutoffs = new Map<number, number>()
  function sample(filter: Condition): Sample {
    const rows: Row[] = []
    for (const { row, context } of index.observations) if (matchesCondition(row, context, filter)) rows.push(row)
    return summarize(rows, search.design.extraCents)
  }
  const intersection = sample(condition)
  const findings = [finding(search, cutoffs, intersection, condition)]
  for (const pair of condition) {
    const single = sample([pair])
    findings.push(finding(search, cutoffs, single, [pair]))
    findings.push(finding(search, cutoffs, intersection, condition, [pair], single))
  }
  return { ...search, findings, singles: condition.length }
}
