import { z } from 'zod'
import { parseChartWorkspaceState } from './layout-storage'
import type { ChartWorkspaceState } from './types'
import { preferenceStorage } from '../store/preference-sync'
import { chartIndicatorsSchema } from './chart-templates'

const STORAGE_KEY = 'market-replay:saved-chart-layouts'
const savedLayoutSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(40),
  updatedAt: z.number().int().nonnegative(),
  state: z.unknown(),
  indicatorsByView: z.record(z.string(), chartIndicatorsSchema).optional(),
})
const savedLayoutsSchema = z.array(savedLayoutSchema)

export interface SavedChartLayout {
  id: string
  name: string
  updatedAt: number
  state: ChartWorkspaceState
  indicatorsByView?: Record<string, z.infer<typeof chartIndicatorsSchema>>
}

interface LayoutStorage extends Pick<Storage, 'getItem' | 'setItem'> {}

export function loadSavedLayouts(storage: Pick<Storage, 'getItem'> = preferenceStorage): SavedChartLayout[] {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return []
    return savedLayoutsSchema.parse(JSON.parse(raw)).map((layout) => ({ ...layout, state: parseChartWorkspaceState(layout.state) }))
  } catch {
    return []
  }
}

const listeners = new Set<() => void>()

export function subscribeSavedLayouts(listener: () => void) {
  listeners.add(listener)
  const changed = (event: StorageEvent) => { if (event.key === STORAGE_KEY || event.key === null) listener() }
  window.addEventListener('storage', changed)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', changed)
  }
}

export const savedLayoutsSnapshot = () => preferenceStorage.getItem(STORAGE_KEY)

function persistLayouts(storage: LayoutStorage, next: SavedChartLayout[]) {
  storage.setItem(STORAGE_KEY, JSON.stringify(next))
  if (storage === preferenceStorage) listeners.forEach(notify => notify())
  return next
}

export function saveNamedLayout(name: string, state: ChartWorkspaceState, storage: LayoutStorage = preferenceStorage,
  indicatorsByView?: SavedChartLayout['indicatorsByView']): SavedChartLayout[] {
  const normalizedName = name.trim()
  if (!normalizedName) throw new Error('Enter a layout name')
  if (normalizedName.length > 40) throw new Error('Layout name must be 40 characters or fewer')
  const current = loadSavedLayouts(storage)
  const existing = current.find((layout) => layout.name.toLocaleLowerCase() === normalizedName.toLocaleLowerCase())
  const saved: SavedChartLayout = {
    id: existing?.id ?? crypto.randomUUID(),
    name: normalizedName,
    updatedAt: Date.now(),
    state: structuredClone(state),
    indicatorsByView,
  }
  return persistLayouts(storage, [saved, ...current.filter((layout) => layout.id !== saved.id)])
}

export function deleteSavedLayout(id: string, storage: LayoutStorage = preferenceStorage): SavedChartLayout[] {
  return persistLayouts(storage, loadSavedLayouts(storage).filter((layout) => layout.id !== id))
}
