import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { preferenceStorage } from './preference-sync'

const placement = z.enum(['left', 'bottom', 'right'])
const zoom = z.union([z.literal(90), z.literal(100), z.literal(110), z.literal(125)])
export const viewSchema = z.object({
  dock: placement.default('bottom'),
  sidebar: placement.default('right'),
  width: z.number().int().min(350).max(500).default(390),
  sideWidth: z.number().int().min(300).max(540).default(330),
  sideHeight: z.number().int().min(180).max(540).default(290),
  // Layouts saved with a fixed height keep it. New layouts fit the ticket to its contents.
  height: z.number().int().min(160).max(580).nullable().default(null),
  controller: z.enum(['minimal','standard','advanced']).default('minimal'),
  floating: z.boolean().default(true),
  autoHide: z.boolean().default(false),
  hideNav: z.boolean().default(false),
  clean: z.boolean().default(false),
  chartZoom: zoom.default(100), journalZoom: zoom.default(100), tableZoom: zoom.default(100),
})
const settings = viewSchema.extend({
  privacy: z.enum(['full','r','ticks','points','hidden']).default('full'),
  hideBalance: z.boolean().default(false), hideResults: z.boolean().default(false),
  hideWinRate: z.boolean().default(false),
})
export type Station = z.infer<typeof settings>
export type View = z.infer<typeof viewSchema>
const key = 'market-replay:station:v1'
function load() {
  try { return settings.parse(JSON.parse(preferenceStorage.getItem(key) ?? '{}')) }
  catch (error) { console.warn('Invalid workspace preferences', error); return settings.parse({}) }
}
const listeners = new Set<() => void>()
let current = { ...load(), update }
function update(patch: Partial<Station>) {
  const next = settings.parse({ ...current, ...patch })
  preferenceStorage.setItem(key, JSON.stringify(next))
  current = { ...next, update }
  listeners.forEach(listener => listener())
}
export function station() { return current }
export function subscribeStation(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useStation() { return useSyncExternalStore(subscribeStation, station, station) }
