import { z } from 'zod'
import { executionModelSchema } from '../fill-engine/execution-model'
import { fetchWorkspaceSnapshot, putWorkspaceSnapshot } from '../api/client'
import type { ActiveIndicator } from '../api/types'
import { chartWorkspaceStateSchema, parseChartWorkspaceState } from '../chart-workspace/layout-storage'
import type { ChartWorkspaceState } from '../chart-workspace/types'
import type { FillEngineState } from '../fill-engine/types'
import { withTimeout } from '../store/preference-sync'
import { timeframeSchema } from './timeframe'
import { SESSION_WORKSPACE_SNAPSHOTS_KEY as STORAGE_KEY, withoutRetiredInstances } from './retired-indicators'
import type { ChartViewportSync } from './chart-adapter'
import type { SerializedDrawing } from 'lightweight-charts-drawing'

export type SnapshotStepTimeframe = '5s' | '15s' | '30s' | '1m' | '3m' | '5m' | '10m' | '15m' | '30m' | '1h' | '4h'

const MAX_SNAPSHOTS = 20

export type SessionSnapshotOwner =
  | { kind: 'replay'; id: string }
  | { kind: 'eval'; id: string }
  | { kind: 'home'; id: 'home' }

export interface SessionWorkspaceSnapshot {
  version: 1
  owner: SessionSnapshotOwner
  reason: 'trade-close' | 'explicit-exit' | 'home-autosave' | 'crash-recovery'
  checkpointId?: string
  journalPrefix?: Record<string, { count: number; lastId: string }>
  capturedAt: number
  replayMode?: 'inactive' | 'active'
  replayStartTs?: number | null
  rewindFromTs?: number
  cursorTs: number
  symbol: string
  layout: ChartWorkspaceState
  viewports: Record<string, ChartViewportSync>
  drawings: Record<string, SerializedDrawing[]>
  fills: Record<string, FillEngineState>
  indicators: ActiveIndicator[]
  indicatorsByView?: Record<string, ActiveIndicator[]>
  preferences: {
    speed: number
    stepTimeframe: SnapshotStepTimeframe
    qty: number
    drawingMode: 'analysis' | 'replay'
    keepDrawing: boolean
    drawingsLocked: boolean
    drawingsHidden: boolean
    indicatorsHidden: boolean
  }
}

interface SnapshotStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

interface ChartWorkspaceSnapshotBridge {
  capture(): ChartWorkspaceState
  restore(state: ChartWorkspaceState): void
}

const finiteNumber = z.number().finite()
const ownerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('replay'), id: z.string().min(1) }),
  z.object({ kind: z.literal('eval'), id: z.string().min(1) }),
  z.object({ kind: z.literal('home'), id: z.literal('home') }),
])
const protectionAdjustmentSchema = z.object({
  role: z.enum(['stopLoss', 'takeProfit']),
  ts: finiteNumber,
  priceTicks: z.number().int(),
})
const fillSchema = z.object({
  config: z.object({
    symbol: z.string().min(1),
    tickValueCents: finiteNumber,
    commissionPerSideCents: finiteNumber,
    slippageTicks: finiteNumber,
    executionModel: executionModelSchema.optional(),
    maxContracts: z.number().int().positive(),
    startingEquityCents: finiteNumber,
  }),
  position: z.object({
    qty: z.number().int(),
    avgPriceTicks: z.number().int(),
    costBasisCents: z.number().int().optional(),
    entryFeesCents: z.number().int().nonnegative().optional(),
    ambiguous: z.boolean().optional(),
    entryTs: finiteNumber,
    mfeTicks: finiteNumber,
    maeTicks: finiteNumber,
    initialRiskTicks: finiteNumber.nullable(),
    initialStopTicks: z.number().int().nullable(),
    initialTakeProfitTicks: z.number().int().nullable(),
    protectionAdjustments: z.array(protectionAdjustmentSchema),
  }).nullable(),
  orders: z.array(z.object({
    id: z.string(),
    side: z.enum(['buy', 'sell']),
    type: z.enum(['market', 'limit', 'stop']),
    role: z.enum(['entry', 'stopLoss', 'takeProfit']),
    qty: z.number().int().positive(),
    priceTicks: z.number().int().nullable(),
    createdAtTs: finiteNumber,
    skipThroughBar: z.number().int().nonnegative().optional(),
    expectedPositionQty: z.number().int().optional(),
    ocoGroup: z.string().nullable(),
    active: z.boolean(),
    parentId: z.string().nullable(),
  })),
  trades: z.array(z.object({
    id: z.string(),
    symbol: z.string(),
    side: z.enum(['long', 'short']),
    qty: z.number().int().positive(),
    entryTs: finiteNumber,
    entryPriceTicks: z.number().int(),
    exitTs: finiteNumber,
    exitPriceTicks: z.number().int(),
    fillTickValueCents: z.number().int().optional(), entryCostCents: z.number().int().optional(),
    initialRiskCents: z.number().int().optional(),
    stopSlippageCents: z.number().int().optional(),
    realizedCents: finiteNumber,
    feesCents: finiteNumber,
    mfeTicks: finiteNumber,
    maeTicks: finiteNumber,
    rMultiple: finiteNumber.nullable(),
    initialStopTicks: z.number().int().nullable(),
    initialTakeProfitTicks: z.number().int().nullable(),
    protectionAdjustments: z.array(protectionAdjustmentSchema),
    exitReason: z.enum(['manual', 'stopLoss', 'takeProfit']),
    ambiguous: z.boolean().optional(),
  })),
  realizedCents: finiteNumber,
  unrealizedCents: finiteNumber,
  equityCents: finiteNumber,
  lastTs: finiteNumber,
  sequence: z.number().int().nonnegative(),
  rejectedOrders: z.number().int().nonnegative().optional(),
  executionBar: z.number().int().nonnegative().optional(),
  previousRangeTicks: z.number().int().nonnegative().optional(),
})
const indicatorInputSchema = z.union([
  z.string(),
  finiteNumber,
  z.boolean(),
  z.object({ r: z.number().int(), g: z.number().int(), b: z.number().int(), a: finiteNumber }),
])
const indicatorSchema = z.object({
  id: z.string(),
  scriptId: z.string(),
  name: z.string(),
  visible: z.boolean(),
  inputs: z.record(z.string(), indicatorInputSchema),
})
const drawingSchema = z.custom<SerializedDrawing>((value) => {
  if (!value || typeof value !== 'object') return false
  const drawing = value as Record<string, unknown>
  return typeof drawing.id === 'string'
    && drawing.id.length > 0
    && typeof drawing.type === 'string'
    && Array.isArray(drawing.anchors)
    && Boolean(drawing.style && typeof drawing.style === 'object')
    && Boolean(drawing.options && typeof drawing.options === 'object')
})
const viewportSchema = z.object({
  time: z.object({ from: finiteNumber, to: finiteNumber }),
  logicalSpan: finiteNumber.optional(),
})
const snapshotWorkspaceSchema = z.preprocess((value) => {
  try {
    return parseChartWorkspaceState(value)
  } catch {
    return value
  }
}, chartWorkspaceStateSchema)
const snapshotSchema = z.object({
  version: z.literal(1),
  owner: ownerSchema,
  replayMode: z.enum(['inactive', 'active']).default('inactive'),
  replayStartTs: finiteNumber.nullable().default(null),
  rewindFromTs: finiteNumber.int().nonnegative().optional(),
  reason: z.enum(['trade-close', 'explicit-exit', 'home-autosave', 'crash-recovery']),
  checkpointId: z.string().min(1).optional(),
  journalPrefix: z.record(z.string(), z.object({ count: z.number().int().positive(), lastId: z.string().min(1) })).optional(),
  capturedAt: finiteNumber,
  cursorTs: finiteNumber.nonnegative(),
  symbol: z.string().min(1),
  layout: snapshotWorkspaceSchema,
  viewports: z.record(z.string(), viewportSchema),
  drawings: z.record(z.string(), z.array(drawingSchema)),
  fills: z.record(z.string(), fillSchema),
  indicators: z.preprocess(withoutRetiredInstances, z.array(indicatorSchema)),
  indicatorsByView: z.record(z.string(), z.preprocess(withoutRetiredInstances, z.array(indicatorSchema))).optional(),
  preferences: z.object({
    speed: finiteNumber.positive(),
    stepTimeframe: timeframeSchema.refine((value): value is SnapshotStepTimeframe => ['5s', '15s', '30s', '1m', '3m', '5m', '10m', '15m', '30m', '1h', '4h'].includes(value)),
    qty: z.number().int().positive(),
    drawingMode: z.enum(['analysis', 'replay']),
    keepDrawing: z.boolean(),
    drawingsLocked: z.boolean(),
    drawingsHidden: z.boolean(),
    indicatorsHidden: z.boolean(),
  }),
})
const envelopeSchema = z.object({
  version: z.literal(1),
  snapshots: z.record(z.string(), snapshotSchema),
})

let workspaceBridge: ChartWorkspaceSnapshotBridge | null = null

function browserStorage(): SnapshotStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function ownerKey(owner: SessionSnapshotOwner): string {
  return `${owner.kind}:${owner.id}`
}

function readEnvelope(storage: SnapshotStorage): z.infer<typeof envelopeSchema> {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return { version: 1, snapshots: {} }
    const parsed = envelopeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : { version: 1, snapshots: {} }
  } catch {
    return { version: 1, snapshots: {} }
  }
}

export function saveSessionWorkspaceSnapshot(snapshot: SessionWorkspaceSnapshot, storage: SnapshotStorage | null = browserStorage()): boolean {
  if (!storage) return false
  const parsed = snapshotSchema.safeParse(snapshot)
  if (!parsed.success) return false
  const envelope = readEnvelope(storage)
  const snapshots = { ...envelope.snapshots, [ownerKey(parsed.data.owner)]: parsed.data }
  const retained = Object.fromEntries(
    Object.entries(snapshots)
      .sort(([, left], [, right]) => right.capturedAt - left.capturedAt)
      .slice(0, MAX_SNAPSHOTS),
  )
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, snapshots: retained }))
    return true
  } catch {
    return false
  }
}

export function loadSessionWorkspaceSnapshot(owner: SessionSnapshotOwner, storage: SnapshotStorage | null = browserStorage()): SessionWorkspaceSnapshot | null {
  if (!storage) return null
  const snapshot = readEnvelope(storage).snapshots[ownerKey(owner)]
  return snapshot ? structuredClone(snapshot) as SessionWorkspaceSnapshot : null
}

export function registerChartWorkspaceSnapshotBridge(bridge: ChartWorkspaceSnapshotBridge): () => void {
  workspaceBridge = bridge
  return () => {
    if (workspaceBridge === bridge) workspaceBridge = null
  }
}

export function captureChartWorkspaceState(): ChartWorkspaceState | null {
  return workspaceBridge ? structuredClone(workspaceBridge.capture()) : null
}

export function restoreChartWorkspaceState(state: ChartWorkspaceState): boolean {
  if (!workspaceBridge) return false
  workspaceBridge.restore(structuredClone(state))
  return true
}

const FETCH_TIMEOUT_MS = 1_200

function reasonPriority(reason: SessionWorkspaceSnapshot['reason']): number {
  return reason === 'explicit-exit' ? 1 : 0
}

/**
 * Ranks two snapshots the same way the backend's optimistic-concurrency
 * rule does (storage/sqlite/workspace_snapshots.go's
 * compareWorkspaceSnapshotRank): by capturedAt, then by reason priority
 * (explicit-exit outranks trade-close) as a tiebreak at an identical
 * timestamp. Positive means a should win over b.
 */
export function compareSnapshotRank(a: Pick<SessionWorkspaceSnapshot, 'reason' | 'capturedAt'>, b: Pick<SessionWorkspaceSnapshot, 'reason' | 'capturedAt'>): number {
  if (a.capturedAt !== b.capturedAt) return a.capturedAt - b.capturedAt
  return reasonPriority(a.reason) - reasonPriority(b.reason)
}

export interface RemoteWorkspaceSnapshot {
  snapshot: SessionWorkspaceSnapshot
  revision: number
  capturedAt: number
}

/**
 * Fetches the backend's durable snapshot for owner. Bounded and never
 * throws — a slow or unreachable backend, or a payload that fails
 * validation, all fall back to null so the caller keeps its local
 * snapshot, mirroring hydratePreferences/hydrateDrawingTemplates.
 */
export async function fetchRemoteWorkspaceSnapshot(owner: SessionSnapshotOwner): Promise<RemoteWorkspaceSnapshot | null> {
  try {
    const envelope = await withTimeout(fetchWorkspaceSnapshot(owner.kind, owner.id), FETCH_TIMEOUT_MS, 'workspace snapshot fetch timed out')
    if (!envelope) return null
    const parsed = snapshotSchema.safeParse(envelope.snapshot)
    if (!parsed.success) return null
    if (parsed.data.owner.kind !== owner.kind || parsed.data.owner.id !== owner.id) return null
    return { snapshot: parsed.data, revision: envelope.revision, capturedAt: envelope.capturedAt }
  } catch {
    return null
  }
}

/**
 * Fire-and-forget mirror of a local snapshot save to the backend — the
 * local write (saveSessionWorkspaceSnapshot) is already the source of
 * truth for this browser by the time this is called.
 */
export function syncWorkspaceSnapshot(snapshot: SessionWorkspaceSnapshot): void {
  const indicators = withoutRetiredInstances(snapshot.indicators)
  const payload = indicators === snapshot.indicators ? snapshot : { ...snapshot, indicators }
  void putWorkspaceSnapshot(snapshot.owner.kind, snapshot.owner.id, payload).catch(() => undefined)
}
