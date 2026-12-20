import { z } from 'zod'
import type { ChartWorkspaceState } from '../../chart-workspace/types'
import { createLayoutPreset, paneIds } from '../../chart-workspace/layout-presets'
import { chartWorkspaceStateSchema, parseChartWorkspaceState } from '../../chart-workspace/layout-storage'
import { preferenceStorage } from '../../store/preference-sync'
import { station, viewSchema, type View } from '../../store/workstation'
import { useUiStore } from '../../store/ui-store'

export const shortcuts = ['Pure Chart','Scalping','ICT / SMC','Order Flow','Backtesting','Journaling','Research','Multi-monitor'] as const
const snapshots = z.array(z.object({ name: z.string().trim().min(1).max(60), view: viewSchema,
  charts: chartWorkspaceStateSchema, rail: z.boolean(), tab: z.enum(['sessions','calendar','evaluation']),
  ticket: z.enum(['Order ticket','Position','Orders','Trades','collapse']),
}))
export type Snapshot = z.infer<typeof snapshots>[number]
const key = 'market-replay:screen-layouts:v1'
export function library(): Snapshot[] {
  const raw = preferenceStorage.getItem(key)
  if (!raw) return []
  const result = snapshots.parse(JSON.parse(raw))
  if (result.some(item=> {
    const ids = paneIds(item.charts.root)
    return !ids.includes(item.charts.activePaneId) || ids.some(id=>item.charts.panes[id]?.id !== id) || ids.length !== new Set(ids).size
  })) throw Error('Invalid chart layout. Use Reset saved layouts to clear it.')
  return result
}
export function saveLibrary(items: Snapshot[]) {
  const valid = snapshots.parse(items)
  const names = [...shortcuts, ...valid.map(layout=>layout.name)].map(name=>name.toLowerCase())
  if (new Set(names).size !== names.length) throw Error('Choose a unique layout name.')
  preferenceStorage.setItem(key,JSON.stringify(valid))
}
export function capture(name: string, charts: ChartWorkspaceState): Snapshot {
  const ui = useUiStore.getState()
  const tab = ui.sidebarTab === 'calendar' || ui.sidebarTab === 'evaluation' ? ui.sidebarTab : 'sessions'
  const index = document.querySelector('.trading-dock [role=tab][aria-selected=true]')?.id.split('-').pop()
  return {name,charts,rail:ui.sidebarOpen,tab,view:viewSchema.parse(station()),
    ticket:(['Order ticket','Position','Orders','Trades'] as const)[Number(index)] ?? 'collapse'}
}
export function resolveLayout(name: string, current: ChartWorkspaceState): Snapshot {
  const normalized = name.trim().toLowerCase()
  const which = shortcuts.find(s=>s.toLowerCase()===normalized)
  if (!which) {
    const saved = library().find(item=>item.name.toLowerCase()===normalized)
    if (!saved) throw Error('Unknown layout. Check saved names in Workspace layouts.')
    return {...saved,charts:parseChartWorkspaceState(saved.charts)}
  }
  const pane = current.panes[current.activePaneId]
  const base = createLayoutPreset(which==='ICT / SMC' ? '3' : which==='Multi-monitor' ? '2v' : 'single',
    which==='Scalping'||which==='Order Flow' ? '1m' : pane.timeframe, pane.settings, pane.symbol)
  const panes = which==='ICT / SMC' ? Object.fromEntries(paneIds(base.root).map((id,i)=>[id,{...base.panes[id],timeframe:(['4h','15m','1m'] as const)[i]}])) : base.panes
  const charts = {...base,panes,marketSession:current.marketSession,syncFlags:current.syncFlags,timezone:current.timezone}
  const view:Partial<View> = {clean:which==='Pure Chart',hideNav:which==='Pure Chart'||which==='Scalping',
    dock:which==='Scalping'?'right':'bottom',floating:true,controller:which==='Pure Chart'?'minimal':which==='Backtesting'?'advanced':'standard'}
  return {name:which,charts,view:viewSchema.parse({...station(),...view,sidebar:'right'}),tab:'sessions',rail:which==='Backtesting',ticket:which==='Scalping'?'Order ticket':'collapse'}
}
