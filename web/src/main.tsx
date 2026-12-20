import { loadDictionary, localeVersion } from './locale/text'
import { StrictMode, useSyncExternalStore, type ComponentType } from 'react'
import { installNavigation } from './workspace-route'
import { useUiStore } from './store/ui-store'
import { Feedback } from './components/ui/Feedback'
import { TableTools } from './components/ui/TableTools'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './index.css'
import './design.css'
import { appearance, paintAppearance } from './store/appearance'
import { routes, workspace, WorkspaceFrame } from './components/Navigation'
import { challengeRoute } from './research/challenge-guard'
import { loadDuringHydration } from './bootstrap-loader'
import { hydrateDrawingTemplates } from './replay/drawing-templates'
import { hydratePreferences } from './store/preference-sync'
import { startReviewSync, useReviewStore } from './store/review-store'
import { prepareReviewHydration } from './review/review-sync'

paintAppearance(document.documentElement)
// Honor startup only on an external launch, never on reload or internal links.
const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
if (workspace() === 'replay' && !location.search && !location.hash && !document.referrer &&
    navigation?.type === 'navigate' && appearance().startup !== 'replay') {
  location.replace(routes[appearance().startup])
}

// Load code and remote data in parallel. Apply reviews after preferences:
// old eval journals need the account → session mapping from the registry.
startReviewSync()
prepareReviewHydration()
type Screen = ComponentType<{ active?: boolean }>
async function loadScreen(url: URL): Promise<Screen> {
  if (url.pathname === '/home') return (await import('./research/ResearchHome')).default
  if (url.pathname === '/research') return (await import('./research/StrategyLab')).default
  if (url.pathname === '/analytics' || url.searchParams.has('analytics')) return (await import('./components/analytics/AnalyticsScreen')).AnalyticsScreen
  if (url.pathname === '/live') return (await import('./App')).LiveWorkspace
  if (url.pathname.startsWith('/start')) return (await import('./components/eval/EvalSetupScreen')).EvalSetupScreen
  const [replay, guard] = await Promise.all([import('./App'), import('./components/leave-replay')])
  Replay = replay.default
  beforeLeave = guard.prepareToLeave
  return Replay
}

let Replay: typeof import('./App').default | undefined
let beforeLeave: (() => Promise<boolean>) | undefined
let current = new URL(location.href)
let screen = await loadDuringHydration(
  () => Promise.all([hydratePreferences(), hydrateDrawingTemplates(), appearance().language === 'vi' ? loadDictionary() : undefined]).then(() => undefined),
  () => loadScreen(current),
)
await useReviewStore.persist.rehydrate()

function subscribeLanguage(notify: () => void) {
  window.addEventListener('mr:appearance',notify)
  window.addEventListener('mr:locale-ready',notify)
  return () => {
    window.removeEventListener('mr:appearance',notify)
    window.removeEventListener('mr:locale-ready',notify)
  }
}
let revision = 0
function LocalizedWorkspace() {
  useSyncExternalStore(subscribeLanguage, localeVersion)
  const Page = screen
  return <>
    {Replay && <Replay active={Page === Replay} />}
    {Page !== Replay && <WorkspaceFrame key={revision}><Page /></WorkspaceFrame>}
  </>
}
const root = createRoot(document.getElementById('root')!)
function render() {
  root.render(<StrictMode><Feedback /><TableTools /><LocalizedWorkspace /></StrictMode>)
}

let request = 0
async function show(url: URL, refresh: boolean, pop = false) {
  const id = ++request
  const same = url.pathname === location.pathname && url.search === location.search
  if (!pop && same && !refresh) return
  if (pop && current.pathname === url.pathname && current.search === url.search) return
  if (!pop) current = new URL(location.href)
  if (screen === Replay && (url.pathname !== '/' || url.searchParams.has('analytics')) && beforeLeave && !await beforeLeave()) {
    if (pop && id === request) history.pushState(null, '', current)
    return
  }
  if (id !== request) return
  // Keep the current page visible until its replacement has loaded.
  const next = await loadScreen(url).catch(error => {
    console.error('Workspace could not load', error)
    return null
  })
  if (id !== request) return
  if (!next) {
    if (pop) history.replaceState(null, '', current)
    window.alert('Workspace could not load. Please retry.')
    return
  }
  if (!pop && !same) history.pushState(null, '', url)
  useUiStore.getState().closeReview()
  useUiStore.getState().setCommandPaletteOpen(false)
  current = url
  screen = next
  revision++
  render()
}
if (!challengeRoute) installNavigation(show, () => { void show(new URL(location.href), false, true) })
render()
