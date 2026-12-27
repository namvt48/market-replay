import type { LocalIndicatorRun } from './local-indicator-engine'
import { incrementalStudy } from './incremental-indicators'
import type { WorkerTiming } from './performance-monitor'
import { trueVisionDescriptors } from './truevision/registry'
import { runCaptured } from './truevision/run-captured'
import { warmFlowDay } from './truevision/feed-flow/fxr'

const trueVision = new Map(trueVisionDescriptors.map((study) => [study.id, study]))

type WorkerMessage = { id: number; type: 'list' } | { id: number; type: 'run'; payload: LocalIndicatorRun }
  | { type: 'warm-flow'; symbol: string; tick: number; minute: number }

// Reject the entire run rather than trimming its output: a future input can
// already have changed a historical level, alert, or screen-space drawing.
function checkInput({ context, script }: LocalIndicatorRun): number {
  const extra = context.supplemental
  const cutoff = extra?.cursorTs
  if (!extra || typeof cutoff !== 'number' || !Number.isFinite(cutoff)) throw new Error(`${script}: missing replay cursor`)
  for (const rows of [context.bars, context.dailyBars, extra.minuteBars, extra.weeklyBars, extra.peerBars, extra.vixRows]) {
    if (rows === undefined) continue
    if (!Array.isArray(rows)) throw new Error(`${script}: invalid input history`)
    for (const row of rows) {
      const time: unknown = Array.isArray(row) ? row[0] : row?.time
      if (typeof time !== 'number' || !Number.isFinite(time) || time > cutoff) throw new Error(`${script}: invalid or future input bar`)
    }
  }
  return cutoff
}

async function runStudy(payload: LocalIndicatorRun) {
  const { script, context } = payload
  const study = trueVision.get(script)
  if (!study) throw new Error(`Unknown local indicator: ${script}`)
  const cutoff = checkInput(payload)
  const start = performance.now()
  const cached = incrementalStudy(study, context)
  const result = cached?.value ?? await runCaptured(study, context)
  const timing: WorkerTiming = { script, elapsed: performance.now() - start, reused: cached?.reused }
  const outside = (time: number) => !Number.isFinite(time) || time > cutoff
  if ((result.alert && outside(result.alert.time)) || result.plots.some(point => outside(point.time)) ||
    result.draws.some(draw => outside(draw.t0) || (draw.t1 !== undefined && outside(draw.t1)))) {
    throw new Error(`${script}: invalid or future study output`)
  }
  return { value: result, timing }
}

self.addEventListener('message', async ({ data }: MessageEvent<WorkerMessage>) => {
  if (data.type === 'warm-flow') {
    warmFlowDay(data.symbol, data.tick, data.minute)
    return
  }
  const { id } = data
  try {
    if (data.type === 'list') self.postMessage({ id, value: trueVisionDescriptors })
    else self.postMessage({ id, ...await runStudy(data.payload) })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
