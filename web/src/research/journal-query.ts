import { reviewDocumentKey, type ReviewSourceType } from '../review/types'
import type { ReviewDocument, ReviewTagGroup } from '../store/review-store'
import type { Row, WindowStats } from './metrics'
import type { Batch, Experiment, HistoryTrade, Opportunity, Phase } from './records'
import type { MarketContext } from './market-data'

export const journalType = (row: Row): ReviewSourceType => row.kind === 'eval' ? 'evaluation' : row.kind === 'live' ? 'live' : 'session'
export const journalKey = (row: Row) => reviewDocumentKey(journalType(row), row.sessionId, row.id)
export type Criteria = Record<string, string>
export type SearchDoc = Pick<ReviewDocument, 'grade' | 'note' | 'tagAssignments'>
export type JournalMessage =
  | { type: 'session'; session: Batch['session'] }
  | { type: 'trades' | 'rewound'; entries: HistoryTrade[] }
  | { type: 'plans'; entries: Opportunity[] }
  | { type: 'build'; phase: Phase; prior: boolean }
  | { type: 'resetPoints' }
  | { type: 'points'; entries: [string, MarketContext][] }
  | { type: 'cohort'; condition: Experiment['condition'] }
  | { type: 'reviews'; groups: ReviewTagGroup[] }
  | { type: 'documents'; entries: [string, SearchDoc][] }
  | { type: 'filter'; criteria: Criteria; id: number }
export type JournalReply =
  | { type: 'rows'; entries: Row[] }
  | { type: 'ready'; symbols: string[] }
  | { type: 'result'; id: number; baseline: WindowStats; result: WindowStats; cohort?: Uint32Array; selected?: Uint32Array }
  | { type: 'error'; error: string }

export function predicate(criteria: Criteria, docs: Map<string, SearchDoc>, tags: Map<string, string>, search: string[]) {
  const { side, grade, from, through, symbol, outcome, minR, maxR, hour, weekday } = criteria
  const query = criteria.query?.toLowerCase()
  const titles = new Map<string, { text: string; matches: boolean }>()
  const start = from ? Date.parse(from) / 1000 : -Infinity
  const end = through ? Date.parse(through) / 1000 + 86400 : Infinity
  return (t: Row, index: number) => {
    if (symbol && t.symbol !== symbol || side && t.side !== side || t.entryTs < start || t.entryTs >= end) return false
    if (hour && Math.floor(t.entryTs / 3600) % 24 !== Number(hour) || weekday && new Date(t.entryTs * 1000).getUTCDay() !== Number(weekday)) return false
    if (minR && (t.rMultiple === null || t.rMultiple < Number(minR)) || maxR && (t.rMultiple === null || t.rMultiple > Number(maxR))) return false
    if (outcome && outcome !== (t.realizedCents > 0 ? 'Win' : t.realizedCents < 0 ? 'Loss' : 'Breakeven')) return false
    if (!grade && !query) return true
    const doc = t.rewoundAt ? undefined : docs.get(journalKey(t))
    if (grade && (doc?.grade ?? 'Ungraded') !== grade) return false
    if (!query) return true
    let title = titles.get(t.title)
    if (!title) {
      const text = t.title.toLowerCase()
      title = { text, matches: text.includes(query) }
      titles.set(t.title, title)
    }
    if (title.matches) return true
    if (search[index] === undefined) {
      if (!doc && !t.plan) search[index] = '  ' + t.exitReason.toLowerCase() + ' '
      else {
        const labels = doc ? Object.values(doc.tagAssignments).flat().map(id => tags.get(id)) : []
        search[index] = [t.plan?.setup, t.plan?.thesis, t.exitReason, doc?.note, ...labels].join(' ').toLowerCase()
      }
    }
    return query.includes(' ') ? (title.text + ' ' + search[index]).includes(query) : search[index].includes(query)
  }
}
