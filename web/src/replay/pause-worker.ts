import { DetectorFeed, type WarmRequest } from './pause-history'

self.onmessage = async ({ data }: MessageEvent<WarmRequest>) => {
  try {
    const detector = await new DetectorFeed(data.symbol, data.step).warm(data.at, data.rule)
    if (detector.state.ts !== data.at) throw Error('Clock bar missing from history.')
    self.postMessage({ state: detector.state })
  } catch (error) { self.postMessage({ error: String(error) }) }
}
