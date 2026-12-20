import type { ReviewDocument, ReviewTagColor, ReviewTagGroup } from '../../store/review-store'
import type { ClosedTrade } from '../../api/types'

export interface TagRow {
  groupId: string
  groupName: string
  tagId: string
  tagName: string
  color: ReviewTagColor
  trades: number
  wins: number
  pnlCents: number
  ids: Set<string>
  rSum: number
  rCount: number
}

export interface TagInput {
  groups: ReviewTagGroup[]
  documents: Pick<ReviewDocument, 'grade' | 'trade' | 'tagAssignments'>[]
  thresholdCents: number
  sourceId?: string
}
function tagRow(groupId: string, groupName: string, tagId: string, tagName: string, color: ReviewTagColor): TagRow {
  return { groupId, groupName, tagId, tagName, color, trades: 0, wins: 0, pnlCents: 0, ids: new Set(), rSum: 0, rCount: 0 }
}
function addResult(row: TagRow, trade: Pick<ClosedTrade, 'id' | 'realizedCents' | 'rMultiple'>, thresholdCents: number) {
  if (row.ids.has(trade.id)) return
  row.ids.add(trade.id)
  row.trades++
  if (trade.realizedCents > thresholdCents) row.wins++
  row.pnlCents += trade.realizedCents
  if (trade.rMultiple !== null) { row.rSum += trade.rMultiple; row.rCount++ }
}

export function summarizeTags({ documents, groups, thresholdCents }: TagInput, trades?: ClosedTrade[]) {
  const active = trades && new Map(trades.map(trade => [trade.id, trade]))
  const grades = new Map<string, TagRow>()
  const byTag = new Map<string, TagRow>()
  const tagged = new Set<string>(), profit = new Set<string>()
  for (const group of groups) for (const tag of group.tags) {
    byTag.set(group.id + ':' + tag.id, tagRow(group.id, group.name, tag.id, tag.name, tag.color))
  }
  for (const document of documents) {
    const trade = active ? active.get(document.trade.id) : document.trade
    if (!trade) continue
    const grade = document.grade
    if (grade) {
      const row = grades.get(grade) ?? tagRow('grade', 'Trade grade', grade, grade, 'blue')
      addResult(row, trade, thresholdCents)
      grades.set(grade, row)
    }
    for (const [groupId, assignment] of Object.entries(document.tagAssignments)) {
      for (const id of Array.isArray(assignment) ? assignment : [assignment]) {
        const row = byTag.get(groupId + ':' + id)
        if (row) { addResult(row, trade, thresholdCents); tagged.add(trade.id) }
      }
    }
  }
  const gradeRows = [...grades.values()].sort((a, b) => a.tagName.localeCompare(b.tagName))
  const rows = [...byTag.values()].sort((a, b) => b.trades - a.trades || b.pnlCents - a.pnlCents)
  for (const row of rows) if (row.pnlCents > 0) for (const id of row.ids) profit.add(id)
  return { rows, gradeRows, tagged, profit }
}
