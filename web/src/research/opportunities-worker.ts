import { z } from 'zod'
import { matches, scanFeed, summarize, type CensusInput, type Observation, type Report } from './opportunities-core'

export type Request = { run: CensusInput } | { category: string; offset: number }
export type Reply = { error: string } | { report: Report } | { category: string; offset: number; rows: Observation[] }
const symbols = z.array(z.object({ symbol: z.string(), ranges: z.record(z.string(), z.object({ from: z.number(), to: z.number() })) }))
const events: Observation[] = []
let selected = events
let filter = ''

async function census(input: CensusInput): Promise<Report> {
  const response = await fetch('/api/v1/symbols', { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('Local symbols unavailable')
  const meta = new Map(symbols.parse(await response.json()).map(s => [s.symbol, s.ranges]))
  const coverage = [], errors: string[] = []
  for (const batch of input.batches) {
    const s = batch.session
    const pin = input.pins.find(a => a.sessionId === s.id)
    if (s.kind !== 'replay' || s.sealed || batch.changed || pin && pin.phase !== input.phase ||
        !Number.isSafeInteger(s.startTs) || s.startTs <= 0 || !Number.isSafeInteger(s.cursorTs) ||
        s.cursorTs < s.startTs || s.cursorTs > 0xffffffff) {
      errors.push('Session excluded: non-replay, sealed, invalid bounds or changed pin.')
      continue
    }
    const codes = new Set([s.symbol, ...batch.trades.map(t => t.symbol)])
    for (const plan of input.plans) if (plan.sessionId === s.id) codes.add(plan.symbol)
    if (s.config?.bySymbol && typeof s.config.bySymbol === 'object') for (const code of Object.keys(s.config.bySymbol)) codes.add(code)
    for (const code of codes) {
      try {
        const ranges = meta.get(code)
        const step = ranges?.['5s'] ? 5 : 60
        const range = ranges?.[step === 5 ? '5s' : '1m']
        if (!range || range.from > s.startTs || range.to < s.cursorTs) throw Error('Outside native feed coverage')
        const coarser = s.symbol !== code && step === 60 && meta.get(s.symbol)?.['5s']
        const bounded = coarser ? { ...batch, session: { ...s, cursorTs: Math.floor(s.cursorTs / 60) * 60 - 60 } } : batch
        if (bounded.session.cursorTs < s.startTs) throw Error('No complete peer minute at the replay cursor')
        const result = await scanFeed(input, bounded, code, step, pin)
        for (const event of result.events) events.push(event)
        coverage.push(result.coverage)
      } catch (error) { errors.push((s.name || s.id) + ' · ' + code + ': ' + String(error)) }
    }
  }
  events.sort((a,b) => b.at - a.at)
  return summarize(events, coverage, errors)
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if ('run' in data) { self.postMessage({ report: await census(data.run) }); return }
    const { category, offset } = data
    if (category !== filter) {
      filter = category
      selected = events.filter(e => matches(e, filter))
    }
    self.postMessage({ category, offset, rows: selected.slice(offset, offset + 40) })
  } catch (error) { self.postMessage({ error: String(error) }) }
}
