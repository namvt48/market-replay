import { evaluate, type RegistryInput } from './registry-core'

self.onmessage = ({ data }: MessageEvent<RegistryInput>) => {
  void evaluate(data).then(value => self.postMessage({ value }), error => self.postMessage({ error: String(error) }))
}
