import { useCallback } from 'react'
import type { Input, Job, Output } from './report-jobs'
import { useAnalyticsResource } from './use-analytics-resource'

import { Parts, split, type Packet } from './report-parts'

export async function runReport<K extends Job>(job: K, input: Input<K>, signal: AbortSignal): Promise<Output<K>> {
  signal.throwIfAborted()
  if (typeof Worker === 'undefined') {
    const { calculate } = await import('./report-jobs')
    signal.throwIfAborted()
    return calculate(job, input, signal)
  }
  const worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module', name: 'analytics-' + job })
  return new Promise<Output<K>>((resolve, reject) => {
    const parts = new Parts()
    const cancel = () => fail(signal.reason)
    const close = () => { signal.removeEventListener('abort', cancel); worker.terminate() }
    function fail(error: unknown) { close(); reject(error) }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = event => fail(new Error(event.message || 'Could not start analytics worker.'))
    worker.onmessageerror = () => fail(new Error('Could not read analytics report.'))
    worker.onmessage = ({ data }: MessageEvent<Packet>) => {
      if (data.type === 'error') fail(Object.assign(new Error(data.message), { status: data.status }))
      else if (data.type === 'append') parts.append(data)
      else { close(); resolve(parts.join(data.value) as Output<K>) }
    }
    const chunks: Packet[] = []
    const value = split(input, part => chunks.push(part))
    async function send() {
      let deadline = performance.now() + 5
      for (const chunk of chunks) {
        if (signal.aborted) return
        worker.postMessage(chunk)
        if (performance.now() >= deadline) {
          await new Promise(resolve => setTimeout(resolve, 0))
          deadline = performance.now() + 5
        }
      }
      if (!signal.aborted) worker.postMessage({ type: 'run', job, value })
    }
    void send().catch(fail)
  })
}

export function useReport<K extends Job>(job: K, input: Input<K>) {
  const load = useCallback((signal: AbortSignal) => runReport(job, input, signal), [job, input])
  return useAnalyticsResource(true, load)
}
