import { Check, ChevronDown, Clock3, Layers, LoaderCircle, Search, Star, Waves, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { IndicatorDescriptor } from '../../api/types'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { preferenceStorage } from '../../store/preference-sync'
import { useUiStore } from '../../store/ui-store'
import { feedCutoff } from '../../replay/truevision/feed-clock'
import { wallMode } from '../../replay/truevision/feed-trtrade/coverage'
import { menuCoverage, type Coverage } from '../../replay/truevision/feed-trtrade/read'
import { groupStudies, loadFavorites, saveFavorites, studyFeed, studyMatches, toggleMember, type FeedMarket } from './indicator-presentation'
import { trueVisionReview } from './truevision-review'
import { retryIndicatorCatalog, useIndicatorCatalog } from './use-indicator-catalog'
import './indicator-menu.css'

const recentKey = 'market-replay:indicator-recent:v1'
function loadRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(preferenceStorage.getItem(recentKey) ?? '[]')
    return Array.isArray(parsed) ? [...new Set(parsed.filter((id): id is string => typeof id === 'string'))].slice(0, 12) : []
  } catch { return [] }
}

interface StudyProps {
  study: IndicatorDescriptor
  market: FeedMarket
  activeId?: string
  favorite: boolean
  highlighted: boolean
  onAdd: (study: IndicatorDescriptor) => void
  onFavorite: (id: string) => void
  onHighlight: (id: string) => void
}

const StudyRow = memo(function StudyRow({study, market, activeId, favorite, highlighted, onAdd, onFavorite, onHighlight}: StudyProps) {
  const {missing, note} = useMemo(() => studyFeed(study, market), [study, market])
  const review = trueVisionReview[study.id]
  const hint = [study.meta.description, note, review].filter(Boolean).join(' · ')
  return <li className="ic-row" data-highlighted={highlighted || undefined} onMouseEnter={() => onHighlight(study.id)}>
    <button type="button" className="ic-study" data-study-id={study.id} data-missing-feed={missing || undefined}
      aria-label={(activeId ? 'Remove ' : 'Add ') + study.name} aria-describedby={'ic-detail-' + study.id}
      aria-pressed={Boolean(activeId)} disabled={missing && !activeId} title={[study.name, hint].filter(Boolean).join(' — ')}
      onClick={() => activeId ? replayEngine.removeIndicator(activeId) : onAdd(study)}>
      <span className="ic-name">{study.name}</span>
      <span className="ic-details" id={'ic-detail-' + study.id}>
        {study.meta.description && <span className="ic-description">{study.meta.description}</span>}
        {note && <span className="ic-note">{note}</span>}
        {review && <span className="ic-note">{review}</span>}
      </span>
      {missing && <span className="ic-unavailable">No feed</span>}
      {activeId && <span className="ic-added"><Check size={20} aria-hidden="true" /> on chart</span>}
    </button>
    <button type="button" className="ic-star" aria-label={(favorite ? 'Unfavorite ' : 'Favorite ') + study.name}
      aria-pressed={favorite} title={favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => onFavorite(study.id)}><Star size={20} aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} /></button>
  </li>
})

interface CatalogProps {
  searchRef: RefObject<HTMLInputElement | null>
  category: string
  setCategory: (value: string) => void
  folded: ReadonlySet<string>
  toggleFold: (name: string) => void
  close: () => void
}

function containFocus(event: KeyboardEvent<HTMLDivElement>, close: () => void) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
  if (event.key !== 'Tab') return
  const targets = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input, select'))
    .filter(element => element.getClientRects().length)
  const edge = event.shiftKey ? targets[0] : targets[targets.length - 1]
  if (document.activeElement !== edge) return
  event.preventDefault()
  ;(event.shiftKey ? targets[targets.length - 1] : targets[0])?.focus()
}

function useArchiveCoverage(enabled: boolean) {
  const [rows, setRows] = useState<Coverage[] | null>()
  useEffect(() => {
    if (!enabled) return
    let active = true
    menuCoverage().then(data => { if (active) setRows(data) }, () => { if (active) setRows(null) })
    return () => { active = false }
  }, [enabled])
  return enabled ? rows : undefined
}

function IndicatorCatalog({ category, setCategory, folded, toggleFold, searchRef, close }: CatalogProps) {
  const catalog = useIndicatorCatalog()
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const grouped = Boolean(term) || category === 'Built-in' || category === 'TrueVision'
  const [searchFolded, setSearchFolded] = useState<ReadonlySet<string>>(new Set())
  const folds = term ? searchFolded : folded
  const [favorites, setFavorites] = useState(loadFavorites)
  const [recent, setRecent] = useState(loadRecent)
  const [historyError, setHistoryError] = useState(false)
  const [highlight, setHighlight] = useState<string | undefined>()
  const listRef = useRef<HTMLDivElement>(null)
  const snapshot = useReplaySelector(s => {
    const symbol = (s.activeSymbol ?? s.symbol)?.symbol ?? ''
    const meta = s.symbols.find(item => item.symbol === symbol)
    const trtrade = meta?.marketSource === 'trtrade'
    const fine = Boolean(s.symbol?.ranges['5s'])
    const at = feedCutoff(symbol, s.cursorTs, fine, trtrade || (meta?.marketSource === 'unified' && !meta.ranges['5s']))
    return {symbol, tf:s.timeframe, at, trtrade, symbols:s.symbols, indicators:s.indicators, error:s.indicatorError}
  })
  const minuteSymbols = useMemo(() => new Set(snapshot.symbols.filter(s => s.ranges['1m']).map(s => s.symbol)), [snapshot.symbols])
  const {symbol, tf, at} = snapshot
  const blind = useUiStore(s => s.blindReplay)
  const meta = snapshot.symbols.find(s => s.symbol === symbol)
  const localFootprint = meta?.localFootprint
  const unified = meta?.marketSource === 'unified'
  const trtrade = snapshot.trtrade
  const archive = useArchiveCoverage(trtrade || unified)
  const market = useMemo(() => ({symbol, tf, at, minuteSymbols, blind, localFootprint, trtrade, unified, archive}),
    [symbol, tf, at, minuteSymbols, blind, localFootprint, trtrade, unified, archive])
  const active = useMemo(() => new Map(snapshot.indicators.map(s => [s.scriptId, s.id])), [snapshot.indicators])
  const groups = useMemo(() => groupStudies(catalog.descriptors), [catalog.descriptors])
  const favoriteStudies = useMemo(() => catalog.descriptors.filter(s => favorites.has(s.id)), [catalog.descriptors, favorites])
  const vendor = useMemo(() => catalog.descriptors.filter(s => s.meta.family?.startsWith('TrueVision · ')), [catalog.descriptors])
  const recentStudies = useMemo(() => {
    const byId = new Map(catalog.descriptors.map(study => [study.id, study]))
    return recent.flatMap(id => byId.get(id) ?? [])
  }, [recent, catalog.descriptors])
  const addStudy = useCallback((study: IndicatorDescriptor) => {
    const live = study.id === 'TV_IVWALL' && archive && wallMode(at,archive) === 'live'
    replayEngine.addIndicator(live ? { ...study, inputs:study.inputs.map(field =>
      field.key === 'mode' ? {...field,default:'live'} : field) } : study)
    const next = [study.id, ...recent.filter(id => id !== study.id)].slice(0, 12)
    setRecent(next)
    try {
      preferenceStorage.setItem(recentKey, JSON.stringify(next))
      setHistoryError(false)
    } catch { setHistoryError(true) }
  }, [recent, archive, at])
  const visible = useMemo(() => {
    if (term) return groups.map(([name, studies]): [string, IndicatorDescriptor[]] => [name, studies.filter(s => studyMatches(s, name, term))]).filter(([, studies]) => studies.length)
    if (category === 'Built-in') return groups
    if (category === 'TrueVision') return groupStudies(vendor)
    if (category === 'Recently used') return recentStudies.length ? [['Recently used', recentStudies] as const] : []
    if (category === 'Favorites') return favoriteStudies.length ? [['Favorites', favoriteStudies] as const] : []
    return groups.filter(([name]) => name === category)
  }, [groups, term, category, favoriteStudies, recentStudies, vendor])
  const highlighted = highlight ?? visible.find(([name]) => !grouped || !folds.has(name))?.[1][0]?.id
  const toggleFavorite = useCallback((id: string) => {
    const next = toggleMember(favorites, id)
    saveFavorites(next)
    setFavorites(next)
    setHighlight(undefined)
  }, [favorites])
  const chooseCategory = (name: string) => {
    setCategory(name)
    setQuery('')
    setSearchFolded(new Set())
    setHighlight(undefined)
    if (listRef.current) listRef.current.scrollTop = 0
  }
  const searchKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!['ArrowDown','ArrowUp','Enter'].includes(event.key) || event.nativeEvent.isComposing) return
    event.preventDefault()
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-study-id]') ?? [])
    if (!rows.length) return
    const index = Math.max(0, rows.findIndex(b => b.dataset.studyId === highlighted))
    if (event.key === 'Enter') { rows[index].click(); return }
    const row = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]
    setHighlight(row.dataset.studyId)
    row.scrollIntoView?.({block:'nearest'})
  }
  const categories = [
    { name: 'Favorites', count: favoriteStudies.length, Icon: Star },
    { name: 'Recently used', count: recentStudies.length, Icon: Clock3 },
    { name: 'Built-in', count: catalog.descriptors.length, Icon: Layers },
    ...(vendor.length ? [{ name: 'TrueVision', count: vendor.length, Icon: Waves }] : []),
  ]
  const categoryButton = (name: string, count: number, icon?: ReactElement) => <button key={name} type="button" aria-label={name}
    aria-pressed={!term && category === name} className={icon ? undefined : 'ic-sub'} onClick={() => chooseCategory(name)}>
    {icon}{name}<span className="ic-count">{count}</span>
  </button>

  return createPortal(<div className="tv-ic-overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <div role="dialog" aria-label="Indicator library" aria-modal="true" className="tv-ic-dialog" onKeyDown={e => containFocus(e, close)}>
      <header><h2>Indicators</h2><button className="tool-button" type="button" aria-label="Close indicator library" onClick={close}><X size={20} aria-hidden="true" /></button></header>
      <div className="ic-search"><Search size={20} aria-hidden="true" /><input ref={searchRef} type="search" autoFocus autoComplete="off" className="field-input" placeholder="Search by name, ID or category" aria-label="Search indicators" value={query}
        onKeyDown={searchKeys} onChange={e => { setQuery(e.target.value); setHighlight(undefined); if (searchFolded.size) setSearchFolded(new Set()); if (listRef.current) listRef.current.scrollTop = 0 }} /></div>
      <div className="ic-body">
        <div className="ic-mobile">
          <select className="field-input" aria-label="Indicator categories" value={term ? '' : category} onChange={event => chooseCategory(event.target.value)}>
            {term && <option value="" disabled>Search results</option>}
            {categories.map(({ name, count }) => <option key={name} value={name}>{name} ({count})</option>)}
            <optgroup label="Categories">
              {groups.map(([name, studies]) => <option key={name} value={name}>{name} ({studies.length})</option>)}
            </optgroup>
          </select>
        </div>
        <nav aria-label="Indicator categories" className="ic-categories">
          {categories.map(({ name, count, Icon }) => categoryButton(name, count, <Icon size={18} aria-hidden="true" />))}
          <div className="ic-browse">Categories</div>
          {groups.map(([name, studies]) => categoryButton(name, studies.length))}
        </nav>
        <div ref={listRef} className="ic-list">
          {catalog.status === 'idle' || catalog.status === 'loading' ? <p role="status">Loading indicators…</p> : null}
          {catalog.status === 'error' && <p role="alert">{blind ? 'Could not load indicators.' : catalog.error} <button className="secondary-button" onClick={retryIndicatorCatalog}>Retry loading</button></p>}
          {catalog.status === 'ready' && visible.length === 0 && <p role="status">{!catalog.descriptors.length ? 'No indicators are registered.' : !term && category === 'Favorites' ? 'No favourites yet. Star an indicator to save it here.' : !term && category === 'Recently used' ? 'Add an indicator to see it here.' : 'Nothing found'}</p>}
          {visible.map(([name, studies]) => {
            const expanded = !grouped || !folds.has(name)
            const id = 'ic-family-' + name.replaceAll(' ', '-')
            return <section key={name}>
              {grouped && <h3><button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => {
                if (term) setSearchFolded(old => toggleMember(old, name)); else toggleFold(name)
                setHighlight(undefined)
              }}>{name}<ChevronDown size={20} aria-hidden="true" /></button></h3>}
              <ul id={id} hidden={!expanded}>{expanded && studies.map(study => <StudyRow key={study.id} study={study} market={market}
                activeId={active.get(study.id)} favorite={favorites.has(study.id)} highlighted={study.id === highlighted}
                onAdd={addStudy} onFavorite={toggleFavorite} onHighlight={setHighlight} />)}</ul>
            </section>
          })}
        </div>
      </div>
      <footer><span role="status">{visible.reduce((count, [, studies]) => count + studies.length, 0)} indicators</span>
        <span>↑ ↓ Navigate · Enter Add or remove · Esc Close</span></footer>
      {historyError && <p className="ic-error" role="alert">Could not save recently used indicators.</p>}
      {snapshot.error && <p className="ic-error" role="alert">Indicator calculation failed{blind ? ' in blind replay' : ': ' + snapshot.error}</p>}
    </div>
  </div>, document.body)
}

export function IndicatorMenu({ openRequest = 0 }: { openRequest?: number }): ReactElement {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState('Built-in')
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (openRequest <= 0) return
    setOpen(true)
    searchRef.current?.focus()
  }, [openRequest])
  const loading = useReplaySelector(s => s.indicatorLoading)
  const close = () => { setOpen(false); triggerRef.current?.focus() }
  return <>
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label="Indicators" title="Indicators ( / )" className="topbar-control topbar-action" onClick={() => setOpen(true)}>
      {loading ? <LoaderCircle size={20} className="animate-spin motion-reduce:animate-none" /> : <Waves size={20} aria-hidden="true" />}<span>Indicators</span>
    </button>
    {open && <IndicatorCatalog searchRef={searchRef} category={category} setCategory={setCategory} folded={folded} toggleFold={name => setFolded(f => toggleMember(f, name))} close={close} />}
  </>
}
