import { Check, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import type { SymbolMeta } from '../../api/types'

type SymbolCategory = 'All' | 'Stocks' | 'Funds' | 'Futures' | 'Forex' | 'Crypto' | 'Indices' | 'Bonds' | 'Economy' | 'Options'

const CATEGORIES: readonly SymbolCategory[] = ['All', 'Stocks', 'Funds', 'Futures', 'Forex', 'Crypto', 'Indices', 'Bonds', 'Economy', 'Options']

const CATEGORY_KINDS: Record<Exclude<SymbolCategory, 'All'>, readonly string[]> = {
  Stocks: ['stock', 'equity'],
  Funds: ['fund', 'etf'],
  Futures: ['future', 'futures'],
  Forex: ['forex', 'fx'],
  Crypto: ['crypto', 'swap'],
  Indices: ['index', 'indices'],
  Bonds: ['bond'],
  Economy: ['economy', 'economic'],
  Options: ['option'],
}

interface SymbolBrowserDialogProps {
  symbols: readonly SymbolMeta[]
  activeSymbol: string
  initialQuery?: string
  onSelect: (symbol: SymbolMeta) => void
  onClose: () => void
}

function categoryMatches(symbol: SymbolMeta, category: SymbolCategory): boolean {
  if (category === 'All') return true
  const kind = symbol.kind.toLowerCase()
  return CATEGORY_KINDS[category].some((candidate) => kind.includes(candidate))
}

function symbolAccent(kind: string): string {
  const normalized = kind.toLowerCase()
  if (normalized.includes('future')) return 'bg-sky-700 text-white'
  if (normalized.includes('crypto') || normalized.includes('swap')) return 'bg-amber-400 text-black'
  if (normalized.includes('stock') || normalized.includes('equity')) return 'bg-emerald-700 text-white'
  return 'bg-surface-3 text-ink'
}

export function SymbolBrowserDialog({ symbols, activeSymbol, initialQuery = '', onSelect, onClose }: SymbolBrowserDialogProps): ReactElement {
  const [query, setQuery] = useState(initialQuery)
  const [category, setCategory] = useState<SymbolCategory>('All')
  const [focusedIndex, setFocusedIndex] = useState(0)
  const dialogRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const matches = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return symbols.filter((symbol) => categoryMatches(symbol, category) && (!normalized || `${symbol.symbol} ${symbol.name} ${symbol.kind} ${symbol.currency}`.toLowerCase().includes(normalized)))
  }, [category, query, symbols])

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    searchRef.current?.focus()
    return () => previous?.focus()
  }, [])
  useEffect(() => setFocusedIndex(0), [category, query])

  const moveFocus = (direction: number) => {
    const index = Math.max(0, Math.min(matches.length - 1, focusedIndex + direction))
    setFocusedIndex(index)
    const row = dialogRef.current?.querySelectorAll<HTMLButtonElement>('li button')[index]
    row?.scrollIntoView?.({ block: 'nearest' })
    if (document.activeElement !== searchRef.current) row?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
    const inResults = event.target === searchRef.current || (event.target instanceof Element && event.target.closest('ul'))
    if (inResults && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      moveFocus(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.target === searchRef.current && event.key === 'Enter' && matches[focusedIndex]) {
      event.preventDefault()
      onSelect(matches[focusedIndex])
      return
    }
    if (event.key !== 'Tab') return
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, select')]
      .filter(item => !item.matches(':disabled') && item.tabIndex >= 0 && item.getClientRects().length)
    const first = items[0]
    const last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-stretch justify-center bg-(--ui-overlay) p-0 sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="symbol-browser-title" onKeyDown={handleKeyDown} className="flex h-full w-full flex-col overflow-hidden bg-surface-1 shadow-overlay sm:h-[min(43rem,82dvh)] sm:w-[min(52rem,calc(100vw-2rem))] sm:rounded-panel sm:border sm:border-line-strong">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 focus-within:border-focus sm:px-4">
          <Search size={17} className="shrink-0 text-muted" aria-hidden="true" />
          <h2 id="symbol-browser-title" className="sr-only">Symbol search</h2>
          <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search symbols" placeholder="Search symbol or name" className="h-full min-w-0 flex-1 bg-transparent text-ui-title text-ink outline-none placeholder:text-dim focus-visible:!outline-none" />
          <kbd className="hidden rounded-[4px] border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono text-ui-meta text-dim sm:inline">ESC</kbd>
          <button type="button" onClick={onClose} className="tool-button" aria-label="Close symbol search"><X size={17} /></button>
        </header>
        <nav aria-label="Symbol categories" className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-3 py-2">
          <label className="flex w-full items-center justify-between gap-2 text-ui-table text-muted md:hidden">
            <span>Symbol categories</span>
            <select className="field-input min-w-0 max-w-[64%]" value={category} onChange={event => setCategory(event.target.value as SymbolCategory)}>
              {CATEGORIES.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          {CATEGORIES.map(item => (
            <button key={item} type="button" aria-pressed={category === item} onClick={() => setCategory(item)}
              className="hidden min-h-(--ui-button) rounded-control px-2.5 text-ui-table font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink aria-pressed:bg-active/15 aria-pressed:text-active-bright md:block">
              {item}
            </button>
          ))}
        </nav>
        <div className="grid h-8 shrink-0 gap-2 bg-surface-0 grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-center border-b border-line px-3 text-ui-meta text-dim sm:grid-cols-[minmax(7rem,0.8fr)_minmax(12rem,1.7fr)_minmax(7rem,0.8fr)] sm:px-4">
          <span>Symbol</span><span>Name</span><span className="hidden text-right sm:block">Market</span>
        </div>
        <ul key={category} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {matches.map((symbol, index) => (
            <li key={symbol.symbol} className="border-b border-line last:border-0">
              <button type="button" aria-label={`Select ${symbol.symbol}, ${symbol.name}`} tabIndex={index === focusedIndex ? 0 : -1} aria-current={symbol.symbol === activeSymbol || undefined} onMouseMove={() => setFocusedIndex(index)} onFocus={() => setFocusedIndex(index)} onClick={() => onSelect(symbol)} className={`group grid min-h-11 w-full py-2 grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-center gap-2 px-3 text-left transition-colors hover:bg-active/10 focus-visible:-outline-offset-2 sm:grid-cols-[minmax(7rem,0.8fr)_minmax(12rem,1.7fr)_minmax(7rem,0.8fr)] sm:px-4 ${index === focusedIndex ? 'bg-active/10' : ''}`}>
                <span className="flex min-w-0 items-center gap-2"><span className={`grid size-5 shrink-0 place-items-center rounded-full text-ui-meta font-bold ${symbolAccent(symbol.kind)}`} aria-hidden="true">{symbol.symbol.slice(0, 1)}</span><strong className="min-w-0 text-ui-table font-semibold [overflow-wrap:anywhere] group-aria-current:text-active-bright">{symbol.symbol}</strong></span>
                <span className="text-ui-table text-muted [overflow-wrap:anywhere] sm:text-ui-body">
                  {symbol.name}
                  {symbol.symbol === activeSymbol && <Check size={14} className="ml-1 inline text-active-bright sm:hidden" aria-hidden />}
                </span>
                <span className="hidden min-w-0 items-center justify-end gap-2 sm:flex"><span className="truncate text-ui-meta text-dim">{symbol.kind} · {symbol.currency}</span>{symbol.symbol === activeSymbol ? <Check size={13} className="shrink-0 text-active-bright" aria-label="Current symbol" /> : null}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 ? <li className="grid min-h-40 place-items-center px-4 text-center text-ui-body text-dim">No symbols match this search.</li> : null}
        </ul>
      </div>
    </div>,
    document.body,
  )
}
