import { matchesCondition } from './discovery-core'
import { journalKey, predicate, type JournalMessage, type JournalReply, type SearchDoc } from './journal-query'
import { journalRows, measure, type Row, type WindowStats } from './metrics'
import type { Batch, Opportunity } from './records'
import type { MarketContext } from './market-data'

const batches: Batch[] = [], plans: Opportunity[] = []
let rows: Row[] = [], cohort: Row[] = []
let cohortIds: Uint32Array | undefined, baseline: WindowStats | undefined
const contexts = new Map<string, MarketContext>()
const search: string[] = []
const docs = new Map<string, SearchDoc>(), tags = new Map<string, string>()
const send = (message: JournalReply, transfer: Transferable[] = []) => self.postMessage(message, { transfer })

function filter({ criteria, id }: Extract<JournalMessage, { type: 'filter' }>) {
  baseline ??= measure(cohort)
  let result = baseline
  let selected: Uint32Array | undefined
  const stress = Number(criteria.stress ?? 0)
  if (Object.keys(criteria).some(key => key !== 'stress')) {
    const ids = new Uint32Array(cohort.length)
    const matches = predicate(criteria, docs, tags, search)
    let count = 0
    const sample = cohort.filter((row, i) => {
      if (!matches(row, i)) return false
      ids[count++] = i
      return true
    })
    if (count !== cohort.length) selected = ids.subarray(0, count)
    if (selected || stress) result = measure(sample, stress)
  } else if (stress) result = measure(cohort, stress)
  send({ type: 'result', baseline, result, cohort: cohortIds, selected, id }, selected ? [selected.buffer] : [])
}

function receive(m: JournalMessage) {
  switch (m.type) {
    case 'session': batches.push({ session: m.session, trades: [], rewound: [], changed: false }); break
    case 'trades': case 'rewound': batches.at(-1)![m.type].push(...m.entries); break
    case 'plans': plans.push(...m.entries); break
    case 'build': {
      rows = journalRows(batches, plans, m.phase, m.prior)
      batches.length = plans.length = 0
      const symbols = new Set<string>()
      for (const row of rows) symbols.add(row.symbol)
      for (let i = 0; i < rows.length; i += 1024) send({ type: 'rows', entries: rows.slice(i, i + 1024) })
      send({ type: 'ready', symbols: [...symbols] })
      break
    }
    case 'resetPoints': contexts.clear(); break
    case 'points': for (const [key, value] of m.entries) contexts.set(key, value); break
    case 'cohort': {
      const condition = m.condition
      cohort = rows
      baseline = cohortIds = undefined
      search.length = 0
      if (condition) {
        const ids = new Uint32Array(rows.length)
        let count = 0
        cohort = rows.filter((row, i) => {
          if (!matchesCondition(row, contexts.get(journalKey(row)), condition)) return false
          ids[count++] = i
          return true
        })
        cohortIds = ids.subarray(0, count)
      }
      contexts.clear()
      break
    }
    case 'reviews':
      docs.clear(); tags.clear()
      search.length = 0
      for (const group of m.groups) for (const tag of group.tags) tags.set(tag.id, tag.name)
      break
    case 'documents': for (const [key, doc] of m.entries) docs.set(key, doc); break
    case 'filter': filter(m); break
  }
}

self.onmessage = ({ data }: MessageEvent<JournalMessage>) => {
  try { receive(data) }
  catch (error) { send({ type: 'error', error: String(error) }) }
}
