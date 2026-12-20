import { z } from 'zod'
import type { Row } from './metrics'
import type { Assignment, Batch, Catalog, Experiment, Opportunity, Phase } from './records'
import { fetchApi } from '../api/client'
import { journalKey as keyOf } from './journal-query'

import { marketSchema, type MarketContext } from './market-data'
export type { MarketContext } from './market-data'
export interface LabProps {
  rows: Row[]
  all: Row[]
  plans: Opportunity[]
  batches: Batch[]
  phase: Phase
  study?: Experiment
  catalog: Catalog
  pins: Assignment[]
  refresh: (id: string, phase?: Phase) => void
  inspect: (row: Row) => void
  onFilterSaved?: (record: Extract<import('./records').ResearchRecord,{type:'filter'}>) => void
  contexts: Map<string, MarketContext>
}

export async function contextsFor(rows: Row[], signal: AbortSignal) {
  const contexts = new Map<string, MarketContext>()
  const missing = new Map<string, { symbol: string; at: number; keys: string[] }>()
  for (const row of rows) {
    const key = keyOf(row)
    const saved = row.plan?.context ?? row.context
    if (saved && saved.symbol === row.symbol && saved.at <= row.entryTs) {
      contexts.set(key, saved)
      continue
    }
    const id = row.symbol + ':' + row.entryTs
    const point = missing.get(id)
    if (point) point.keys.push(key)
    else missing.set(id, {symbol: row.symbol, at: row.entryTs, keys: [key]})
  }
  const points = [...missing.values()]
  for (let offset = 0; offset < points.length; offset += 128) {
    const chunk = points.slice(offset, offset + 128)
    const response = await fetchApi('/api/v1/market-context', {method:'POST', signal,
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(chunk.map(({ symbol, at }) => ({ symbol, at })))})
    const values = z.array(marketSchema).length(chunk.length).parse(await response.json())
    values.forEach((value, i) => {
      const point = chunk[i]
      if (point.at !== value.at || point.symbol !== value.symbol) throw new Error('Market snapshot key mismatch')
      for (const key of point.keys) contexts.set(key, value)
    })
  }
  return contexts
}
