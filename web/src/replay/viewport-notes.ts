import { createStore, type StoreApi } from 'zustand/vanilla'
import type { IndicatorRenderResult } from './chart-adapter'
import type { HoverBarStore } from './hover-bar-store'

type NoteStore = StoreApi<ReadonlyMap<string, string>>
const stores = new WeakMap<HoverBarStore, NoteStore>()
const empty = createStore<ReadonlyMap<string, string>>(() => new Map())
export function viewportNotesFor(chart?: HoverBarStore) {
  if (!chart) return empty
  let store = stores.get(chart)
  if (!store) { store = createStore<ReadonlyMap<string, string>>(() => new Map()); stores.set(chart, store) }
  return store
}

/** A worker payload may be shared by duplicate instances or by two views. Its pixels are not. */
export class ViewportNotes {
  private bindings = new Map<object, string[]>()
  private readonly store: NoteStore
  constructor(chart: HoverBarStore) { this.store = viewportNotesFor(chart) }

  bind(results: readonly IndicatorRenderResult[]): void {
    const previous = this.store.getState()
    const old = this.bindings
    let next: typeof old | undefined
    // Options emit one composite intent. Do not walk thousands of unrelated footprint or swing marks.
    for (const { indicatorId, draws } of results) {
      const style = draws[0]?.style
      if (!style?.tvViewportNote) continue
      const payload = style.tvOptions
      if (!payload || typeof payload !== 'object') continue
      next ??= new Map()
      const ids = next.get(payload)
      if (ids) ids.push(indicatorId); else next.set(payload, [indicatorId])
    }
    if (!next && !old.size) return
    this.bindings = next ?? new Map()
    if (!previous.size) return
    const kept = new Map<string,string>()
    for (const [p, ids] of this.bindings) for (const id of ids) {
      const text = previous.get(id)
      if (text && old.get(p)?.includes(id)) kept.set(id, text)
    }
    if (kept.size !== previous.size) this.store.setState(kept, true)
  }

  publish = (payload: object, text: string): void => {
    const ids = this.bindings.get(payload), previous = this.store.getState()
    if (!ids || ids.every(id => previous.get(id) === text)) return
    const next = new Map(previous)
    for (const id of ids) next.set(id, text)
    this.store.setState(next, true)
  }
}
