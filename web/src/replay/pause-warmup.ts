import { createElement, useEffect, useState, useSyncExternalStore } from 'react'
import { useDisclosure } from '../components/trading/disclosure'
import { uiText } from '../locale/text'
import { challengeRoute } from '../research/challenge-guard'
import { conditions, historySize, type DetectorState } from './pause-detectors'
import { pauseStore, resetPausedFeed, seeded, seedPause, type PauseSettings } from './pause-rules'
import { useReplaySelector } from './use-replay'

export function PauseWarmup() {
  const settings = useSyncExternalStore(pauseStore.subscribe, pauseStore.get)
  return settings.rule ? createElement(ActiveWarmup, settings) : null
}

function ActiveWarmup({ rule, notice, revision }: PauseSettings) {
  const { blind, sealed, evaluation, id } = useDisclosure()
  const { symbol, cursor, playing, active } = useReplaySelector(s => ({ symbol: s.symbol,
    cursor: s.cursorTs, playing: s.playing, active: s.replayMode === 'active' && (s.status === 'ready' || s.status === 'buffering') }))
  const [status, setStatus] = useState('')
  const [message, setMessage] = useState('')
  const enabled = !!rule && active && !blind && !sealed && !evaluation && !challengeRoute
  const step = symbol?.ranges['5s'] ? 5 : 60
  const at = enabled && symbol && !seeded(symbol.symbol, id, cursor) && historySize(rule, step) > 300 ? cursor : 0
  useEffect(() => resetPausedFeed, [])
  useEffect(() => {
    if (!enabled) resetPausedFeed()
    if (!at || !symbol || !rule) { setStatus(''); return }
    setStatus('Preparing pause rules…')
    const failed = () => setStatus('History unavailable. Reapply or disable pause rules before playing.')
    let worker: Worker
    try {
      worker = new Worker(new URL('./pause-worker.ts', import.meta.url), { type: 'module', name: 'pause-history' })
      worker.onerror = failed
      worker.onmessage = ({ data }: MessageEvent<{ state?: DetectorState }>) => {
        if (!data.state || data.state.ts !== at) { failed(); return }
        seedPause(symbol.symbol, id, step, data.state, revision)
        setStatus('')
      }
      worker.postMessage({ symbol: symbol.symbol, at, rule, step })
    } catch { failed() }
    return () => worker?.terminate()
  }, [enabled, at, symbol, id, step, rule, revision])
  const hit = enabled && !playing && symbol && seeded(symbol.symbol, id, cursor) && notice?.bar.ts === cursor ? notice : undefined
  useEffect(() => {
    if (!hit || !rule) { setMessage(''); return }
    const reasons = hit.reasons.map(k => k === 'book' ? rule.book?.name : uiText(conditions[k]))
    setMessage(uiText('Auto-paused') + ' · ' + reasons.join(' + '))
    const timer = setTimeout(() => setMessage(''), 6000)
    return () => clearTimeout(timer)
  }, [hit, rule])
  if (!enabled || !(status || hit && message)) return null
  return createElement('span', { className: 'station-notice break-words', role: 'status' }, status ? uiText(status) : message)
}
