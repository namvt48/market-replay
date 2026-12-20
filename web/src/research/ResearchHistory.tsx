import { useMemo, useState, type ReactElement } from 'react'
import { z } from 'zod'
import { phases, type Experiment, type Phase, type ResearchRecord } from './records'
import { featureLabel } from './research-format'
import { useAdvanced } from './lab-view'
import { auditKind } from './registry-history'

interface HistoryProps {
  study: Experiment
  phase: Phase
  records: ResearchRecord[]
  runs: ResearchRecord[]
}
interface Event {
  id: string
  at: number
  label: string
  detail: string
}

const search = z.object({
  phase: z.enum(phases), prior: z.boolean().optional(),
  fields: z.record(z.string(), z.string()).optional(),
  scope: z.enum(['selection', 'unfiltered']).optional(),
  familySize: z.number().int().positive().optional(), rows: z.number().int().nonnegative().optional(),
  extraCents: z.number().int().positive().optional(),
})

function describe(raw: string, phase: Phase): Pick<Event, 'label' | 'detail'> {
  let criteria: unknown
  try { criteria = JSON.parse(raw) }
  catch { return { label: 'Recorded search', detail: 'Criteria unavailable' } }
  const parsed = search.safeParse(criteria)
  if (!parsed.success) return { label: 'Recorded search', detail: 'Criteria unavailable' }
  const data = parsed.data
  const scope = data.phase + (data.prior ? ' · rewound' : '')
  if (data.phase !== phase) return { label: 'Recorded search', detail: scope + ' · switch phase for details' }
  if (data.fields) return { label: 'Journal filters', detail: scope + ' · ' + Object.keys(data.fields).map(featureLabel).join(', ') }
  const detail = [scope]
  if (data.rows != null) detail.push(data.rows + ' trades')
  if (data.familySize) detail.push(data.familySize + ' comparisons')
  if (data.extraCents) detail.push('+' + data.extraCents + '¢ per side per contract')
  return { label: data.scope === 'unfiltered' ? 'Edge discovery' : data.scope === 'selection' ? 'Confluence' : 'Recorded search', detail: detail.join(' · ') }
}

function timeline({ records, runs, phase, study }: HistoryProps): Event[] {
  const events: Event[] = [{ id: study.id, at: study.updatedAt, label: 'Version locked', detail: study.strategy + ' / ' + study.version }]
  for (const record of records) {
    if (!('experimentId' in record) || record.experimentId !== study.id) continue
    const entry = { id: record.id, at: record.updatedAt }
    switch (record.type) {
      case 'assignment': events.push({ ...entry, label: 'Session pinned', detail: record.phase }); break
      case 'reveal': events.push({ ...entry, label: 'Holdout revealed', detail: 'Final sample opened' }); break
      case 'result': {
        const kind = auditKind(record.id)
        if (kind === 'monitor') events.push({ ...entry, label: 'Monitor updated', detail: 'Review in Edge decay' })
        else if (kind === 'registry') events.push({ ...entry, label: 'Registry updated', detail: 'Review in Experiment registry' })
        else events.push({ ...entry, label: 'Notebook result saved', detail: 'Review in Research notebook' })
        break
      }
    }
  }
  for (const record of runs) {
    if (record.type !== 'filter' || record.experimentId !== study.id) continue
    events.push({ id: record.id, at: record.updatedAt, ...describe(record.criteria, phase) })
  }
  return events.sort((a,b) => b.at - a.at)
}

function HistoryList(props: HistoryProps): ReactElement {
  const { records, runs, phase, study } = props
  const [advanced] = useAdvanced()
  const [limit, setLimit] = useState(12)
  const events = useMemo(() => timeline({ records, runs, phase, study }), [records, runs, phase, study])
  return <>
    <p>Newest first · UTC. Searches record attempts, not outcomes. Repeated testing can overfit.</p>
    <ol className="lab-events" aria-label="Recorded research events">
      {events.slice(0,limit).map(item => {
        const date = item.at <= 8640000000000000 ? new Date(item.at).toISOString() : ''
        return <li key={item.id}>
          {date ? <time dateTime={date}>{date.slice(0,16).replace('T',' ')}</time> : <span>Time unavailable</span>}
          <strong>{item.label}</strong>
          <span>{item.detail}{advanced && <small> · {item.id}</small>}</span>
        </li>
      })}
    </ol>
    {limit < events.length && <button onClick={() => setLimit(limit + 24)}>Show older events</button>}
  </>
}

export function ResearchHistory(props: HistoryProps): ReactElement {
  const [open, setOpen] = useState(false)
  return <details className="lab-history" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Research history · {props.runs.length} recorded searches</summary>
    {open && <HistoryList {...props} />}
  </details>
}
