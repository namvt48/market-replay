// Collect in the replay path. Sorting, formatting and React updates happen only
// while the inspector is open. Never retain prices, symbols or replay times here.
const WINDOW = 120

export interface TimingSummary {
  n: number
  last: number | null
  p50: number | null
  p95: number | null
}

class Samples {
  private readonly values = new Float64Array(WINDOW)
  private count = 0

  record(ms: number): void {
    this.values[this.count++ % WINDOW] = ms
  }

  read(): TimingSummary {
    const n = Math.min(this.count, WINDOW)
    if (!n) return { n: 0, last: null, p50: null, p95: null }
    const sorted = this.values.slice(0, n).sort()
    return { n, last: this.values[(this.count - 1) % WINDOW],
      p50: sorted[Math.ceil(n / 2) - 1], p95: sorted[Math.ceil(n * .95) - 1] }
  }
}

export interface WorkerTiming {
  script: string
  elapsed: number
  reused?: number
}

const frames = new Samples()
const updates = new Samples()
const latency = new Samples()
const worker = new Samples()
const studies = new Map<string, Samples>()
let hits = 0, misses = 0, uncached = 0, reused = 0
let watchers = 0, handle = 0, intervals = 0
let previous: number | undefined, since: number | undefined, fps: number | undefined
let heap: number | undefined

function resetFrames(): void {
  previous = since = fps = undefined
  intervals = 0
}

// This browser-specific counter is optional and may include shared heaps.
function readHeap(): number | undefined {
  const bytes = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
  return bytes !== undefined && Number.isFinite(bytes) && bytes >= 0 ? bytes : undefined
}

function sampleFrame(now: number): void {
  if (previous !== undefined) {
    frames.record(now - previous)
    intervals++
  }
  since ??= now
  if (now - since >= 1000) {
    fps = 1000 * intervals / (now - since)
    heap = readHeap()
    since = now
    intervals = 0
  }
  previous = now
}

// Observe the existing playback loop. An idle chart must not schedule frames.
export function recordPlaybackFrame(now: number, first: boolean): void {
  if (watchers) return
  if (first) resetFrames()
  sampleFrame(now)
}

function frame(now: number): void {
  sampleFrame(now)
  handle = requestAnimationFrame(frame)
}

// The inspector also measures idle browser FPS while visible.
export function watchFrames(): () => void {
  if (++watchers === 1 && typeof requestAnimationFrame === 'function') {
    resetFrames()
    document.addEventListener('visibilitychange', resetFrames)
    handle = requestAnimationFrame(frame)
  }
  let active = true
  return () => {
    if (!active) return
    active = false
    if (--watchers === 0 && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(handle)
      document.removeEventListener('visibilitychange', resetFrames)
      resetFrames()
      heap = undefined
    }
  }
}

export function recordStudyLatency(ms: number): void { latency.record(ms) }
export function recordChartUpdate(ms: number): void { updates.record(ms) }

export function recordWorkerRun(run: WorkerTiming): void {
  worker.record(run.elapsed)
  let times = studies.get(run.script)
  if (!times) {
    times = new Samples()
    studies.set(run.script, times)
  }
  times.record(run.elapsed)
  if (run.reused === undefined) uncached++
  else if (run.reused > 0) {
    hits++
    reused += run.reused
  } else misses++
}

export function performanceSnapshot() {
  return {
    fps, heap: heap ?? readHeap(), hits, misses, uncached, reused,
    frame: frames.read(), chart: updates.read(), study: latency.read(), worker: worker.read(),
    studies: Array.from(studies, ([script, times]) => ({ script, ...times.read() }))
      .sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0)),
  }
}
