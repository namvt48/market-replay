import {
  Activity, BarChart3, Bell, CalendarDays, Crosshair, Download, EyeOff, FastForward,
  FolderClock, Palette, PanelRight, Play, Search, Sunrise, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Timeframe } from '../api/types'
import { useChartWorkspace } from '../chart-workspace/use-chart-workspace'
import { challengeRoute } from '../research/challenge-guard'
import { parseTimeframe } from '../replay/timeframe'
import { station } from '../store/workstation'
import { appearance, themeLabels, themeNames } from '../store/appearance'
import { useDisclosure } from './trading/disclosure'
import { library, shortcuts } from './station/layout-library'
import { applyStudy, journalToday, recentSearches, reviewLast, saveSearches, selectChart } from './command-actions'
import { ReplaySessionDialog } from './sessions/ReplaySessionDialog'
import { canChangeSession, createReplay } from './sessions/copy-session'
import { useIndicatorCatalog } from './indicators/use-indicator-catalog'
import { replayEngine } from '../replay/replay-engine'
import { addSessionCalendarDays, sessionDateValue, sessionTimeTimestamp } from '../replay/session-date'
import { useReplaySelector } from '../replay/use-replay'
import { useUiStore } from '../store/ui-store'

import { navigate } from '../workspace-route'
import { isEvalActive } from '../store/eval-store'
import { intervalLabel } from '../replay/timeframe-preferences'

interface PaletteCommand {
  id: string
  category: string
  label: string
  keywords?: string
  icon: ReactNode
  run: () => void | Promise<void>
}

const TIMEFRAMES: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d']

export function CommandPalette() {
  const open = useUiStore((state) => state.commandPaletteOpen)
  const [dialog, setDialog] = useState<'new' | 'save' | null>(null)
  if (challengeRoute) return null
  if (dialog) return <SessionPrompt mode={dialog} close={() => setDialog(null)} />
  return open ? <OpenPalette openNew={() => setDialog('new')} saveDaily={() => setDialog('save')} /> : null
}

function SessionPrompt({ mode, close }: { mode: 'new' | 'save'; close: () => void }) {
  const { state } = useChartWorkspace()
  const submit = async (name: string, ts?: number) => {
    if (mode === 'new') {
      if (ts == null) throw Error('Missing session start')
      await createReplay(name, ts)
    } else {
      if (!canChangeSession()) throw Error('Replay locked')
      await replayEngine.saveTemporaryReplayAsSession(name)
      if (!replayEngine.getSnapshot().sessionId) throw Error('Session unavailable')
      await journalToday()
    }
  }
  return <ReplaySessionDialog mode={mode} initialTimestamp={replayEngine.getSnapshot().cursorTs || undefined} timezone={state.timezone}
    onClose={close} onSubmit={submit} />
}

function Highlight({ text, query }: { text: string; query: string }) {
  const term = query.trim().replace(/\s+/g, ' ')
  const start = text.toLowerCase().indexOf(term.toLowerCase())
  if (!term || start === -1) return text
  const end = start + term.length
  return <>{text.slice(0, start)}<mark className="rounded-sm bg-active/20 font-semibold text-active-bright">{text.slice(start, end)}</mark>{text.slice(end)}</>
}

function OpenPalette({ openNew, saveDaily }: { openNew: () => void; saveDaily: () => void }) {
  const workspace = useChartWorkspace()
  const catalog = useIndicatorCatalog()
  const { sealed, allowJournal } = useDisclosure()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [recent, setRecent] = useState(recentSearches)
  const [layouts] = useState(() => {
    try { return [...shortcuts, ...library().map(item => item.name)] }
    catch (error) { console.warn('Cannot read layouts', error); return shortcuts }
  })
  const setOpen = useUiStore((state) => state.setCommandPaletteOpen)
  const followLatest = useUiStore((state) => state.followLatest)
  const blindReplay = useUiStore((state) => state.blindReplay)
  const newsAutoPause = useUiStore((state) => state.newsAutoPause)
  const sidebarOpen = useUiStore((state) => state.sidebarOpen)
  const replay = useReplaySelector((snapshot) => ({
    symbols: snapshot.symbols,
    symbol: snapshot.activeSymbol ?? snapshot.symbol,
    cursorTs: snapshot.cursorTs,
    playing: snapshot.playing,
    sessionId: snapshot.sessionId,
  }))
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  useEffect(() => { setSelectedIndex(0) }, [blindReplay, sealed, allowJournal])
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    return () => { if (previous instanceof HTMLElement) previous.focus() }
  }, [])
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const commands = useMemo<PaletteCommand[]>(() => {
    const tz = replay.symbol?.sessionTz || 'America/New_York'
    const jumpSession = (hour: number, minute: number, nextDay = false) => {
      if (!replay.cursorTs) return
      const curDay = sessionDateValue(replay.cursorTs, tz)
      const targetDay = nextDay ? addSessionCalendarDays(curDay, 1, true) : curDay
      if (!targetDay) return
      const ts = sessionTimeTimestamp(targetDay, hour, minute, tz)
      if (ts !== null) return replayEngine.seek(ts)
    }

    const base: PaletteCommand[] = [
      {
        id: 'toggle-play',
        category: 'Replay',
        label: replay.playing ? 'Pause replay' : 'Play replay',
        keywords: 'space start stop playback',
        icon: <Play size={14} />,
        run: () => replayEngine.togglePlay(),
      },
      {
        id: 'jump-0600',
        category: 'Session Jump',
        label: 'Jump to 06:00 NY (London / Base Open)',
        keywords: 'session london premarket base',
        icon: <Sunrise size={14} />,
        run: () => jumpSession(6, 0, false),
      },
      {
        id: 'jump-0930',
        category: 'Session Jump',
        label: 'Jump to 09:30 NY (RTH Open)',
        keywords: 'ny open rth market open',
        icon: <Sunrise size={14} />,
        run: () => jumpSession(9, 30, false),
      },
      {
        id: 'jump-next-day',
        category: 'Session Jump',
        label: 'Jump to Next Trading Day (09:30 NY)',
        keywords: 'tomorrow next session day',
        icon: <FastForward size={14} />,
        run: () => jumpSession(9, 30, true),
      },
      {
        id: 'toggle-follow',
        category: 'Replay',
        label: `Follow latest bar: ${followLatest ? 'Turn OFF' : 'Turn ON'}`,
        keywords: 'autoscroll track cursor focus',
        icon: <Crosshair size={14} />,
        run: () => {
          const next = !followLatest
          useUiStore.getState().setFollowLatest(next)
          if (next) replayEngine.focusCursor?.()
        },
      },
      {
        id: 'toggle-blind',
        category: 'Replay',
        label: `Blind Replay mode: ${blindReplay ? 'Turn OFF' : 'Turn ON'}`,
        keywords: 'hide date random drill',
        icon: <EyeOff size={14} />,
        run: () => useUiStore.getState().setBlindReplay(!blindReplay),
      },
      {
        id: 'toggle-news-autopause',
        category: 'Calendar',
        label: `Auto-pause before Red News: ${newsAutoPause ? 'Turn OFF' : 'Turn ON'}`,
        keywords: 'economic calendar cpi fomc nfp high impact',
        icon: <Bell size={14} />,
        run: () => useUiStore.getState().setNewsAutoPause(!newsAutoPause),
      },
      {
        id: 'toggle-sidebar',
        category: 'Workspace',
        label: sidebarOpen ? 'Collapse Right Sidebar' : 'Expand Right Sidebar',
        keywords: 'panel rail layout chart space',
        icon: <PanelRight size={14} />,
        run: () => useUiStore.getState().setSidebarOpen(!sidebarOpen, true),
      },
      {
        id: 'open-sessions',
        category: 'Workspace',
        label: 'Open Sessions & Drills Panel',
        icon: <FolderClock size={14} />,
        run: () => { useUiStore.getState().setSidebarTab('sessions'); useUiStore.getState().setSidebarOpen(true, true) },
      },
      {
        id: 'open-eval',
        category: 'Workspace',
        label: 'Open Prop-Firm Evaluation Panel',
        icon: <Activity size={14} />,
        run: () => { useUiStore.getState().setSidebarTab('evaluation'); useUiStore.getState().setSidebarOpen(true, true) },
      },
      {
        id: 'open-calendar',
        category: 'Workspace',
        label: 'Open Economic Calendar Panel',
        icon: <CalendarDays size={14} />,
        run: () => { useUiStore.getState().setSidebarTab('calendar'); useUiStore.getState().setSidebarOpen(true, true) },
      },
      {
        id: 'open-analytics',
        category: 'Navigation',
        label: 'Open Analytics Reports',
        icon: <BarChart3 size={14} />,
        run: () => navigate('/analytics'),
      },
      {
        id: 'open-live',
        category: 'Navigation',
        label: 'Open Live Accounts & Journal',
        icon: <Activity size={14} />,
        run: () => navigate('/live'),
      },
      {
        id: 'backup-db',
        category: 'Data',
        label: 'Download SQLite Database Backup (app.db)',
        keywords: 'export save backup sqlite',
        icon: <Download size={14} />,
        run: () => {
          const a = document.createElement('a')
          a.href = '/api/v1/backup/db'
          a.download = ''
          document.body.appendChild(a)
          a.click()
          a.remove()
        },
      },
    ]

    for (const [label, url] of [['Trade journal', '/research?journal=1' + (replay.sessionId ? '&session=' + encodeURIComponent(replay.sessionId) : '')],
      ['Research home', '/home'], ['Session manager', '/?sessions=1'], ['Workspace settings', '/?settings=1'], ['Strategy Lab and research', '/research'],
      ['Practice and evaluation', '/start'], ['Blind challenges', '/research?challenge=1'], ['Playbooks', '/research?playbooks=1']]) {
      base.push({ id: 'go-' + url, label, category: 'Navigation', icon: <FolderClock size={16}/>, run: () => navigate(url) })
    }
    for (const sym of replay.symbols) {
      base.push({
        id: `sym-${sym.symbol}`,
        category: 'Symbol',
        label: `Switch symbol to ${sym.symbol}${sym.name ? ` (${sym.name})` : ''}`,
        keywords: `${sym.symbol} ${sym.name ?? ''}`,
        icon: <Search size={14} />,
        run: () => selectChart(workspace, sym.symbol),
      })
    }

    for (const tf of TIMEFRAMES) {
      base.push({
        id: `tf-${tf}`,
        category: 'Timeframe',
        label: `Set timeframe ${intervalLabel(tf)}`,
        keywords: `interval chart ${tf}`,
        icon: <Search size={14} />,
        run: () => useUiStore.getState().setActiveTf(tf),
      })
    }

    base.push({ id:'replay-tools', label:'Replay tools', category:'Workspace', icon:<PanelRight size={16}/>,
      keywords:'camera objects magnet templates branches timeline pause rules performance', run:()=>{ window.dispatchEvent(new Event('mr:replay-tools')) } })
    const restricted = blindReplay || sealed || isEvalActive()
    const items = base.filter(cmd => {
      if (cmd.category === 'Navigation' || cmd.category === 'Data') return allowJournal && !restricted
      if (cmd.category === 'Symbol' || cmd.id.startsWith('jump-')) return !restricted
      if (cmd.id === 'open-calendar' || cmd.id === 'toggle-news-autopause') return !blindReplay && !sealed
      if (cmd.id === 'open-sessions' || cmd.id === 'open-eval') return !restricted
      return true
    })
    items.push({ id: 'mask', category: 'Psychology', label: 'Hide PnL', keywords: 'hide p&l hide results', icon: <EyeOff size={16} />,
      run: () => station().update({ privacy: 'hidden' }) })
    for (const theme of themeNames) items.push({ id: 'theme-' + theme, category: 'Display', label: 'Theme ' + themeLabels[theme], keywords: 'theme ' + theme,
      icon: <Palette size={16} />, run: () => appearance().update({ theme }) })
    if (restricted) return items
    items.push({ id: 'new', label: 'Session new', keywords: 'new session create practice', category: 'Replay', icon: <FolderClock size={16} />,
      run: openNew })
    if (allowJournal) items.push(
      { id: 'review', label: 'Review last trade', category: 'Journal', icon: <Activity size={16} />, run: reviewLast },
      { id: 'today', label: 'Journal today', category: 'Journal', icon: <CalendarDays size={16} />,
        run: () => {
          const snapshot = replayEngine.getSnapshot()
          if (snapshot.sessionId || snapshot.replayMode !== 'active') return journalToday()
          replayEngine.pause()
          saveDaily()
        } },
    )
    for (const name of layouts) items.push({ id: 'layout-' + name, category: 'Workspace', label: 'Layout ' + name,
      icon: <PanelRight size={16} />, run: () => { window.dispatchEvent(new CustomEvent('mr:layout', { detail: name })) } })
    return items
  }, [allowJournal, blindReplay, followLatest, layouts, newsAutoPause, openNew, replay.cursorTs, replay.playing, replay.sessionId, saveDaily, replay.symbol?.sessionTz, replay.symbols, sealed, sidebarOpen, workspace])

  const filtered = useMemo(() => {
    const q = query.trim().replace(/\s+/g, ' ')
    const lower = q.toLowerCase()
    if (!q) {
      const recentItems = blindReplay || sealed ? [] : recent.map((label): PaletteCommand => ({ id: 'recent-' + label, category: 'Recent search', label,
        icon: <Search size={16} />, run: () => { setQuery(label); setSelectedIndex(0); inputRef.current?.focus() } }))
      return [...recentItems, ...commands]
    }
    if (!blindReplay && !sealed && !isEvalActive()) {
      const [code, rawInterval, extra] = q.split(' ')
      const symbol = replay.symbols.find(row => row.symbol.toLowerCase() === code.toLowerCase())
      const interval = rawInterval && !extra && parseTimeframe(rawInterval)
      if (symbol && interval && (interval.unit !== 's' || symbol.ranges['5s'])) {
        return [{ id: 'chart', category: 'Chart', label: symbol.symbol + ' ' + interval.value,
          icon: <BarChart3 size={16} />, run: () => selectChart(workspace, symbol.symbol, interval.value) }]
      }
      const study = /^(EMA|RSI) ([1-9]\d{0,4})$/i.exec(q)
      if (study) {
        const descriptor = catalog.descriptors.find(d => d.id === code.toUpperCase())
        return [{ id: 'study', category: 'Indicator', label: q.toUpperCase(), icon: <Activity size={16} />, run: () => {
          if (!descriptor) throw Error(catalog.error ?? 'Studies are loading. Try again in a moment.')
          applyStudy(descriptor, Number(study[2]), workspace.state.activePaneId)
        } }]
      }
      const time = /^go ([01]?\d|2[0-3]):([0-5]\d)$/i.exec(q)
      if (time) return [{ id: 'jump-custom', category: 'Session time', label: 'Go ' + rawInterval, icon: <Sunrise size={16} />,
        run: () => {
          const tz = replay.symbol?.sessionTz || 'America/New_York'
          const ts = sessionTimeTimestamp(sessionDateValue(replay.cursorTs, tz), Number(time[1]), Number(time[2]), tz)
          if (!replay.cursorTs || ts === null) throw Error('No trading session available.')
          return replayEngine.seek(ts)
        } }]
    }
    return commands.filter(cmd => [cmd.label, cmd.keywords, cmd.category].some(value => value?.toLowerCase().includes(lower)))
      .sort((left, right) => Number(right.label.toLowerCase() === lower) - Number(left.label.toLowerCase() === lower))
  }, [blindReplay, catalog, commands, query, recent, replay.cursorTs, replay.symbol, replay.symbols, sealed, workspace])

  useEffect(() => {
    document.getElementById('desk-result-' + selectedIndex)?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedIndex, query])


  const execute = async (cmd: PaletteCommand) => {
    if (busy) return
    if (cmd.id.startsWith('recent-')) { setError(''); await cmd.run(); return }
    if (cmd.id === 'new' && !canChangeSession()) {
      setError('Finish the current replay selection or clear open risk first.')
      return
    }
    if ((cmd.id.startsWith('jump-') || cmd.category === 'Navigation' || cmd.category === 'Symbol' ||
      cmd.id === 'new' || cmd.id === 'chart' || cmd.id.startsWith('layout-') || cmd.id === 'today') && replayEngine.hasTradingRisk()) {
      setError('Close positions and clear orders or drafts first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = cmd.run()
      if (result) await result
      if (cmd.id.startsWith('jump-')) {
        const { error } = replayEngine.getSnapshot()
        if (error) throw Error(error)
      }
      const term = query.trim()
      if (term && !blindReplay && !sealed) saveSearches([term, ...recent.filter(s => s.toLowerCase() !== term.toLowerCase())].slice(0, 5))
      setOpen(false)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Command failed. Please retry.')
      setBusy(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || (event.key === 'Enter' && event.target !== inputRef.current)) return
    if (busy) { event.preventDefault(); return }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      setOpen(false)
    } else if (event.key === 'Tab') {
      event.preventDefault()
      const fields = [...event.currentTarget.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])')]
      const next = fields.indexOf(document.activeElement as HTMLElement) + (event.shiftKey ? -1 : 1)
      fields[(next + fields.length) % fields.length]?.focus()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelectedIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelectedIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
    } else if (event.key === 'Enter' && filtered[selectedIndex]) {
      event.preventDefault()
      execute(filtered[selectedIndex])
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[160] flex items-start justify-center bg-(--ui-overlay) px-2 pt-[min(10dvh,5rem)] sm:px-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={handleKeyDown}
        className="flex max-h-[86dvh] w-full max-w-xl flex-col overflow-y-auto overscroll-contain rounded-panel border border-line-strong bg-surface-1 shadow-overlay"
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 focus-within:border-focus">
          <Search size={16} className="shrink-0 text-dim" />
          <input
            ref={inputRef}
            role="combobox" aria-label="Search commands and symbols" aria-controls="desk-results" aria-expanded="true"
            aria-activedescendant={filtered.length ? 'desk-result-' + selectedIndex : undefined}
            value={query}
            maxLength={80} autoComplete="off" readOnly={busy}
            onChange={(event) => { setQuery(event.currentTarget.value); setError(''); setSelectedIndex(0) }}
            placeholder="NQ 5m, EMA 21, go 09:30…"
            className="min-h-(--ui-button) min-w-0 flex-1 bg-transparent text-ui-body text-ink placeholder:text-dim focus-visible:!outline-none"
          />
          <button type="button" disabled={busy} onClick={() => setOpen(false)} aria-label="Close command palette" className="tool-button shrink-0">
            <X size={15} />
          </button>
        </div>
        {error && <p role="alert" className="border-b border-line px-4 py-2 text-ui-table text-caution-bright">{error}</p>}
        {!query && recent.length > 0 && !blindReplay && !sealed && <div className="flex justify-between px-3 pt-2 text-ui-meta text-muted">Recent searches
          <button type="button" className="text-active-bright" onClick={() => { setRecent([]); saveSearches([]); setSelectedIndex(0); inputRef.current?.focus() }}>Clear history</button>
        </div>}
        <ul id="desk-results" aria-busy={busy} className="max-h-[min(29rem,60dvh)] min-h-16 overflow-y-auto overscroll-contain p-1.5" role="listbox">
          {filtered.length === 0 ? (
            <li className="px-4 py-6 text-center text-ui-body text-dim">No matching commands.</li>
          ) : filtered.map((cmd, idx) => (
            <li id={'desk-result-' + idx} key={cmd.id} role="option" aria-selected={idx === selectedIndex}>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => execute(cmd)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-control px-3 py-2 text-left text-ui-table sm:text-ui-body transition-colors ${
                  idx === selectedIndex ? 'bg-(--ui-selection) text-ink inset-shadow-[3px_0_var(--color-active-bright)]' : 'text-muted hover:bg-surface-2 hover:text-ink'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className={idx === selectedIndex ? 'shrink-0 text-active-bright' : 'shrink-0 text-dim'}>{cmd.icon}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]"><Highlight text={cmd.label} query={query} /></span>
                </span>
                <span className="max-w-[32%] shrink-0 rounded bg-surface-0 px-1.5 py-0.5 text-right text-ui-meta text-dim [overflow-wrap:anywhere]"><Highlight text={cmd.category} query={query} /></span>
              </button>
            </li>
          ))}
        </ul>
        <footer className="hidden items-center justify-between sm:flex gap-2 border-t border-line px-3 py-2 text-ui-meta text-muted"><span>{busy ? 'Running…' : '↑ ↓ Navigate · Enter Select · Esc Close'}</span><span>Ctrl / ⌘ K</span></footer>
      </div>
    </div>,
    document.body,
  )
}
