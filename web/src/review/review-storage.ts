import { z } from 'zod'
import type { ReviewDocument, ReviewTagGroup } from '../store/review-store'
import { LEGACY_REVIEW_KEY, preferenceStorage, readRemoteLegacyReview, withTimeout } from '../store/preference-sync'
import { reviewDocumentKey } from './types'

export interface ReviewData {
  documents: Record<string, ReviewDocument>
  tagGroups: ReviewTagGroup[]
}

const timestamp = z.number().int().nonnegative()
const id = z.string().min(1)
const screenshot = z.object({
  id, capturedAt: timestamp,
  dataUrl: z.string().regex(/^(?:data:image\/(?:jpeg|png|webp|gif);base64,|\/api\/v1\/images\/[\w-]+$)/),
})
const documentSchema = z.object({
  note: z.string(), grade: z.enum(['A', 'B', 'C', 'F']).optional(), updatedAt: timestamp,
  screenshots: z.array(screenshot), tagAssignments: z.record(id, z.union([id, z.array(id)])),
  trade: z.object({
    id, sourceType: z.enum(['evaluation', 'session', 'live']), sourceId: id,
    symbol: z.string(), side: z.enum(['short', 'long']), exitTs: z.number(),
    realizedCents: z.number(), rMultiple: z.number().nullable(),
  }),
})
const tags = z.array(z.object({
  id, name: z.string(), tags: z.array(z.object({
    id, name: z.string(), color: z.enum(['green', 'blue', 'orange', 'red', 'purple', 'cyan', 'grey']),
  })),
}))
const wire = z.union([
  z.object({ updatedAt: timestamp, document: documentSchema }),
  z.object({ updatedAt: timestamp, tagGroups: tags }),
])
export type ReviewPayload = z.infer<typeof wire>
const row = z.object({ key: id, pending: z.boolean(), value: wire })
export type ReviewRow = z.infer<typeof row>

function validate({ key, value }: ReviewRow): boolean {
  if (!('document' in value)) return key === 'tags'
  const { trade } = value.document
  return key === reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id) && value.updatedAt === value.document.updatedAt
}

export interface ReviewBatch {
  rows: ReviewRow[]
  invalid: Set<string>
}

function decodedRows(input: unknown[]): ReviewBatch {
  const rows: ReviewRow[] = []
  const invalid = new Set<string>()
  for (const raw of input) {
    const parsed = row.safeParse(raw)
    if (parsed.success && validate(parsed.data)) rows.push(parsed.data)
    else if (raw && typeof raw === 'object' && 'key' in raw && typeof raw.key === 'string') invalid.add(raw.key)
    else throw new Error('Unidentified review record.')
  }
  return { rows, invalid }
}

const STORE = 'reviews'
let connection: Promise<IDBDatabase> | undefined

function openCache(): Promise<IDBDatabase> {
  if (connection) return connection
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('market-replay:trade-review:v2', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => { database.close(); connection = undefined }
      database.onclose = () => { connection = undefined }
      resolve(database)
    }
  })
  connection = withTimeout(opening, 1_500, 'Review cache unavailable.').catch((error) => {
    connection = undefined
    throw error
  })
  return connection
}

async function transaction<T>(mode: IDBTransactionMode, issue: (store: IDBObjectStore) => () => T): Promise<T> {
  const database = await openCache()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, mode)
    tx.onabort = () => reject(tx.error ?? new Error('Review cache transaction aborted.'))
    const result = issue(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(result())
  })
}

// The pending bit and its content are a single record; never clear it just
// because a request started. A rekey moves both sides in the same transaction.
export function cacheReviews(entries: ReviewRow[], removed: string[] = []): Promise<void> {
  return transaction('readwrite', (store) => {
    for (const entry of entries) store.put(entry)
    for (const key of removed) store.delete(key)
    return () => undefined
  })
}

export function clearReviewCache(): Promise<void> {
  return transaction('readwrite', (store) => { store.clear(); return () => undefined })
}

async function localRows(): Promise<ReviewBatch> {
  const rows = await transaction<unknown[]>('readonly', (store) => {
    const request = store.getAll()
    return () => request.result
  })
  return decodedRows(rows)
}

async function remoteRows(): Promise<ReviewBatch> {
  const response = await fetch('/api/v1/reviews', { signal: AbortSignal.timeout(1_800), cache: 'no-store' })
  if (!response.ok) throw new Error('Cannot load reviews.')
  const records = z.record(id, z.unknown()).parse(await response.json())
  return decodedRows(Object.entries(records).map(([key, value]) => ({ key, value, pending: false })))
}

export function loadReviews(): Promise<[PromiseSettledResult<ReviewBatch>, PromiseSettledResult<ReviewBatch>]> {
  return Promise.allSettled([localRows(), remoteRows()])
}

function legacyData(raw: string | null) {
  if (!raw) return { documents: [], tagGroups: [], failed: false }
  const { state } = z.object({ state: z.object({ documents: z.record(id, z.unknown()), tagGroups: z.unknown() }) }).parse(JSON.parse(raw))
  const groups = tags.safeParse(state.tagGroups ?? [])
  const documents: ReviewDocument[] = []
  let failed = !groups.success
  for (const item of Object.values(state.documents)) {
    const result = documentSchema.safeParse(item)
    if (!result.success) { failed = true; continue }
    documents.push(result.data)
  }
  return { documents, tagGroups: groups.data ?? [], failed }
}

function unionGroups(local: ReviewTagGroup[], remote: ReviewTagGroup[]): ReviewTagGroup[] {
  const groups = new Map(local.map((group) => [group.id, group]))
  for (const group of remote) {
    const prior = groups.get(group.id)
    if (!prior) groups.set(group.id, group)
    else {
      const known = new Set(prior.tags.map((tag) => tag.id))
      groups.set(group.id, { ...prior, tags: [...prior.tags, ...group.tags.filter((tag) => !known.has(tag.id))] })
    }
  }
  return [...groups.values()]
}

export async function legacyReviews(): Promise<{ rows: ReviewRow[]; failed: boolean }> {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => legacyData(preferenceStorage.getItem(LEGACY_REVIEW_KEY))),
    readRemoteLegacyReview().then(legacyData),
  ])
  const records = new Map<string, ReviewRow>()
  let tagGroups: ReviewTagGroup[] = []
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    tagGroups = unionGroups(tagGroups, result.value.tagGroups)
    for (const document of result.value.documents) {
      const { trade, updatedAt } = document
      const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
      if ((records.get(key)?.value.updatedAt ?? -1) < updatedAt) {
        records.set(key, { key, pending: true, value: { document, updatedAt } })
      }
    }
  }
  if (tagGroups.length) records.set('tags', { key: 'tags', pending: true, value: { tagGroups, updatedAt: 1 } })
  return { rows: [...records.values()], failed: results.some((result) => result.status === 'rejected' || result.value.failed) }
}
