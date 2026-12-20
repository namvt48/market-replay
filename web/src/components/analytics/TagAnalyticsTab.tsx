import { ArrowLeft, Tag } from 'lucide-react'
import { useCallback, useMemo, type ReactElement } from 'react'
import { runReport } from './report-client'
import { summarizeTags, type TagRow } from './report-tags'
import { useAnalyticsResource } from './use-analytics-resource'
import type { AnalyticsSourceType } from '../../api/analytics'
import { useReviewStore } from '../../store/review-store'
import { reviewTagBadge } from '../review/tag-colors'
import { EvidenceButton, Measure, resultTone, signedDollars, type TradeGroup } from './TradeEvidence'
import { DecisionSectionTitle } from './DecisionIntelligenceUi'

function byTag(row: TagRow): TradeGroup {
  return { expected: row.trades, match: point => row.ids.has(point.id) }
}

export function TagAnalyticsTab({ sourceType, sourceId, verifyJournal = false, thresholdCents = 0 }: { sourceType: AnalyticsSourceType; sourceId: string; verifyJournal?: boolean; thresholdCents?: number }): ReactElement {
  const groups = useReviewStore((state) => state.tagGroups)
  const entries = useReviewStore((state) => state.documents)
  const input = useMemo(() => {
    const documents = []
    const prefix = sourceType + ':' + sourceId + ':'
    for (const key in entries) {
      if (!key.startsWith(prefix)) continue
      const { trade, tagAssignments, grade } = entries[key]
      if (trade.sourceType !== sourceType || trade.sourceId !== sourceId || (!grade && !Object.keys(tagAssignments).length)) continue
      documents.push({ trade, tagAssignments, grade })
    }
    return { groups, documents, thresholdCents, sourceId: verifyJournal ? sourceId : undefined }
  }, [entries, groups, sourceId, sourceType, thresholdCents, verifyJournal])
  const background = input.documents.length > 0 && (verifyJournal || input.documents.length > 512)
  const load = useCallback((signal: AbortSignal) => runReport('tags', input, signal), [input])
  const journal = useAnalyticsResource(background, load)
  const report = useMemo(() => background ? journal.status === 'success' ? journal.data : null : summarizeTags(input), [background, journal, input])
  if (!report) return journal.status === 'error' ? <button className="secondary-button" onClick={journal.retry}>Trade history unavailable · Retry</button> : <p role="status">Checking trade history…</p>
  const { rows, tagged, profit, gradeRows } = report
  const taggedTrades = tagged.size
  const groupedRows = groups.map(group => ({ group, rows: rows.filter(row => row.groupId === group.id) })).filter(item => item.rows.length)
  const totalAssignments = rows.reduce((sum, row) => sum + row.trades, 0)
  const assignedRows = rows.filter((row) => row.trades > 0)
  const profitableTags = assignedRows.filter((row) => row.pnlCents > 0).length
  const best = assignedRows.toSorted((a, b) => b.pnlCents - a.pnlCents)[0]

  if (taggedTrades === 0 && !gradeRows.length) return (
    <section className="grid min-h-80 place-items-center rounded-panel border border-line bg-surface-1 px-6 text-center">
      <div className="max-w-md"><span className="mx-auto grid size-12 place-items-center rounded-panel border border-line bg-surface-1 text-active-bright"><Tag size={21} /></span><h2 className="mt-4 text-ui-section font-semibold text-ink">No tagged trades yet</h2><p className="mt-2 text-ui-body leading-6 text-muted">Open Trade Review, create a tag group, and label trades from this source. Tag performance will appear here from those real assignments.</p><a href="/" className="secondary-button mt-5"><ArrowLeft size={15} />Back to chart</a></div>
    </section>
  )

  const tables = gradeRows.length ? [{ group: { id: 'review-grade', name: 'Trade grade' }, rows: gradeRows }, ...groupedRows] : groupedRows
  return <div className="space-y-5">
    <section>
      <DecisionSectionTitle info="Win rate = wins above the threshold ÷ tagged closes. Average R includes only recorded risk multiples. Net P&L is in USD. A trade can have several tags.">Performance by tag</DecisionSectionTitle>
      <div className="analytics-stats">
        <Measure label="Tagged trades" value={String(taggedTrades)} detail="Unique closed trades" group={{ expected: tagged.size, match: p => tagged.has(p.id) }} help="Number of unique closes with an assignment in this source." />
        <Measure label="Tag assignments" value={String(totalAssignments)} detail={assignedRows.length + ' tags represented'} group={{ expected: tagged.size, match: p => tagged.has(p.id) }} help="Total trade–tag pairs. Select to review the unique trades." />
        <Measure label="Profitable tags" value={String(profitableTags)} detail={'Of ' + assignedRows.length + ' assigned tags'} group={{ expected: profit.size, match: p => profit.has(p.id) }} help="Tags with positive net USD P&L. Select for all contributing trades, including losses." />
        <div className="min-w-0 p-3"><p className="text-ui-table text-muted">Best net tag</p>
          {best ? <><EvidenceButton label={best.tagName} group={byTag(best)} className="max-w-full truncate text-ui-section font-semibold">{best.tagName}</EvidenceButton>
            <p className={'font-mono text-ui-table ' + resultTone(best.pnlCents)}>{signedDollars.format(best.pnlCents / 100)}</p></> : '—'}
        </div>
      </div>
    </section>
    <section aria-labelledby="tag-group-performance-heading">
      <h3 id="tag-group-performance-heading" className="mb-3 text-ui-section font-semibold">Performance by tag group</h3>
      <div className="analytics-sources">
        {tables.map(({ group, rows: groupRows }) => <section key={group.id} className="min-w-0 overflow-hidden rounded-panel border border-line bg-surface-1">
          <h4 className="border-b border-line px-4 py-3 text-ui-title font-semibold [overflow-wrap:anywhere]">{group.name}</h4>
          <div className="overflow-x-auto"><table className="analytics-table" aria-label={group.name + ' tag performance'}>
            <thead><tr><th>Tag</th><th>Trades</th><th>Win rate</th><th>Average R</th><th>Net P&amp;L</th></tr></thead>
            <tbody>{groupRows.map(row => {
              const averageR = row.rCount ? row.rSum / row.rCount : null
              const winRate = row.trades ? (row.wins / row.trades * 100).toFixed(1) + '%' : '—'
              const selection = byTag(row)
              return <tr key={row.tagId}>
                <th scope="row"><EvidenceButton label={group.name + ' · ' + row.tagName} group={selection} className={'inline-block rounded-control px-2 py-1 text-ui-table ' + reviewTagBadge(row.color)}>{row.tagName}</EvidenceButton></th>
                <td><EvidenceButton label={row.tagName + ' closes'} group={selection}>{row.trades}</EvidenceButton></td>
                <td><EvidenceButton label={row.tagName + ' winners'} group={{ expected: row.wins, match: p => row.ids.has(p.id) && p.cents > thresholdCents }}>{winRate}</EvidenceButton></td>
                <td>{averageR === null ? '—' : <EvidenceButton label={row.tagName + ' realized R'} group={{ match: p => row.ids.has(p.id) && p.rr !== null, expected: row.rCount }}>{averageR.toFixed(2)}R</EvidenceButton>}</td>
                <td>{row.trades ? <EvidenceButton label={row.tagName + ' net P&L'} group={selection} className={resultTone(row.pnlCents)}>{signedDollars.format(row.pnlCents / 100)}</EvidenceButton> : '—'}</td>
              </tr>
            })}</tbody>
          </table></div>
        </section>)}
      </div>
    </section>
  </div>
}
