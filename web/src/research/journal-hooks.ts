import { useEffect, useMemo, useState } from 'react'
import type { ReviewDocument, ReviewTagGroup } from '../store/review-store'
import type { Criteria, JournalMessage, JournalReply, SearchDoc } from './journal-query'
import { measure, type Row, type WindowStats } from './metrics'
import type { Batch, Experiment, Opportunity, Phase } from './records'
import type { MarketContext } from './market-data'

interface Input { batches: Batch[]; plans: Opportunity[]; phase: Phase; prior: boolean }
interface Source {
  input: Input; rows: Row[]; symbols: string[]; ready: boolean; error?: string; worker?: Worker
}
const empty: Row[] = []
const blank = measure(empty)

interface Order { rows: Row[]; ordered?: Row[]; error?: string }
export function useEntryOrder(rows: Row[], enabled: boolean) {
  const [order, setOrder] = useState<Order>()
  const current = order?.rows === rows
  useEffect(() => {
    if (!enabled || !rows.length || current) return
    let worker: Worker | undefined
    let live = true
    const fail = (error: unknown) => {
      if (live) setOrder({ rows, error: String(error) })
      worker?.terminate()
    }
    async function sort() {
      worker = new Worker(new URL('./journal-order.ts', import.meta.url), { type: 'module', name: 'entry-order' })
      worker.onerror = event => fail(event.message || 'Could not order entries.')
      worker.onmessageerror = () => fail('Could not read entry order.')
      worker.onmessage = ({ data }: MessageEvent<Uint32Array>) => {
        const ordered = new Array<Row>(rows.length)
        for (let i = 0; i < data.length; i++) ordered[i] = rows[data[i]]
        if (live) setOrder({ rows, ordered })
        worker?.terminate()
      }
      let deadline = performance.now() + 5
      for (let i = 0; i < rows.length && live; i += chunk) {
        worker.postMessage(rows.slice(i, i + chunk).map(({ entryTs, symbol, id }) => ({ entryTs, symbol, id })))
        if (performance.now() >= deadline) {
          await new Promise(resolve => setTimeout(resolve, 0))
          deadline = performance.now() + 5
        }
      }
      if (live) worker.postMessage(null)
    }
    void sort().catch(fail)
    return () => { live = false; worker?.terminate() }
  }, [enabled, rows, current])
  if (!enabled || !rows.length) return { ordered: rows, error: undefined }
  return current ? order : { ordered: undefined, error: undefined }
}
const chunk = 1024

// Each clone has a bounded row count. Yield between CPU slices, not after each
// message (background tabs may have their timers throttled).
async function stream(worker: Worker, messages: Iterable<JournalMessage>, signal: AbortSignal) {
  let deadline = performance.now() + 5
  for (const message of messages) {
    if (signal.aborted) return
    worker.postMessage(message)
    if (performance.now() >= deadline) {
      await new Promise(resolve => setTimeout(resolve, 0))
      deadline = performance.now() + 5
    }
  }
}

function* feed({ batches, plans, phase, prior }: Input): Generator<JournalMessage> {
  for (const batch of batches) {
    yield { type: 'session', session: { ...batch.session, config: null } }
    for (const type of ['rewound', 'trades'] as const) {
      if ((type === 'trades' && prior) || (!plans.length && type === 'rewound' && !prior)) continue
      const entries = batch[type]
      for (let i = 0; i < entries.length; i += chunk) yield { type, entries: entries.slice(i, i + chunk) }
    }
  }
  for (let i = 0; i < plans.length; i += chunk) yield { type: 'plans', entries: plans.slice(i, i + chunk) }
  yield { type: 'build', phase, prior }
}

export function useJournalRows(batches: Batch[], plans: Opportunity[], phase: Phase, prior: boolean): Source {
  const input = useMemo(() => ({ batches, plans, phase, prior }), [batches, plans, phase, prior])
  const [state, setState] = useState<Source>()
  useEffect(() => {
    const controller = new AbortController()
    const rows: Row[] = []
    let worker: Worker | undefined
    function fail(error: unknown) {
      if (controller.signal.aborted) return
      setState({ input, ready: false, rows: empty, symbols: [], error: String(error) })
      controller.abort()
      worker?.terminate()
    }
    try {
      worker = new Worker(new URL('./journal-worker.ts', import.meta.url), { type: 'module', name: 'journal' })
      worker.onerror = event => fail(event.message || 'Could not load journal worker.')
      worker.onmessageerror = () => fail('Could not read journal results.')
      worker.onmessage = ({ data }: MessageEvent<JournalReply>) => {
        if (controller.signal.aborted) return
        if (data.type === 'rows') rows.push(...data.entries)
        if (data.type === 'ready') setState({ input, rows, symbols: data.symbols, ready: true, worker })
        if (data.type === 'error') fail(data.error)
      }
      void stream(worker, feed(input), controller.signal).catch(fail)
    } catch (error) { fail(error) }
    return () => { controller.abort(); worker?.terminate() }
  }, [input])
  return state?.input === input ? state : { input, ready: false, rows: empty, symbols: [] }
}

interface ReviewInput { docs: Record<string, ReviewDocument>; groups: ReviewTagGroup[] }
interface Cohort { source: Source; condition?: Experiment['condition']; points?: Map<string, MarketContext> }
interface Request { base: Cohort; reviews?: ReviewInput; criteria: Criteria }
interface Analysis {
  request: Request; cohort: Row[]; selected: Row[]; baseline: WindowStats; result: WindowStats; pending: boolean; error?: string
}

function* prepare(base: Cohort): Generator<JournalMessage> {
  if (base.condition && base.points) {
    yield { type: 'resetPoints' }
    let entries: [string, MarketContext][] = []
    for (const item of base.points) {
      entries.push(item)
      if (entries.length === chunk) { yield { type: 'points', entries }; entries = [] }
    }
    if (entries.length) yield { type: 'points', entries }
  }
  yield { type: 'cohort', condition: base.condition }
}

// Never clone review screenshots or send reviews outside this source.
function* indexReviews(source: Source, { docs, groups }: ReviewInput): Generator<JournalMessage> {
  yield { type: 'reviews', groups }
  if (source.input.prior) return
  let entries: [string, SearchDoc][] = []
  // Resolve sparse reviews by their session and trade ID. Check membership
  // in the worker against its active cohort before using a document.
  const sessions = new Set(source.input.batches.map(batch => batch.session.id))
  for (const key in docs) {
    const doc = docs[key]
    if (!sessions.has(doc.trade.sourceId)) continue
    entries.push([key, { note: doc.note, grade: doc.grade, tagAssignments: doc.tagAssignments }])
    if (entries.length === chunk) {
      yield { type: 'documents', entries }
      entries = []
    }
  }
  if (entries.length) yield { type: 'documents', entries }
}

function pick(rows: Row[], ids?: Uint32Array) {
  if (!ids || ids.length === rows.length) return rows
  const result = new Array<Row>(ids.length)
  for (let i = 0; i < ids.length; i++) result[i] = rows[ids[i]]
  return result
}

class JournalIndex {
  private base?: Cohort
  private reviews?: ReviewInput
  private version = 0
  async query(worker: Worker, request: Request, signal: AbortSignal) {
    const { base, reviews, criteria } = request
    if (this.base !== base) {
      this.base = undefined
      await stream(worker, prepare(base), signal)
      if (signal.aborted) return
      this.base = base
    }
    if (reviews && this.reviews !== reviews) {
      this.reviews = undefined
      await stream(worker, indexReviews(base.source, reviews), signal)
      if (signal.aborted) return
      this.reviews = reviews
    }
    const id = ++this.version
    return new Promise<Analysis>((resolve, reject) => {
      worker.addEventListener('message', ({ data }: MessageEvent<JournalReply>) => {
        if (data.type !== 'result' || data.id !== id) return
        const cohort = pick(base.source.rows, data.cohort)
        resolve({ request, cohort, selected: pick(cohort, data.selected), baseline: data.baseline, result: data.result, pending: false })
      }, { signal })
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      worker.postMessage({ type: 'filter', id, criteria } satisfies JournalMessage)
    })
  }
}

export function useJournalAnalysis(source: Source, criteria: Criteria, docs: Record<string, ReviewDocument>,
  groups: ReviewTagGroup[], condition?: Experiment['condition'], contexts?: Map<string, MarketContext>): Analysis {
  const points = condition ? contexts : undefined
  const base = useMemo(() => ({ source, condition, points }), [source, condition, points])
  const index = useMemo(() => new JournalIndex(), [source.worker])
  const reviewInput = useMemo(() => ({ docs, groups }), [docs, groups])
  const reviews = criteria.query || criteria.grade ? reviewInput : undefined
  const request = useMemo(() => ({ base, criteria, reviews }), [base, criteria, reviews])
  const [state, setState] = useState<Analysis>()
  const loading = useMemo(() => ({ request, cohort: empty, selected: empty, baseline: blank, result: blank, pending: true }), [request])
  useEffect(() => {
    if (!source.worker || (condition && !points)) return
    const controller = new AbortController()
    const { signal } = controller
    void index.query(source.worker, request, signal).then(value => {
      if (value && !signal.aborted) setState(value)
    }, error => {
      if (!signal.aborted) setState({ ...loading, pending: false, error: String(error) })
    })
    return () => controller.abort()
  }, [source.worker, index, condition, points, request, loading])
  return state?.request === request ? state : loading
}
