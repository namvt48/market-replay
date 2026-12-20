import { savedFill, tapeKey } from './policy-data'
import { fetchSymbols } from '../api/client'
import { reviewFeed, type FeedRanges } from './review-feed'
import { levels, neighborhoods, pairedPath, type GridInput, type GridResult, type Levels } from './robustness-core'
import type { Batch, HistoryTrade } from './records'
import type { Bar1m } from '../fill-engine/types'

interface Group { batch: Batch; indices: number[]; symbol: string }
const position = (r: HistoryTrade) => JSON.stringify([r.sessionId,r.symbol,r.side,r.entryTs])

function groups({ rows,batches,phase }: GridInput) {
  const selected = new Map(rows.map((r,i) => [JSON.stringify([r.sessionId,r.id]),i]))
  const result = new Map<string,Group>()
  for (const batch of batches) {
    const { session:s } = batch
    if (batch.changed || s.kind !== 'replay' || s.sealed || s.deletedAt || s.status === 'active' ||
      s.studyPhase && s.studyPhase !== phase) throw Error('Restricted or changed sample. Refresh Strategy Lab.')
    const entries = new Map<string,number>()
    for (const t of batch.trades) {
      const i = selected.get(JSON.stringify([s.id,t.id])), key = position(t)
      if (i == null || t.sessionId !== s.id || t.rewoundAt || t.entryTs < s.startTs || t.exitTs > s.cursorTs ||
        t.entryTs > t.exitTs || rows[i].phase !== phase || rows[i].rewoundAt || position(rows[i]) !== key) entries.set(key,-1)
      else if (!entries.has(key)) entries.set(key,i)
    }
    for (const i of entries.values()) {
      if (i < 0) continue
      const { symbol } = rows[i], key = tapeKey(s.id,symbol)
      const group = result.get(key)
      if (group) group.indices.push(i)
      else result.set(key,{ batch,symbol,indices:[i] })
    }
  }
  return result
}

async function readGroup(input: GridInput, group: Group, ranges: FeedRanges, axes: Levels[], result: GridResult) {
  const { rows, grid } = input, { batch, symbol, indices } = group, { session } = batch
  const pin = input.pins.find(p => p.sessionId === session.id), state = savedFill(batch,symbol), cost = state?.config
  if (!cost || pin && (!pin.cost || pin.phase !== input.phase || pin.dataset === 'external' ||
      pin.cost.symbol !== symbol || pin.cost.tickValueCents !== cost.tickValueCents ||
      pin.cost.commissionPerSideCents !== cost.commissionPerSideCents || pin.cost.slippageTicks !== cost.slippageTicks)) {
    throw Error('Missing or mismatched costs or pin.')
  }
  const primary = symbol === session.symbol && savedFill({ ...batch, session:{ ...session, config:{fill:session.config?.fill} } },symbol)
  if (cost.executionModel || pin?.cost?.executionModel || primary && primary.config.executionModel) {
    throw Error('Dynamic execution excluded. Static brackets cannot reproduce delays or variable costs.')
  }
  const { step, through, feed, verify } = reviewFeed(ranges,session,symbol,pin)
  const bars: Bar1m[] = []
  const order = indices.filter(i => rows[i].entryTs !== state.position?.entryTs).sort((a,b) => rows[a].entryTs - rows[b].entryTs)
  let last = 0
  for (const i of order) {
    const t = rows[i].entryTs
    if (!Number.isSafeInteger(t) || t % step) continue
    const end = Math.min(through,t + step + grid.minutes * 60)
    for (let start = Math.max(last+step,t); start <= end; start += step*20000) {
      last = Math.min(start + step*19999,end)
      const page = await feed.read(start,last)
      for (let j = 0; j < page.count; j++) bars.push(page.at(j)!)
      if (bars.length > 2000000) throw Error('Choose a shorter sample or holding period.')
    }
  }
  await verify()
  const counts = new Map<string,number>()
  let offset = 0
  for (const i of order) {
    while (offset < bars.length && bars[offset].ts < rows[i].entryTs) offset++
    const path = pairedPath(bars,offset,through,step,rows[i],cost,grid,axes,i)
    if (typeof path === 'string') counts.set(path,(counts.get(path) ?? 0)+1)
    else result.paths.push(path)
  }
  const label = (session.name || session.id) + ' · ' + symbol
  result.feeds.push(label + ' · ' + step + 's · ' + cost.tickValueCents + '¢/t · ' + cost.commissionPerSideCents + '¢/side · ' + cost.slippageTicks + 't')
  for (const [key,count] of counts) result.issues.push(label + ' · ' + key + ': ' + count)
}

async function explore(input: GridInput): Promise<GridResult> {
  if (input.phase === 'Holdout' || input.pins.some(p => p.phase !== input.phase)) throw Error('Use a single non-holdout phase.')
  const axes = levels(input.grid), grouped = groups(input)
  const result: GridResult = { paths:[], cells:[], issues:[], feeds:[], omitted:input.rows.length }
  if (input.rows.length * axes.length > 500000) throw Error('Choose a smaller grid or fewer trades.')
  const metadata = await fetchSymbols()
  const ranges: FeedRanges = new Map()
  for (const m of metadata) {
    const native: Record<string,{ from:number; to:number }> = {}
    if (m.ranges['5s']) native['5s'] = m.ranges['5s']
    if (m.ranges['1m']) native['1m'] = m.ranges['1m']
    ranges.set(m.symbol,native)
  }
  const usd = new Set(metadata.filter(m => m.currency === 'USD').map(m => m.symbol))
  for (const group of grouped.values()) {
    if (!usd.has(group.symbol)) { result.issues.push(group.symbol + ': Local USD instruments only.'); continue }
    const before = result.paths.length
    try { await readGroup(input,group,ranges,axes,result) }
    catch (err) {
      result.paths.length = before
      result.issues.push((group.batch.session.name || group.batch.session.id) + ' · ' + group.symbol + ': ' + String(err))
    }
  }
  result.omitted -= result.paths.length
  result.paths.sort((a,b) => a.at-b.at)
  result.cells = neighborhoods(result.paths,axes,input.grid,input.rows)
  return result
}

self.onmessage = async ({ data }: MessageEvent<GridInput>) => {
  try { self.postMessage({ value:await explore(data) }) }
  catch (error) { self.postMessage({ error:String(error) }) }
}
