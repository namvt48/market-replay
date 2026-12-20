import { z } from 'zod'
import { stylesSchema } from './drawing-styles'
import { timeframeSchema } from '../replay/timeframe'
import { chartPaneSettingsSchema } from '../replay/chart-settings-store'
import { DEFAULT_MARKET_SESSION, marketSessionSchema } from '../replay/market-session'
import { chartTimezoneSchema, DEFAULT_CHART_TIMEZONE, type ChartTimezone } from '../replay/chart-timezone'
import { createLayoutPreset, paneIds } from './layout-presets'
import { DEFAULT_CHART_SYNC_FLAGS, LAYOUT_PRESET_IDS, type ChartWorkspaceState, type LayoutNode } from './types'
import { preferenceStorage } from '../store/preference-sync'

const STORAGE_KEY = 'market-replay:chart-layout'
const nodeSchema: z.ZodType<LayoutNode> = z.lazy(() => z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pane'), paneId: z.string().min(1) }),
  z.object({ kind: z.literal('split'), id: z.string().min(1), orientation: z.enum(['horizontal', 'vertical']), ratio: z.number().min(0.1).max(0.9), first: nodeSchema, second: nodeSchema }),
]))
const paneStateV4Schema = z.object({ id: z.string(), timeframe: timeframeSchema, settings: chartPaneSettingsSchema })
const paneStateSchema = paneStateV4Schema.extend({ symbol: z.string().min(1).nullable(), drawingStyles: stylesSchema.optional() })

const chartWorkspaceStateV2Schema = z.object({
  preset: z.enum(['single', '2v', '2h', '3', '4']),
  root: nodeSchema,
  panes: z.record(z.string(), paneStateV4Schema),
  activePaneId: z.string(),
  marketSession: marketSessionSchema,
})
const chartSyncFlagsV3Schema = z.object({
  crosshair: z.boolean(),
  dateRange: z.boolean(),
})
export const chartSyncFlagsSchema = chartSyncFlagsV3Schema.extend({
  lockZoom: z.boolean(), drawings: z.boolean().optional(), time: z.boolean().optional(),
})
const chartWorkspaceStateV3Schema = chartWorkspaceStateV2Schema.extend({ syncFlags: chartSyncFlagsV3Schema })
const chartWorkspaceStateV4Schema = chartWorkspaceStateV2Schema.extend({ syncFlags: chartSyncFlagsSchema })
const chartWorkspaceStateV5Schema = chartWorkspaceStateV4Schema.extend({
  panes: z.record(z.string(), paneStateSchema),
  preset: z.union([z.enum(LAYOUT_PRESET_IDS), z.literal('custom')]),
})
export const chartWorkspaceStateSchema = chartWorkspaceStateV5Schema.extend({ timezone: chartTimezoneSchema })

const legacyPaneSettingsSchema = chartPaneSettingsSchema.extend({
  marketSession: marketSessionSchema.default(DEFAULT_MARKET_SESSION),
})
const legacyChartWorkspaceStateSchema = z.object({
  preset: z.enum(['single', '2v', '2h', '3', '4']),
  root: nodeSchema,
  panes: z.record(z.string(), z.object({ id: z.string(), timeframe: timeframeSchema, settings: legacyPaneSettingsSchema })),
  activePaneId: z.string(),
})
const persistedV1Schema = legacyChartWorkspaceStateSchema.extend({ version: z.literal(1) })
const persistedV2Schema = chartWorkspaceStateV2Schema.extend({ version: z.literal(2) })
const persistedV3Schema = chartWorkspaceStateV3Schema.extend({ version: z.literal(3) })
const persistedV4Schema = chartWorkspaceStateV4Schema.extend({ version: z.literal(4) })
const persistedV5Schema = chartWorkspaceStateV5Schema.extend({ version: z.literal(5) })
const persistedV6Schema = chartWorkspaceStateSchema.extend({ version: z.literal(6) })
export const persistedChartWorkspaceStateSchema = z.discriminatedUnion('version', [persistedV1Schema, persistedV2Schema, persistedV3Schema, persistedV4Schema, persistedV5Schema, persistedV6Schema])

type LegacyChartWorkspaceState = z.infer<typeof legacyChartWorkspaceStateSchema>
type ChartWorkspaceStateV2 = z.infer<typeof chartWorkspaceStateV2Schema>
type ChartWorkspaceStateV3 = z.infer<typeof chartWorkspaceStateV3Schema>
type ChartWorkspaceStateV4 = z.infer<typeof chartWorkspaceStateV4Schema>

function activePaneTimezone(state: { panes: Record<string, { settings: { timezone: ChartTimezone } }>; activePaneId: string }): ChartTimezone {
  return state.panes[state.activePaneId]?.settings.timezone ?? DEFAULT_CHART_TIMEZONE
}

interface WorkspaceStateWithoutTimezone {
  preset: ChartWorkspaceState['preset']
  root: ChartWorkspaceState['root']
  panes: Record<string, {
    id: string
    timeframe: ChartWorkspaceState['panes'][string]['timeframe']
    settings: ChartWorkspaceState['panes'][string]['settings']
    symbol?: string | null
  }>
  activePaneId: string
  marketSession: ChartWorkspaceState['marketSession']
  syncFlags: ChartWorkspaceState['syncFlags']
}

function withWorkspaceTimezone(state: WorkspaceStateWithoutTimezone): ChartWorkspaceState {
  const timezone = activePaneTimezone(state)
  const panes: ChartWorkspaceState['panes'] = Object.fromEntries(Object.entries(state.panes).map(([id, pane]) => [id, {
    ...pane,
    symbol: pane.symbol ?? null,
    settings: { ...pane.settings, timezone: { ...timezone } },
  }]))
  return { preset: state.preset, root: state.root, panes, activePaneId: state.activePaneId, timezone, marketSession: state.marketSession, syncFlags: state.syncFlags }
}

function withPaneSymbols<T extends ChartWorkspaceStateV4>(state: T): ChartWorkspaceState {
  const panes: ChartWorkspaceState['panes'] = Object.fromEntries(Object.entries(state.panes).map(([id, pane]) => [id, { ...pane, symbol: null }]))
  return withWorkspaceTimezone({ ...state, panes })
}

function migrateLegacyChartWorkspaceState(legacy: LegacyChartWorkspaceState): ChartWorkspaceState {
  const marketSession = legacy.panes[legacy.activePaneId]?.settings.marketSession ?? DEFAULT_MARKET_SESSION
  const panes: ChartWorkspaceState['panes'] = Object.fromEntries(Object.entries(legacy.panes).map(([id, pane]) => [id, {
    id: pane.id,
    symbol: null,
    timeframe: '1m',
    settings: { appearance: pane.settings.appearance, timezone: pane.settings.timezone },
  }]))
  return withWorkspaceTimezone({ preset: legacy.preset, root: legacy.root, panes, activePaneId: legacy.activePaneId, marketSession, syncFlags: { ...DEFAULT_CHART_SYNC_FLAGS } })
}

function migrateChartWorkspaceStateV2(state: ChartWorkspaceStateV2): ChartWorkspaceState {
  const panes: ChartWorkspaceStateV2['panes'] = Object.fromEntries(Object.entries(state.panes).map(([id, pane]) => [id, { ...pane, timeframe: '1m' }]))
  return withPaneSymbols({ ...state, panes, syncFlags: { ...DEFAULT_CHART_SYNC_FLAGS } })
}

function migrateChartWorkspaceStateV3(state: ChartWorkspaceStateV3): ChartWorkspaceState {
  return withPaneSymbols({ ...state, syncFlags: { ...state.syncFlags, lockZoom: false } })
}

export function parseChartWorkspaceState(value: unknown): ChartWorkspaceState {
  const current = chartWorkspaceStateSchema.safeParse(value)
  if (current.success) {
    const panes = Object.fromEntries(Object.entries(current.data.panes).map(([id, pane]) => [id, { ...pane, settings: { ...pane.settings, timezone: { ...current.data.timezone } } }]))
    return { ...current.data, panes }
  }
  const v5 = chartWorkspaceStateV5Schema.safeParse(value)
  if (v5.success) return withWorkspaceTimezone(v5.data)
  const v4 = chartWorkspaceStateV4Schema.safeParse(value)
  if (v4.success) return withPaneSymbols(v4.data)
  const v3 = chartWorkspaceStateV3Schema.safeParse(value)
  if (v3.success) return migrateChartWorkspaceStateV3(v3.data)
  const v2 = chartWorkspaceStateV2Schema.safeParse(value)
  return v2.success ? migrateChartWorkspaceStateV2(v2.data) : migrateLegacyChartWorkspaceState(legacyChartWorkspaceStateSchema.parse(value))
}

const DARK_THEME_MIGRATION_KEY = 'market-replay:dark-theme-v1'
const DARK_APPEARANCE = {
  chartType: 'candles' as const,
  upColor: '#089981',
  downColor: '#f23645',
  wickUpColor: '#089981',
  wickDownColor: '#f23645',
  borderUpColor: '#089981',
  borderDownColor: '#f23645',
  borderVisible: true,
  backgroundColor: '#131722',
  textColor: '#d1d4dc',
  showGrid: false,
  verticalGridColor: '#1e222d',
  horizontalGridColor: '#1e222d',
  showVolume: false,
}

export function loadChartLayout(storage: Pick<Storage, 'getItem'> = preferenceStorage): ChartWorkspaceState {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return createLayoutPreset('single')
    const persisted = persistedChartWorkspaceStateSchema.parse(JSON.parse(raw))
    let parsed = persisted.version === 1
      ? migrateLegacyChartWorkspaceState(persisted)
      : persisted.version === 2
        ? migrateChartWorkspaceStateV2(persisted)
        : persisted.version === 3
          ? migrateChartWorkspaceStateV3(persisted)
          : persisted.version === 4
            ? withPaneSymbols(persisted)
            : persisted.version === 5
              ? withWorkspaceTimezone(persisted)
              : parseChartWorkspaceState(persisted)
    const ids = paneIds(parsed.root)
    if (!ids.every((id) => parsed.panes[id]) || !parsed.panes[parsed.activePaneId]) return createLayoutPreset('single')
    if (storage === preferenceStorage && typeof window !== 'undefined' && window.localStorage.getItem(DARK_THEME_MIGRATION_KEY) !== '1') {
      const hasLegacyBeige = Object.values(parsed.panes).some((pane) => pane.settings.appearance.backgroundColor.toLowerCase() === '#d4cbbb')
      if (hasLegacyBeige) {
        parsed = {
          ...parsed,
          panes: Object.fromEntries(
            Object.entries(parsed.panes).map(([id, pane]) => [
              id,
              pane.settings.appearance.backgroundColor.toLowerCase() === '#d4cbbb'
                ? { ...pane, settings: { ...pane.settings, appearance: { ...pane.settings.appearance, ...DARK_APPEARANCE } } }
                : pane,
            ]),
          ),
        }
        persistChartLayout(parsed)
      }
      window.localStorage.setItem(DARK_THEME_MIGRATION_KEY, '1')
    }
    return parsed
  } catch {
    return createLayoutPreset('single')
  }
}

export function persistChartLayout(state: ChartWorkspaceState, storage: Pick<Storage, 'setItem'> = preferenceStorage): void {
  storage.setItem(STORAGE_KEY, JSON.stringify({ version: 6, ...state }))
}
