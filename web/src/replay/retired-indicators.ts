export const INDICATOR_INPUT_SETTINGS_STORAGE_KEY = 'market-replay:indicator-settings:v1'
export const SESSION_WORKSPACE_SNAPSHOTS_KEY = 'market-replay:session-workspace-snapshots:v1'

const retiredScripts = {
  'gb69-cbmor': true, 'day-separator': true, killzones: true, 'open-price-markers': true, fractals: true,
  'ipda-ranges': true, 'trading-sessions': true, 'im-duy': true, ema: true, rsi: true,
}

export function isRetiredIndicatorScript(id: unknown): boolean {
  return typeof id === 'string' && Object.hasOwn(retiredScripts, id)
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// id identifies an instance; only scriptId identifies the implementation.
function retiredInstance(value: unknown): boolean {
  return record(value) && isRetiredIndicatorScript(value.scriptId)
}

export function withoutRetiredInstances<T>(value: T[]): T[]
export function withoutRetiredInstances(value: unknown): unknown
export function withoutRetiredInstances(value: unknown): unknown {
  if (!Array.isArray(value) || !value.some(retiredInstance)) return value
  return value.filter(item => !retiredInstance(item))
}

export function cleanIndicatorSettings(value: unknown): unknown {
  if (!record(value) || value.version !== 1 || !record(value.indicators)) return value
  const keys = Object.keys(value.indicators)
  if (!keys.some(isRetiredIndicatorScript)) return value
  const indicators = Object.fromEntries(Object.entries(value.indicators).filter(([id]) => !isRetiredIndicatorScript(id)))
  return { ...value, indicators }
}

function cleanSnapshotCache(value: unknown): unknown {
  if (!record(value) || value.version !== 1 || !record(value.snapshots)) return value
  let snapshots = value.snapshots
  for (const [owner, snapshot] of Object.entries(value.snapshots)) {
    if (!record(snapshot) || snapshot.version !== 1) continue
    const indicators = withoutRetiredInstances(snapshot.indicators)
    if (indicators === snapshot.indicators) continue
    if (snapshots === value.snapshots) snapshots = { ...value.snapshots }
    // Do not run the cache through the restore schema: that projection omits
    // unrecognized fields and could destroy unrelated data in another workspace.
    snapshots[owner] = { ...snapshot, indicators }
  }
  return snapshots === value.snapshots ? value : { ...value, snapshots }
}

export function migrateLocalIndicatorData(storage: Pick<Storage, 'getItem' | 'setItem'>): void {
  for (const [key, clean] of [
    [INDICATOR_INPUT_SETTINGS_STORAGE_KEY, cleanIndicatorSettings],
    [SESSION_WORKSPACE_SNAPSHOTS_KEY, cleanSnapshotCache],
  ] as const) {
    try {
      const raw = storage.getItem(key)
      if (raw === null) continue
      const original: unknown = JSON.parse(raw)
      const migrated = clean(original)
      if (migrated !== original) storage.setItem(key, JSON.stringify(migrated))
    } catch {
      // An unreadable or unwritable cache must not block boot or the other key.
    }
  }
}
