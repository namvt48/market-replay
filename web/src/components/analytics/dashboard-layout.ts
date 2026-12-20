import { z } from 'zod'
import { preferenceStorage } from '../../store/preference-sync'

export const plots = {
  equity: 'Cumulative P&L', underwater: 'Underwater drawdown', rolling: 'Rolling expectancy',
  regime: 'Regime equity', calendar: 'Calendar heatmap', hours: 'Hour × weekday',
  excursion: 'MAE / MFE scatter', histogram: 'R histogram', fan: 'Monte Carlo fan',
  setup: 'Setup contribution', risk: 'Risk vs return',
}
export type Plot = keyof typeof plots
export const metrics = {
  net: 'Net P&L', expectancy: 'Expectancy', dd: 'Max drawdown', count: 'Closes', win: 'Win rate',
  sharpe: 'Sharpe', sortino: 'Sortino', var95: 'VaR 95%', cvar95: 'CVaR 95%',
}
export type Metric = keyof typeof metrics
export const plotKeys = Object.keys(plots) as Plot[]
export const metricKeys = Object.keys(metrics) as Metric[]
export const units = ['USD', 'R', '%', 'ticks'] as const
export type Unit = typeof units[number]
const unique = (a: string[]) => new Set(a).size === a.length
const name = z.string().trim().min(1).max(48)
const layout = z.object({
  name, unit: z.enum(units), window: z.number().int().min(2).max(250),
  comparisons: z.array(z.string().min(1).max(512)).max(3).refine(unique),
  metrics: z.array(z.enum(metricKeys)).max(metricKeys.length).refine(unique),
  tiles: z.array(z.object({ id: z.enum(plotKeys), wide: z.boolean(), height: z.number().int().min(180).max(600) }))
    .min(1).max(plotKeys.length).refine(items => unique(items.map(item => item.id))),
})
export type Layout = z.infer<typeof layout>
export type Tile = Layout['tiles'][number]
const shelf = z.object({ active: name, boards: z.array(layout).min(1).max(32) })
  .refine(s => unique(s.boards.map(b => b.name)) && s.boards.some(b => b.name === s.active))
export type Shelf = z.infer<typeof shelf>

export function defaultLayout(name: string): Layout {
  return { name, unit: 'USD', window: 20, comparisons: [], metrics: metricKeys,
    tiles: plotKeys.map(id => ({ id, wide: id === 'risk', height: 220 })) }
}
const storageKey = (scope: string) => 'market-replay:dashboard:v1:' + scope
export function readShelf(scope: string): { data: Shelf; message: string } {
  const initial = { active: 'Review', boards: [defaultLayout('Review')] }
  try {
    const saved = preferenceStorage.getItem(storageKey(scope))
    return { data: saved ? shelf.parse(JSON.parse(saved)) : initial, message: '' }
  } catch {
    return { data: initial, message: 'Cannot read saved dashboards. Saving will replace the local layouts for this source.' }
  }
}
export function saveShelf(scope: string, next: Shelf) {
  const value = JSON.stringify(shelf.parse(next))
  preferenceStorage.setItem(storageKey(scope), value)
  if (preferenceStorage.getItem(storageKey(scope)) !== value) throw new Error('Storage unavailable.')
}
