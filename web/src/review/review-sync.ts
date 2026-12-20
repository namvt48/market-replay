import { create } from 'zustand'
import type { PersistStorage } from 'zustand/middleware'
import { loadEvalAccounts, useEvalStore } from '../store/eval-store'
import type { ReviewDocument } from '../store/review-store'
import { linkImage, pendingImage, uploadReviewImage } from './image-sync'
import { cacheReviews, clearReviewCache, legacyReviews, loadReviews, type ReviewData, type ReviewRow } from './review-storage'
import { reviewDocumentKey } from './types'

interface SaveState {
  status: 'Saving' | 'Saved' | 'Local only' | 'Sync failed'
  reason: string
  pending: number
  conflict: string | null
}

export const useReviewSaveState = create<SaveState>(() => ({ status: 'Saving', reason: '', pending: 0, conflict: null }))
const records = new Map<string, ReviewRow>()
const pending = new Set<string>()
const temporary = new Set<string>()
const failed = new Map<string, string>()
const conflicts = new Map<string, ReviewRow>()
const active = new Set<string>()
const ready = new Set<string>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let current: ReviewData = { documents: {}, tagGroups: [] }
let initial: ReturnType<typeof loadReviews> | undefined
let loading = false
let connected = false
let localError = false
let importError = false
let writes = 0
let apply: (state: ReviewData) => void
let rehydrate: (() => void | Promise<void>) | undefined

export function prepareReviewHydration(): void {
  initial ??= loadReviews()
}

function publish(): void {
  const count = pending.size
  const conflict = conflicts.keys().next().value ?? null
  const reason = localError ? 'Browser storage failed. Keep this tab open and retry.'
    : conflict ? 'A different version exists on the server. Choose which one to keep.'
    : failed.values().next().value ?? (importError ? 'Could not read all legacy reviews.'
    : !connected && !loading ? 'Cannot reach the review service.' : '')
  const busy = loading || writes > 0 || count > temporary.size
  const status = reason ? 'Sync failed' : busy ? 'Saving' : temporary.size ? 'Local only' : 'Saved'
  const message = status === 'Local only' ? 'Save the replay or connect the evaluation to sync these reviews.' : reason
  const previous = useReviewSaveState.getState()
  if (previous.status !== status || previous.pending !== count || previous.reason !== message || previous.conflict !== conflict) {
    useReviewSaveState.setState({ status, pending: count, reason: message, conflict })
  }
}

function persistRows(rows: ReviewRow[], removed: string[] = []): Promise<void> {
  if (!rows.length && !removed.length) return Promise.resolve()
  writes++
  publish()
  return cacheReviews(rows, removed).catch(() => { localError = true }).finally(() => { writes--; publish() })
}

function replace(entry: ReviewRow): void {
  const { key, value } = entry
  records.set(key, entry)
  if (entry.pending) pending.add(key)
  else pending.delete(key)
  if (entry.pending && 'document' in value && isTemporary(value.document)) temporary.add(key)
  else temporary.delete(key)
}

function isTemporary({ trade }: ReviewDocument): boolean {
  if (trade.sourceType === 'session') return trade.sourceId === 'quick-replay'
  if (trade.sourceType !== 'evaluation') return false
  return trade.sourceId === useEvalStore.getState().accountId || trade.sourceId.startsWith('eval-')
}

function schedule(key: string, delay = 300): void {
  clearTimeout(timers.get(key))
  timers.delete(key)
  ready.delete(key)
  if (!connected || !pending.has(key) || temporary.has(key) || conflicts.has(key) || failed.has(key)) return
  if (!delay) { ready.add(key); return }
  timers.set(key, setTimeout(() => {
    timers.delete(key)
    ready.add(key)
    drain()
  }, delay))
}

// Serialize a single key, but let unrelated documents save while a chart
// uploads. Acknowledgements only clear the exact version that was sent.
function drain(): void {
  if (loading || !connected) return
  for (const key of ready) {
    if (active.size >= 3) break
    if (active.has(key)) continue
    ready.delete(key)
    const entry = records.get(key)
    if (!entry?.pending || conflicts.has(key) || failed.has(key) || temporary.has(key)) continue
    active.add(key)
    void sync(entry).finally(() => {
      active.delete(key)
      publish()
      drain()
    })
  }
}

function applyRecord(entry: ReviewRow): void {
  replace(entry)
  const { key, value } = entry
  current = 'document' in value
    ? { ...current, documents: { ...current.documents, [key]: value.document } }
    : { ...current, tagGroups: value.tagGroups }
  apply(current)
}

async function sync(entry: ReviewRow): Promise<void> {
  const { key, value } = entry
  const image = 'document' in value && pendingImage(value.document)
  try {
    if (image && 'document' in value) {
      const url = await uploadReviewImage(value.document.trade.sourceId, image)
      const latest = records.get(key)
      if (!latest?.pending || !('document' in latest.value)) return
      const document = linkImage(latest.value.document, image, url)
      const linked = { ...latest, value: { ...latest.value, document } }
      applyRecord(linked)
      await persistRows([linked])
      if (records.get(key) === linked) schedule(key, 0)
      return
    }
    const body = JSON.stringify(value)
    if (/data:image\/[^;,]+;base64,/i.test(body)) {
      failed.set(key, 'Unsupported image. Use PNG, JPEG, WebP or GIF.')
      return
    }
    const response = await fetch('/api/v1/reviews/' + encodeURIComponent(key), {
      method: 'PUT', body, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    })
    if (records.get(key) !== entry) return
    if (response.status !== 204) {
      failed.set(key, response.status === 409 ? 'Newer server review. Retry to compare.' : 'Review save failed (HTTP ' + response.status + ').')
      return
    }
    const saved = { ...entry, pending: false }
    replace(saved)
    await persistRows([saved])
  } catch {
    if (records.get(key) !== entry) return
    failed.set(key, image ? 'Image upload failed. Check the session and 10 MiB limit.' : 'The review service did not respond.')
  }
}

function localChange(key: string, document?: ReviewDocument): ReviewRow {
  const previous = records.get(key)?.value.updatedAt ?? 0
  const updatedAt = Math.max(Date.now(), previous + 1, document?.updatedAt ?? 0)
  const value = document ? { document: { ...document, updatedAt }, updatedAt } : { tagGroups: current.tagGroups, updatedAt }
  const entry = { key, pending: true, value }
  replace(entry)
  failed.delete(key)
  schedule(key)
  return entry
}

function save(state: ReviewData): void {
  const previous = current
  current = state
  const changed: ReviewRow[] = []
  const removed: string[] = []
  if (previous.tagGroups !== state.tagGroups) changed.push(localChange('tags'))
  if (previous.documents !== state.documents) {
    for (const key in state.documents) {
      if (state.documents[key] !== previous.documents[key]) changed.push(localChange(key, state.documents[key]))
    }
    // Only a local, not-yet-bound session can be rekeyed.
    for (const key of temporary) {
      if (state.documents[key]) continue
      temporary.delete(key)
      records.delete(key)
      pending.delete(key)
      removed.push(key)
    }
  }
  void persistRows(changed, removed)
}

function normalizeOwner(entry: ReviewRow, owners: Map<string, string>): ReviewRow {
  if (!('document' in entry.value)) return entry
  const { document } = entry.value
  const { trade } = document
  const sourceId = trade.sourceType === 'evaluation' && owners.get(trade.sourceId)
  if (!sourceId || sourceId === trade.sourceId) return entry
  const key = reviewDocumentKey(trade.sourceType, sourceId, trade.id)
  const updated = { ...document, trade: { ...trade, sourceId } }
  return { key, pending: true, value: { ...entry.value, document: updated } }
}

function mergeRemote(entry: ReviewRow): void {
  const local = records.get(entry.key)
  if (entry.pending && local && !local.pending) return
  if (!local || !local.pending) {
    if (local && local.value.updatedAt > entry.value.updatedAt) replace({ ...local, pending: true })
    else replace(entry)
    return
  }
  if (local.value.updatedAt > entry.value.updatedAt) return
  if (JSON.stringify(local.value) === JSON.stringify(entry.value)) replace(entry)
  else conflicts.set(entry.key, entry)
}

function restoreState(): ReviewData {
  const documents: ReviewData['documents'] = {}
  let tagGroups: ReviewData['tagGroups'] = []
  for (const { key, value } of records.values()) {
    if ('document' in value) documents[key] = value.document
    else tagGroups = value.tagGroups
  }
  return { documents, tagGroups }
}

function importLegacy(rows: ReviewRow[], owners: Map<string, string>): void {
  // Keep v1 untouched as a recovery copy. Once a quick trade has a durable
  // session, that copy must not resurrect its old temporary key on reload.
  const bound = new Set<string>()
  for (const { value } of records.values()) {
    if ('document' in value && value.document.trade.sourceType === 'session' && !isTemporary(value.document)) {
      bound.add(value.document.trade.id)
    }
  }
  for (const entry of rows) {
    const normalized = normalizeOwner(entry, owners)
    if ('document' in normalized.value) {
      const { trade } = normalized.value.document
      if (trade.sourceId === 'quick-replay' && bound.has(trade.id)) continue
    }
    if (!records.has(normalized.key)) replace(normalized)
  }
}

async function hydrate(): Promise<ReviewData> {
  loading = true
  publish()
  const sources = initial ?? loadReviews()
  initial = undefined
  const [[cache, remote], legacy] = await Promise.all([sources, legacyReviews()])
  const cached = new Map<string, ReviewRow>()
  const owners = new Map<string, string>()
  for (const account of [...loadEvalAccounts(), useEvalStore.getState()]) {
    if (account.sessionId && account.accountId) owners.set(account.accountId, account.sessionId)
  }
  connected = remote.status === 'fulfilled'
  localError = cache.status === 'rejected'
  importError = legacy.failed
  failed.clear()
  conflicts.clear()
  const removed: string[] = []
  if (cache.status === 'fulfilled') {
    for (const key of cache.value.invalid) failed.set(key, 'Invalid cached review. The original has been kept.')
    for (const entry of cache.value.rows) {
      const normalized = normalizeOwner(entry, owners)
      if (normalized !== entry) removed.push(entry.key)
      else cached.set(entry.key, entry)
      const existing = records.get(normalized.key)
      if (!existing || (!existing.pending && normalized.value.updatedAt > existing.value.updatedAt)) replace(normalized)
    }
  }
  if (remote.status === 'fulfilled') {
    for (const key of remote.value.invalid) failed.set(key, 'Invalid server review. The original has been kept.')
    for (const entry of remote.value.rows) mergeRemote(normalizeOwner(entry, owners))
  }
  if (legacy.rows.length) importLegacy(legacy.rows, owners)
  if (remote.status === 'fulfilled') {
    const keys = new Set(remote.value.rows.map((entry) => entry.key))
    for (const entry of records.values()) {
      if (!entry.pending && !keys.has(entry.key)) replace({ ...entry, pending: true })
    }
  }
  const changes = [...records.values()].filter((entry) => {
    if (failed.has(entry.key)) return false
    const prior = cached.get(entry.key)
    return !prior || prior.pending !== entry.pending || prior.value.updatedAt !== entry.value.updatedAt
  })
  void persistRows(changes, removed)
  current = restoreState()
  return current
}

export const reviewStorage: PersistStorage<ReviewData> = {
  getItem: async () => ({ state: await hydrate() }),
  setItem: (_, value) => save(value.state),
  removeItem: clearReviewCache,
}

export function retryReviews(): void {
  if (!loading && rehydrate) void rehydrate()
}

export function resolveReviewConflict(key: string, keepLocal: boolean): void {
  const remote = conflicts.get(key)
  const local = records.get(key)
  if (!remote || !local) return
  conflicts.delete(key)
  if (!keepLocal) {
    applyRecord(remote)
    void persistRows([remote])
    return
  }
  const updatedAt = Math.max(Date.now(), remote.value.updatedAt + 1, local.value.updatedAt + 1)
  const value = 'document' in local.value
    ? { updatedAt, document: { ...local.value.document, updatedAt } }
    : { ...local.value, updatedAt }
  const entry = { key, pending: true, value }
  applyRecord(entry)
  void persistRows([entry])
  schedule(key)
}

export function connectReviews(update: (state: ReviewData) => void, reload: () => void | Promise<void>): void {
  apply = update
  rehydrate = reload
  window.addEventListener('online', retryReviews)
  window.addEventListener('beforeunload', (event) => {
    if (!writes && !localError) return
    event.preventDefault()
  })
}

export function finishReviewHydration(error: unknown): void {
  loading = false
  if (error) localError = true
  for (const key of pending) schedule(key, 0)
  publish()
  drain()
}
