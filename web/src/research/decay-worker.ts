import { decay, type DecayInput } from './decay-core'

self.onmessage = ({ data }: MessageEvent<DecayInput>) => {
  try { self.postMessage({ value: decay(data) }) }
  catch (error) { self.postMessage({ error: String(error) }) }
}
