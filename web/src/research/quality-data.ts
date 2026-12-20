import type { Entry } from './process-data'
import type { ReviewDocument, ReviewTagGroup } from '../store/review-store'
import { reviewDocumentKey } from '../review/types'

export type RuleSource = 'Full process' | 'Playbook checks'
export function qualityMatrix(entries: Entry[], source: RuleSource) {
  const matrix = new Map<string, Entry[]>()
  let good = 0, bad = 0, wins = 0
  for (const entry of entries) {
    const process = source === 'Full process' ? entry.process : entry.checklist === undefined ? 'Unknown' : entry.checklist === 1 ? 'Good' : 'Bad'
    const net = entry.row.realizedCents
    const label = process + (net > 0 ? ' win' : net < 0 ? ' loss' : ' flat')
    if (process === 'Good') good++
    if (process === 'Bad') bad++
    if (net > 0) wins++
    const list = matrix.get(label)
    if (list) list.push(entry)
    else matrix.set(label, [entry])
  }
  return { matrix, good, bad, wins, score: good+bad ? good/(good+bad) : null }
}

export interface Pair { status: string; cost?: number; planned?: number }
export interface Category {
  id: string; name: string; tag: boolean; indices: number[]; losses: number; net: number
  controls: number; controlLosses: number; paired: number; difference: number; eligible: number; riskUnits: number
}

function categoriesFor(e: Entry, docs: Record<string, ReviewDocument>, tags: Map<string,string>) {
  const assigned = new Set<string>()
  for (const r of e.fills) {
    const doc = docs[reviewDocumentKey('session', r.sessionId, r.id)]
    if (!doc || doc.trade.exitTs !== r.exitTs || doc.trade.symbol !== r.symbol || doc.trade.side !== r.side) continue
    for (const [group, ids] of Object.entries(doc.tagAssignments)) {
      for (const id of Array.isArray(ids) ? ids : [ids]) {
        const key = JSON.stringify([group,id])
        if (tags.has(key)) assigned.add(key)
      }
    }
  }
  return assigned
}

export function library(entries: Entry[], docs: Record<string, ReviewDocument>, groups: ReviewTagGroup[], pairs?: Pair[]) {
  const tags = new Map(groups.flatMap(g => g.tags.map(t => [JSON.stringify([g.id,t.id]), g.name + ' · ' + t.name] as const)))
  const categories = new Map<string, Category>()
  let losses = 0
  function add(id: string, name: string, tag: boolean, i: number, failed: boolean) {
    const { realizedCents, initialRiskCents } = entries[i].row
    const loss = Number(realizedCents < 0)
    let c = categories.get(id)
    if (!c) {
      c = { id, name, tag, indices: [], losses: 0, net: 0, controls: 0, controlLosses: 0, paired: 0, difference: 0, eligible: 0, riskUnits: 0 }
      categories.set(id, c)
    }
    if (!failed) { c.controls++; c.controlLosses += loss; return }
    c.indices.push(i); c.losses += loss; c.net += realizedCents
    const cost = pairs?.[i]?.cost
    if (cost === undefined) return
    c.paired++; c.difference += cost
    if (initialRiskCents && initialRiskCents > 0) { c.eligible++; c.riskUnits += cost / initialRiskCents }
  }
  entries.forEach((entry,i) => {
    losses += Number(entry.row.realizedCents < 0)
    for (const [name, pass] of entry.rules) if (pass !== undefined) add('rule:'+name, name, false, i, !pass)
    for (const id of categoriesFor(entry, docs, tags)) add(id, tags.get(id)!, true, i, true)
  })
  const result = [...categories.values()].filter(c => c.indices.length)
  for (const c of result) if (c.tag) {
    c.controls = entries.length - c.indices.length
    c.controlLosses = losses - c.losses
  }
  return result.sort((a,b) => b.indices.length - a.indices.length || a.name.localeCompare(b.name))
}
