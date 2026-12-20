import { useEffect, useState } from 'react'

export type ResourceState<T> =
  | { status: 'idle' | 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error'; error: Error; retry: () => void }

export function useAnalyticsResource<T>(enabled: boolean, load: (signal: AbortSignal) => Promise<T>): ResourceState<T> {
  const [state, setState] = useState<{ load: typeof load; attempt: number; result: ResourceState<T> }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!enabled) { setState(undefined); return }
    const controller = new AbortController()
    function finish(result: ResourceState<T>) {
      if (!controller.signal.aborted) setState({ load, attempt, result })
    }
    void load(controller.signal).then(
      data => finish({ status: 'success', data }),
      (reason: unknown) => {
        finish({ status: 'error', error: reason instanceof Error ? reason : new Error('Analytics request failed'), retry: () => setAttempt((current) => current + 1) })
      },
    )
    return () => controller.abort()
  }, [attempt, enabled, load])
  if (!enabled) return { status: 'idle' }
  return state?.load === load && state.attempt === attempt ? state.result : { status: 'loading' }
}
