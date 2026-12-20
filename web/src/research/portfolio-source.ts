import { comparisonSources, lockedRows, sourceRows, type ComparisonSource } from './comparison-data'
import { savedFill } from './policy-data'
import { loadBatches, type Batch, type Catalog, type Phase } from './records'
import { journalKey as keyOf } from './journal-query'
import { fetchSymbols } from '../api/client'
import { contextsFor } from './workbench'
import type { PortfolioInput, Sleeve } from './portfolio-core'
import type { Row } from './metrics'

export interface Option { name: string; key: string; source: ComparisonSource; capital: number }
export interface Selection { option: Option; allocation: number }
export interface Run { selected: Selection[]; extra: number; window: number; shock: number }
export interface PortfolioJob { run: Run; plans: Catalog['plans'] }

function eligible({ sessions, pins, phase }: ComparisonSource, sealed: ReadonlySet<string>) {
  const capital = sessions[0]?.initialBalanceCents
  if (!capital || capital <= 0 || !Number.isSafeInteger(capital)) return false
  const end = new Map<string,number>()
  for (const s of sessions.toSorted((a,b) => a.startTs-b.startTs)) {
    if (s.kind !== 'replay' || s.status === 'active' || phase !== 'Discovery' && s.status !== 'stopped' ||
      s.sealed || sealed.has(s.id) || s.rewound || s.deletedAt || s.initialBalanceCents !== capital ||
      !Number.isSafeInteger(s.tradeCount) || s.startTs <= (end.get(s.symbol) ?? 0)) return false
    end.set(s.symbol,s.cursorTs)
  }
  return sessions.some(s => s.tradeCount) && pins.every((p,i) => p.dataset !== 'external' && p.cost?.symbol === sessions[i].symbol &&
    p.startTs === sessions[i].startTs && p.tf === sessions[i].tf)
}

export function options(catalog: Catalog, phase: Phase, sealed: ReadonlySet<string>) {
  if (phase === 'Holdout') return []
  const sources = comparisonSources(catalog,phase,'studies').concat(comparisonSources(catalog,phase,'unassigned'))
  return sources.filter(source => eligible(source,sealed)).map((source): Option => {
    const { study, sessions } = source, first = sessions[0]
    const name = study ? study.strategy + ' / ' + study.version : first.name || first.id
    return { source, key:(study ? 'study:' : 'session:')+source.id, capital:first.initialBalanceCents!, name }
  })
}

function verifyBatch(batch: Batch) {
  const { session:s, trades } = batch
  if (batch.changed || batch.rewound.length || trades.length !== s.tradeCount || trades.some(t => t.rewoundAt ||
      t.sessionId !== s.id || t.entryTs < s.startTs || t.exitTs < t.entryTs || t.exitTs > s.cursorTs)) {
    throw Error('Changed costs, history, revisions or incomplete journal. Refresh Strategy Lab.')
  }
  const states = [s.config?.fill,...Object.values(s.config?.bySymbol ?? {})]
  if (states.some(v => !v || typeof v !== 'object' || !('position' in v) || v.position !== null)) {
    throw Error('Use flat replays. Open or unverifiable positions would hide current exposure.')
  }
  const saved = new Map<string,ReturnType<typeof savedFill>>()
  for (const t of trades) {
    if (!saved.has(t.symbol)) saved.set(t.symbol,savedFill(batch,t.symbol))
    const cost = saved.get(t.symbol)?.config
    if (!cost || (t.fillTickValueCents != null && t.fillTickValueCents !== cost.tickValueCents) ||
      t.feesCents !== 2*t.qty*cost.commissionPerSideCents) throw Error('Mixed or missing execution costs.')
  }
}

async function match(source: ComparisonSource, batches: Batch[], plans: Catalog['plans'], signal: AbortSignal) {
  const rows = sourceRows(source,batches,plans)
  const needsMarket = source.study?.condition?.some(([k]) => k !== 'side' && k !== 'setup')
  const points = needsMarket ? await contextsFor(rows,signal) : undefined
  signal.throwIfAborted()
  const matched = lockedRows(rows,source.study,row => points?.get(keyOf(row)))
  const byPosition = new Map<string,boolean>(), accepted = new Set(matched)
  for (const t of rows) {
    const id = JSON.stringify([t.sessionId,t.entryTs,t.symbol,t.side])
    if (byPosition.has(id) && byPosition.get(id) !== accepted.has(t)) throw Error('Locked condition selects only part of a position.')
    byPosition.set(id,accepted.has(t))
  }
  return { matched, total:rows.length }
}

export async function readPortfolio({ run,plans }: PortfolioJob, signal: AbortSignal) {
  const { selected, window, shock, extra } = run
  const sessions = selected.flatMap(s => s.option.source.sessions), pins = selected.flatMap(s => s.option.source.pins)
  if (selected.length < 2 || selected.length > 12 || sessions.length > 512 ||
      sessions.reduce((count,s) => count+(s.tradeCount ?? 0),0) > 100000) throw Error('Choose 2–12 sleeves, up to 512 sessions and 100,000 closes.')
  if (new Set(sessions.map(s => s.id)).size !== sessions.length || selected.some(s => s.option.source.phase !== selected[0].option.source.phase)) {
    throw Error('Select disjoint journals from one phase.')
  }
  if (sessions.some(s => s.sealed || s.deletedAt || s.kind !== 'replay' || s.status === 'active' || s.rewound ||
      s.studyPhase && s.studyPhase !== selected[0].option.source.phase) || selected[0].option.source.phase === 'Holdout' ||
      pins.some(p => p.phase !== selected[0].option.source.phase)) throw Error('Protected or mismatched portfolio sample.')
  const [batches,metadata] = await Promise.all([loadBatches(sessions,pins,signal),fetchSymbols()])
  const usd = new Set(metadata.filter(m => m.currency === 'USD').map(m => m.symbol))
  signal.throwIfAborted()
  batches.forEach(verifyBatch)
  const sleeves: Sleeve[] = [], ledger: Row[][] = []
  let offset = 0
  for (const { option:{ source,name,capital }, allocation } of selected) {
    const members = batches.slice(offset,offset+source.sessions.length)
    const { matched,total } = await match(source,members,plans,signal)
    if (matched.some(t => !usd.has(t.symbol))) throw Error('Use local USD instruments. No FX conversion is applied.')
    if (!matched.length) throw Error(name + ': No eligible closes.')
    ledger.push(matched)
    sleeves.push({ name,capital,allocation,total,
      sessions:source.sessions.map(({id,startTs,cursorTs}) => ({id,startTs,cursorTs})),
      trades:matched })
    offset += members.length
  }
  const input: PortfolioInput = { sleeves,window,shock,extra }
  return { input,ledger }
}
