import { challengeRoute } from '../../research/challenge-guard'
import { Bell, ClockArrowUp, BellOff, CalendarDays, Check, ChevronDown, Crosshair, EyeOff, FastForward, MousePointer2, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { useEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { Timeframe } from '../../api/types'
import { useAppearance } from '../../store/appearance'
import { useStation } from '../../store/workstation'
import { ReplayController } from './ReplayController'
import { useReplayPopup } from './useReplayPopup'
import { replayEngine, SPEEDS } from '../../replay/replay-engine'
import { availableReplayStepTimeframes, type ReplayStepTimeframe } from '../../replay/timeframe'
import { addSessionCalendarDays, sessionDateValue, sessionOpenTimestamp, sessionTimeTimestamp } from '../../replay/session-date'
import { useReplaySelector } from '../../replay/use-replay'
import { useEvalStore } from '../../store/eval-store'
import { useSealedSessions } from '../sessions/session-library'
import { useUiStore } from '../../store/ui-store'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { chartTimezoneDateValue, formatChartTime, timezoneLabel } from '../../replay/chart-timezone'
import { intervalLabel } from '../../replay/timeframe-preferences'
import { ChartWorkspaceControls } from '../chart/ChartWorkspaceControls'

function SpeedMenu({ speed, disabled }: { speed: number; disabled: boolean }) {
  const menu = useReplayPopup()
  return <div ref={menu.layer} className="relative shrink-0">
    <button type="button" ref={menu.trigger} className="rc-speed-picker" disabled={disabled}
      aria-label="Replay speed" title="Replay speed" aria-expanded={menu.open} aria-haspopup="dialog" onClick={menu.toggle}>
      {speed}×<ChevronDown size={12} aria-hidden />
    </button>
    {menu.open && <div className="rc-popup rc-speeds" role="dialog" aria-label="Replay speed" ref={menu.panel}>
      {SPEEDS.map(value => <button key={value} type="button" aria-pressed={speed === value} onClick={() => {
        replayEngine.setSpeed(value)
        menu.close()
      }}>{value}×</button>)}
    </div>}
  </div>
}

function formatNewsCountdown(deltaSec: number): string {
  const clamped = Math.max(0, Math.floor(deltaSec))
  const hours = Math.floor(clamped / 3600)
  const mins = Math.floor((clamped % 3600) / 60)
  if (hours > 0) return `${hours}h ${mins}m`
  if (mins > 0) return `${mins}m`
  return `${clamped}s`
}

interface TransportButtonProps {
  label: string
  shortcut: string
  onClick: () => void
  children: ReactNode
  disabled?: boolean
  className?: string
}

function TransportButton({ label, shortcut, onClick, children, disabled = false, className = '' }: TransportButtonProps) {
  return <button type="button" disabled={disabled} onClick={onClick} className={`replay-icon-button disabled:cursor-not-allowed disabled:opacity-30 ${className}`} aria-label={`${label} (${shortcut})`} title={`${label} · ${shortcut}`}>{children}</button>
}

interface ReplayDatePickerProps {
  date: string
  min: string
  disabled: boolean
  onSelect: (date: string) => void
}

function ReplayDatePicker({ date, min, disabled, onSelect }: ReplayDatePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const openPicker = (): void => {
    const input = inputRef.current
    if (!input) return
    try {
      if (typeof input.showPicker === 'function') input.showPicker()
      else input.click()
    } catch {
      input.click()
    }
  }

  return (
    <div className="relative">
      <button type="button" disabled={disabled} onClick={openPicker} aria-label={`Choose replay date${date ? `, current date ${date}` : ''}`} title={`Choose replay date · ${date || 'No date'}`} className="rc-date">
        <CalendarDays size={16} />
        <span className="font-mono">{date || 'Choose date'}</span>
      </button>
      <input
        ref={inputRef}
        aria-hidden="true"
        tabIndex={-1}
        disabled={disabled}
        type="date"
        value={date}
        min={min || undefined}
        onChange={(event) => { if (!disabled && event.target.value) onSelect(event.target.value) }}
        className="pointer-events-none absolute left-0 top-0 size-px opacity-0"
      />
    </div>
  )
}

interface ReplayIntervalMenuProps {
  disabled: boolean
  value: ReplayStepTimeframe
  options: readonly ReplayStepTimeframe[]
}

function ReplayIntervalMenu({ disabled, value, options }: ReplayIntervalMenuProps) {
  const { layer, trigger, panel, open, toggle, close } = useReplayPopup()
  const selectInterval = (timeframe: ReplayStepTimeframe): void => {
    replayEngine.setStepTimeframe(timeframe)
    close()
  }

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')]
    if (options.length === 0) return
    event.preventDefault()
    const current = Math.max(0, options.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLElement))
    const columns = 2
    const delta = event.key === 'ArrowDown' ? columns
      : event.key === 'ArrowUp' ? -columns
        : event.key === 'ArrowRight' ? 1
          : event.key === 'ArrowLeft' ? -1
            : 0
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? options.length - 1
        : (current + delta + options.length) % options.length
    options[next]?.focus()
  }

  return (
    <div ref={layer} className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-label="Replay interval"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        title="Replay interval"
        className="rc-interval border border-transparent text-ui-control font-medium"
      >
        <span>{intervalLabel(value)}</span>
        <ChevronDown aria-hidden="true" className={`text-muted transition-transform duration-100 ${open ? 'rotate-180' : ''}`} size={12} strokeWidth={1.8} />
      </button>

      {open ? (
        <div
          ref={panel}
          role="listbox"
          aria-label="Replay intervals"
          onKeyDown={moveFocus}
          className="rc-popup grid w-36 grid-cols-2 gap-1"
        >
          {options.map((timeframe) => {
            const selected = timeframe === value
            return (
              <button
                key={timeframe}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => selectInterval(timeframe)}
                disabled={disabled}
                className="flex items-center justify-between text-ui-control font-medium text-muted aria-selected:bg-active/15 aria-selected:text-active-bright"
              >
                {intervalLabel(timeframe)}
                <Check aria-hidden="true" className={selected ? 'opacity-100' : 'opacity-0'} size={12} strokeWidth={2} />
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

interface JumpProps {
  cursor: number
  zone: string
  selecting: boolean
}

function SessionJumps({ cursor, zone, selecting }: JumpProps) {
  const { layer, trigger, panel, open, toggle, close } = useReplayPopup()
  function jump(hour: number, minute: number, nextDay = false) {
    if (!cursor || selecting) return
    const current = sessionDateValue(cursor, zone)
    const today = sessionTimeTimestamp(current, hour, minute, zone)
    let target = today
    if (nextDay || (today !== null && today <= cursor)) {
      const following = addSessionCalendarDays(current, 1, true)
      target = following ? sessionTimeTimestamp(following, hour, minute, zone) : null
    }
    close()
    if (target !== null) void replayEngine.seek(target)
  }
  return <div ref={layer} className="relative">
    <button ref={trigger} type="button" className="rc-jump" aria-label="Jump to session time" disabled={selecting || !cursor}
      aria-expanded={open} aria-haspopup="dialog" title="Jump to session time" onClick={toggle}>
      <ClockArrowUp size={16} />Jump<ChevronDown size={12} />
    </button>
    {open && <div ref={panel} role="dialog" aria-label="Jump to session time" className="rc-popup w-44">
      <div role="group" aria-label="Session quick jumps" className="grid">
        <button type="button" disabled={selecting} onClick={() => jump(6, 0)} title="Jump to 06:00 NY (London/Pre-NY base)">06:00</button>
        <button type="button" disabled={selecting} onClick={() => jump(9, 30)} title="Jump to 09:30 NY (RTH Open)">09:30</button>
        <button type="button" disabled={selecting} onClick={() => jump(9, 30, true)} title="Jump to next trading day 09:30 NY">
          <FastForward size={14} />Next Day
        </button>
      </div>
    </div>}
  </div>
}

interface ReplayBarProps {
  minimumTimeframe?: Timeframe
}

export function ReplayBar({ minimumTimeframe = '1m' }: ReplayBarProps) {
  // cursorTs genuinely ticks with replay; everything else here is
  // transport state, so selecting keeps unrelated snapshot churn out.
  const replay = useReplaySelector((snapshot) => ({
    replayMode: snapshot.replayMode,
    sessionTz: snapshot.symbol?.sessionTz ?? '',
    sessionId: snapshot.sessionId,
    cursorTs: snapshot.cursorTs,
    playing: snapshot.playing,
    speed: snapshot.speed,
    stepTimeframe: snapshot.stepTimeframe,
    status: snapshot.status,
    error: snapshot.error,
  }))
  const sealed = useSealedSessions(ids => !!replay.sessionId && ids.has(replay.sessionId))
  const evalLocked = useEvalStore((state) => state.phase === 'running') || challengeRoute || sealed
  const { interfaceMode } = useAppearance()
  const { controller } = useStation()
  const minimal = controller === 'minimal'
  const advanced = controller === 'advanced'
  const followLatest = useUiStore((state) => state.followLatest)
  const setFollowLatest = useUiStore((state) => state.setFollowLatest)
  const blindReplay = useUiStore((state) => state.blindReplay) || sealed || challengeRoute
  const newsAutoPause = useUiStore((state) => state.newsAutoPause)
  const setNewsAutoPause = useUiStore((state) => state.setNewsAutoPause)
  const upcomingHigh = useUiStore((state) => state.blindReplay ? null : state.upcomingHighImpactEvent)
  const { state: chartWorkspace } = useChartWorkspace()
  const replayIntervals = useMemo(() => availableReplayStepTimeframes(minimumTimeframe), [minimumTimeframe])
  useEffect(() => {
    const minimum = replayIntervals[0]
    if (minimum && replay.stepTimeframe && !replayIntervals.includes(replay.stepTimeframe)) replayEngine.setStepTimeframe(minimum)
  }, [replay.stepTimeframe, replayIntervals])
  if (replay.replayMode === 'inactive') return null

  const selecting = replay.replayMode === 'selecting'
  const date = !blindReplay && !evalLocked && replay.cursorTs ? chartTimezoneDateValue(replay.cursorTs, chartWorkspace.timezone) : ''
  const time = replay.cursorTs ? formatChartTime(replay.cursorTs, chartWorkspace.timezone, false, true) : 'No replay time'
  const newsDelta = upcomingHigh && replay.cursorTs ? upcomingHigh.ts - replay.cursorTs : null
  const notice = replay.error && replay.status !== 'error' ? <div role="status" className="rc-notice text-loss-bright">
    {blindReplay ? 'Replay notice: turn off Blind Replay to see details.' : replay.error}
  </div> : null
  const start = !evalLocked && <button type="button" className="rc-start" onClick={() => replayEngine.beginReplaySelection()}
    title="Select replay start bar" aria-label={selecting ? 'Waiting for replay bar selection' : 'Select replay start bar'} aria-pressed={selecting}>
    <MousePointer2 size={16} /><span>Bar replay</span>
  </button>
  const calendar = !evalLocked && !blindReplay && <ReplayDatePicker date={date} min="" disabled={selecting} onSelect={nextDate => {
    const targetTs = sessionOpenTimestamp(nextDate, replay.sessionTz || 'UTC')
    if (targetTs !== null) void replayEngine.seek(targetTs)
  }} />
  const follow = <button type="button" aria-label="Follow latest bar" aria-pressed={followLatest} className="rc-follow"
    title={followLatest ? 'Follow latest bar: ON' : 'Follow latest bar: OFF (click to snap & follow)'}
    onClick={() => { setFollowLatest(!followLatest); if (!followLatest) replayEngine.focusCursor() }}>
    <Crosshair size={16} /><span>Follow</span>
  </button>
  const news = !blindReplay && !selecting && upcomingHigh && newsDelta !== null && newsDelta > 0 && <button
    type="button" aria-pressed={newsAutoPause} onClick={() => setNewsAutoPause(!newsAutoPause)}
    title={`${upcomingHigh.country} High Impact: ${upcomingHigh.title} (in ${formatNewsCountdown(newsDelta)}). Click to ${newsAutoPause ? 'disable' : 'enable'} auto-pause 5m before news.`}
    className={`rc-news ${newsDelta <= 900 ? 'text-loss-bright' : 'text-caution-bright'}`}>
    {newsAutoPause ? <Bell size={14} /> : <BellOff size={14} />}in {formatNewsCountdown(newsDelta)}
  </button>
  const jumps = !evalLocked && !blindReplay && <SessionJumps cursor={replay.cursorTs} zone="America/New_York" selecting={selecting} />
  const options = <>
    {!advanced && <div className="rc-extras"><ChartWorkspaceControls />{follow}{minimal && start}{minimal && calendar}{news}</div>}
    {minimal && <label className="flex items-center justify-between gap-2 px-2 py-1 text-ui-table">
      Replay interval
      <select className="field-input" value={replay.stepTimeframe} disabled={selecting || !replayIntervals.length}
        onChange={event => replayEngine.setStepTimeframe(event.currentTarget.value as ReplayStepTimeframe)}>
        {replayIntervals.map(interval => <option key={interval} value={interval}>{intervalLabel(interval)}</option>)}
      </select>
    </label>}
    {!blindReplay && <label className="flex items-center gap-2 px-2 py-1 text-ui-table text-muted">
      <input type="checkbox" className="accent-active" checked={newsAutoPause} onChange={event => setNewsAutoPause(event.target.checked)} />
      Pause 5 min before high-impact news
    </label>}
  </>
  return <ReplayController options={options} notice={notice} attentive={!!notice || selecting}>
    {selecting ? <span role="status" className="rc-guidance text-active-bright">Select a bar on the chart</span> :
      <div className="rc-clock">
        {blindReplay && <EyeOff size={14} aria-label="Blind replay" className="text-active-bright" />}
        <time className="font-mono font-semibold" dateTime={blindReplay || !replay.cursorTs ? undefined : new Date(replay.cursorTs * 1000).toISOString()}>
          {blindReplay && <span className="sr-only">BLIND · </span>}{time}
        </time>
        {advanced && <span className="text-ui-meta text-muted">{timezoneLabel(chartWorkspace.timezone)}</span>}
        <span className="sr-only">{replay.playing ? 'Playing' : 'Paused'}</span>
      </div>}
    <div className="rc-transport" role="group" aria-label="Replay transport">
      <TransportButton label="Previous replay interval" shortcut="Shift+←" disabled={selecting || evalLocked} onClick={() => replayEngine.stepBack()}><SkipBack size={16} /></TransportButton>
      <button type="button" disabled={selecting || (replay.status !== 'ready' && replay.status !== 'buffering')}
        onClick={() => replayEngine.togglePlay()} className="rc-play grid place-items-center rounded-control bg-active text-on-active hover:bg-[var(--ui-pressed)]"
        aria-label={replay.playing ? 'Pause replay (Space)' : 'Play replay (Space)'} title={replay.playing ? 'Pause · Space' : 'Play · Space'}>
        {replay.playing ? <Pause size={16} fill="currentColor" /> : <Play className="translate-x-px" size={16} fill="currentColor" />}
      </button>
      <TransportButton label="Next replay interval" shortcut="Shift+→" disabled={selecting} onClick={() => replayEngine.stepForward()}><SkipForward size={16} /></TransportButton>
    </div>
    {!minimal && <ReplayIntervalMenu disabled={selecting || replayIntervals.length === 0} value={replay.stepTimeframe} options={replayIntervals} />}
    {interfaceMode === 'minimal' ? <SpeedMenu speed={replay.speed} disabled={selecting} /> : <label className="rc-speed">
      <input type="range" min={SPEEDS[0]} max={SPEEDS[SPEEDS.length - 1]} step={1} value={replay.speed}
        disabled={selecting} aria-label="Replay speed" aria-valuetext={`${replay.speed} times per second`}
        onChange={event => replayEngine.setSpeed(Number(event.currentTarget.value))} className="cursor-pointer accent-active" />
      <output className="font-mono text-ui-table font-semibold text-active-bright" aria-hidden="true">{replay.speed}×</output>
    </label>}
    {!minimal && <div className="rc-extras">
      {start}{calendar}
      {advanced && <>
        {jumps}
        <ChartWorkspaceControls />{follow}{news}
      </>}
    </div>}
  </ReplayController>
}
