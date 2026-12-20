import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchEconWeek } from '../../api/client'
import type { EconEventView } from '../../api/types'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import type { EconomicEventMarker } from '../../replay/chart-adapter'
import { DEFAULT_CHART_TIMEZONE, chartTimezoneDisplayTimestamp, chartTimezoneIntlContext, chartTimezoneQueryValue } from '../../replay/chart-timezone'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { useUiStore } from '../../store/ui-store'
import { economicCalendarWeekKey } from './calendar-week'

const IMPORTANCE_RANK = { none: 0, low: 1, medium: 2, high: 3 } as const

function toMarkers(
  events: readonly EconEventView[],
  cursorTs: number,
  minImportance: '' | 'medium' | 'high',
  country: string,
): EconomicEventMarker[] {
  const minimumRank = minImportance ? IMPORTANCE_RANK[minImportance] : 0
  // Fetch/merge stores events in timestamp/id order. Array.filter preserves
  // that order, so cursor-only updates must not sort the same list again.
  const ordered = events
    .filter((event) => (!country || event.country === country) && IMPORTANCE_RANK[event.importance] >= minimumRank)
  const nextTime = ordered.find((event) => event.ts > cursorTs)?.ts ?? null
  return ordered.map((event) => ({
    id: event.id,
    time: event.ts,
    country: event.country,
    currency: event.currency,
    title: event.title,
    importance: event.importance,
    state: event.ts <= cursorTs ? 'past' : event.ts === nextTime ? 'next' : 'scheduled',
  }))
}

/**
 * Keeps the chart annotation layer synchronized even when the Calendar tab
 * is closed. Fetching is keyed by local Monday, so replay frames never turn
 * into a request loop.
 */
export function EconomicCalendarChartSync(): React.ReactNode {
  const blind = useUiStore((state) => state.blindReplay)
  // Unmount the publisher: abort both week requests and discard queued auto-pauses.
  return blind ? null : <CalendarMarkerPublisher />
}

function CalendarMarkerPublisher(): React.ReactNode {
  const replay = useReplaySelector((snapshot) => ({ cursorTs: snapshot.cursorTs, playing: snapshot.playing }))
  const { state: chartWorkspace } = useChartWorkspace()
  const chartTimezone = chartWorkspace.timezone ?? DEFAULT_CHART_TIMEZONE
  const calendarTimeZone = chartTimezoneQueryValue(chartTimezone)
  const intlContext = chartTimezoneIntlContext(chartTimezone)
  const importance = useUiStore((state) => state.calendarImportance)
  const country = useUiStore((state) => state.calendarCountry)
  const newsAutoPause = useUiStore((state) => state.newsAutoPause)
  const autoPausedEventIdRef = useRef<string | null>(null)
  const cursorRef = useRef(replay.cursorTs)
  cursorRef.current = replay.cursorTs
  const weekKey = economicCalendarWeekKey(
    chartTimezoneDisplayTimestamp(replay.cursorTs, chartTimezone),
    intlContext.timeZone,
  )
  const [events, setEvents] = useState<EconEventView[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!weekKey) {
      setEvents([])
      setError(null)
      return
    }
    const controller = new AbortController()
    const requestCursor = cursorRef.current
    setEvents([])
    setError(null)
    const queryFilters = {
      minImportance: importance || undefined,
      countries: country ? [country] : undefined,
    }
    void fetchEconWeek({
      at: requestCursor,
      cursorTs: requestCursor,
      timeZone: calendarTimeZone,
      ...queryFilters,
    }, controller.signal)
      .then(async (week) => {
        if (controller.signal.aborted) return
        setEvents([...week.events].sort((left, right) => left.ts - right.ts || left.id.localeCompare(right.id)))
        const followingWeek = await fetchEconWeek({
          at: week.weekEnd,
          cursorTs: requestCursor,
          timeZone: calendarTimeZone,
          ...queryFilters,
        }, controller.signal)
        if (controller.signal.aborted) return
        const byId = new Map([...week.events, ...followingWeek.events].map((event) => [event.id, event]))
        setEvents([...byId.values()].sort((left, right) => left.ts - right.ts || left.id.localeCompare(right.id)))
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setEvents([])
        setError(reason instanceof Error && reason.message ? reason.message : 'Economic-event markers could not be loaded.')
      })
    return () => controller.abort()
  }, [calendarTimeZone, country, importance, weekKey])

  const markers = useMemo(
    () => toMarkers(events, replay.cursorTs, importance, country),
    [country, events, importance, replay.cursorTs],
  )
  useEffect(() => { replayEngine.setEconomicEventMarkers(markers) }, [markers])
  useEffect(() => () => replayEngine.setEconomicEventMarkers([]), [])

  // Publish upcoming high-impact news within 6h to UI store + optional 5m auto-pause.
  const upcomingHigh = useMemo(() => {
    if (!replay.cursorTs) return null
    const next = events.find(
      (event) =>
        event.importance === 'high' &&
        event.ts > replay.cursorTs &&
        event.ts - replay.cursorTs <= 6 * 3600,
    )
    return next ? { id: next.id, title: next.title, ts: next.ts, country: next.country } : null
  }, [events, replay.cursorTs])

  useEffect(() => {
    useUiStore.getState().setUpcomingHighImpactEvent(upcomingHigh)
  }, [upcomingHigh])

  useEffect(() => () => useUiStore.getState().setUpcomingHighImpactEvent(null), [])

  useEffect(() => {
    if (!newsAutoPause || !replay.playing || !upcomingHigh || useUiStore.getState().blindReplay) return
    const delta = upcomingHigh.ts - replay.cursorTs
    if (delta > 0 && delta <= 300 && autoPausedEventIdRef.current !== upcomingHigh.id) {
      autoPausedEventIdRef.current = upcomingHigh.id
      replayEngine.pause()
    }
  }, [newsAutoPause, replay.cursorTs, replay.playing, upcomingHigh])

  return error ? <span className="sr-only" role="status">{error}</span> : null
}
