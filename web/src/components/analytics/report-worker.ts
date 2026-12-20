import { calculate, type Job, type Input } from './report-jobs'
import { Parts, split, type Packet } from './report-parts'

const parts = new Parts()
const send = (part: Packet) => self.postMessage(part)
type Message = Extract<Packet, { type: 'append' }> | { type: 'run'; job: Job; value: unknown }
self.onmessage = async ({ data }: MessageEvent<Message>) => {
  try {
    if (data.type === 'append') { parts.append(data); return }
    const input = parts.join(data.value) as Input<Job>
    const result = await calculate(data.job, input, new AbortController().signal)
    send({ type: 'result', value: split(result, send) })
  } catch (error) {
    const status = error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : undefined
    send({ type: 'error', message: error instanceof Error ? error.message : String(error), status })
  }
}
