import { z } from 'zod'
import { preferenceStorage } from '../store/preference-sync'
import { Detector, historySize, keys, type DetectorState, type Hit, type RuleSet } from './pause-detectors'
import type { ReplaySnapshot } from './replay-engine'
import type { BarSource } from './bar-source'

const storage = 'market-replay:pause-rules:v1'
const condition = z.enum(keys)
const schema = z.object({
  timeframe: z.enum(['native','1m']), mode: z.enum(['AND','OR']), terms: z.array(condition).max(keys.length),
  volume: z.number().int().nonnegative().max(1e11), minutes: z.number().int().min(1).max(120),
  direction: z.enum(['long','short']), book: z.object({ id: z.string().min(1).max(100),
    name: z.string().min(1).max(8300), checks: z.array(condition).min(1).max(30) }).optional(),
}).refine(r => r.terms.length > 0 || r.book)

export function readPauseRule(): RuleSet | undefined {
  const raw = preferenceStorage.getItem(storage)
  if (raw) return schema.parse(JSON.parse(raw))
}
export interface PauseSettings { rule?: RuleSet; warning?: string; notice?: Hit; revision: number }
function initial(): PauseSettings {
  try { return { rule: readPauseRule(), revision: 0 } }
  catch { return { warning: 'Saved pause rules could not be read. Apply a new rule.', revision: 0 } }
}
interface Scan { symbol: string; session: string | null; detector: Detector; hit?: Hit }
let settings = initial()
let committed: Scan | undefined
let staged: Scan | undefined
const listeners = new Set<() => void>()
export const pauseStore = {
  get: () => settings,
  subscribe(notify: () => void) { listeners.add(notify); return () => { listeners.delete(notify) } },
}
function publish(next: PauseSettings) {
  settings = next
  listeners.forEach(fn => fn())
}
export function applyPauseRule(rule?: RuleSet) {
  if (rule) {
    const raw = JSON.stringify(schema.parse(rule))
    preferenceStorage.setItem(storage, raw)
    if (preferenceStorage.getItem(storage) !== raw) throw Error('Rule storage unavailable')
  } else preferenceStorage.removeItem(storage)
  committed = staged = undefined
  publish({ rule, revision: settings.revision + 1 })
}
export function resetPausedFeed() {
  committed = staged = undefined
  if (settings.notice) publish({ ...settings, notice: undefined })
}
export function seedPause(symbol: string, session: string | null, step: number, state: DetectorState, revision: number) {
  if (!settings.rule || revision !== settings.revision) return
  committed = { symbol, session, detector: new Detector(settings.rule, step, state) }
}
export function seeded(symbol: string, session: string | null, cursor: number) {
  return committed?.symbol === symbol && committed.session === session && committed.detector.state.ts === cursor
}

// Stage only a bounded forward prefix. A slow peer, aborted indicator frame or
// seek must never commit the speculative detector or expose its pause reason.
export function pauseTarget(source: BarSource, index: number, steps: number, snapshot: ReplaySnapshot): number {
  staged = undefined
  const { rule } = settings
  const { symbol, sessionId, cursorTs } = snapshot
  if (!rule || !symbol || snapshot.replayMode !== 'active') return steps
  const step = symbol.ranges['5s'] ? 5 : 60
  const size = historySize(rule, step)
  let detector: Detector
  if (seeded(symbol.symbol, sessionId, cursorTs)) detector = committed!.detector.fork()
  else {
    if (size > 300) return 0
    detector = new Detector(rule, step)
    for (let i = Math.max(0, index - size + 1); i <= index; i++) detector.push(source.at(i)!, true)
  }
  const end = Math.min(index + steps, source.count - 1)
  staged = { symbol: symbol.symbol, session: sessionId, detector }
  for (let i = index + 1; i <= end; i++) {
    const hit = detector.push(source.at(i)!)
    if (hit) { staged.hit = hit; return i - index }
  }
  return steps
}
export function commitPause(snapshot: ReplaySnapshot): boolean {
  const scan = staged
  staged = undefined
  if (!scan || scan.symbol !== snapshot.symbol?.symbol || scan.session !== snapshot.sessionId ||
      scan.detector.state.ts !== snapshot.cursorTs || snapshot.replayMode !== 'active') return false
  committed = scan
  if (scan.hit || settings.notice) publish({ ...settings, notice: scan.hit })
  return !!scan.hit
}
