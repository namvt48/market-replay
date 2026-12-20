import { useEffect, useState } from 'react'

interface Result<I, O> { input: I; value?: O; error?: string }

// Each worker owns its feed requests and calculation. Do not paint a previous
// cursor or cohort for even the render before the old effect is cleaned up.
export function useReviewWorker<I, O>(create: () => Worker, input: I | undefined) {
  const [result, setResult] = useState<Result<I, O>>()
  useEffect(() => {
    if (!input) return
    const request = input
    let worker: Worker | undefined
    function finish(data: Pick<Result<I, O>, 'value' | 'error'>) {
      setResult({ input: request, ...data })
      worker?.terminate()
    }
    try {
      worker = create()
      worker.onmessage = event => finish(event.data)
      worker.onerror = event => finish({ error: event.message || 'Could not load review worker.' })
      worker.onmessageerror = () => finish({ error: 'Could not read review results.' })
      worker.postMessage(input)
    } catch (error) { finish({ error: String(error) }) }
    return () => { worker?.terminate() }
  }, [create, input])
  return input && result?.input === input ? result : undefined
}
