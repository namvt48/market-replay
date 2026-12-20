type Path = (string | number)[]
export type Packet = { type: 'append'; path: Path; rows: unknown[] }
  | { type: 'result'; value: unknown } | { type: 'error'; message: string; status?: number }

// In both directions, split large arrays into ordered, bounded clone tasks.
// The receiver holds the partial arrays privately until the final message.
export function split(value: unknown, send: (part: Packet) => void, path: Path = []): unknown {
  if (Array.isArray(value)) {
    if (value.length > 1024) {
      for (let i = 0; i < value.length; i += 1024) send({ type: 'append', path, rows: value.slice(i, i + 1024) })
      return []
    }
    return value.map((item, i) => split(item, send, [...path, i]))
  }
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, split(item, send, [...path, key])]))
}

export class Parts {
  private arrays = new Map<string, { path: Path; rows: unknown[] }>()
  append({ path, rows }: Extract<Packet, { type: 'append' }>) {
    const key = JSON.stringify(path)
    const part = this.arrays.get(key)
    if (part) part.rows.push(...rows)
    else this.arrays.set(key, { path, rows })
  }
  join(value: unknown): unknown {
    for (const { path, rows } of this.arrays.values()) {
      if (!path.length) return rows
      let parent = value as Record<string, unknown>
      for (let i = 0; i < path.length - 1; i++) parent = parent[path[i]] as Record<string, unknown>
      parent[path.at(-1)!] = rows
    }
    return value
  }
}
