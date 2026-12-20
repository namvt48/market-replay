import type { Row } from './metrics'

type Entry = Pick<Row, 'entryTs' | 'symbol' | 'id'>
const entries: Entry[] = []
self.onmessage = ({ data }: MessageEvent<Entry[] | null>) => {
  if (data) { entries.push(...data); return }
  const ids = Uint32Array.from(entries, (_, i) => i)
  ids.sort((i, j) => {
    const a = entries[i], b = entries[j]
    return a.entryTs - b.entryTs || a.symbol.localeCompare(b.symbol) || a.id.localeCompare(b.id)
  })
  self.postMessage(ids, { transfer: [ids.buffer] })
}
