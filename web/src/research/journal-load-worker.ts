import { loadBatches } from './records'
import type { JournalLoad, JournalPart } from './journal-load'

const send = (part: JournalPart) => self.postMessage(part)
self.onmessage = async ({ data }: MessageEvent<JournalLoad>) => {
  try {
    const batches = await loadBatches(data.sessions, data.assignments, new AbortController().signal)
    batches.forEach((batch, index) => {
      if (batch.rewound.some(t => t.sessionId !== batch.session.id) || batch.trades.some(t => t.sessionId !== batch.session.id ||
        (batch.session.kind !== 'live' && t.exitTs > batch.session.cursorTs))) {
        throw new Error('Journal no longer matches this session. Refresh the source.')
      }
      for (const type of ['trades', 'rewound'] as const) {
        const trades = batch[type]
        for (let i = 0; i < trades.length; i += 1024) send({ type, index, rows: trades.slice(i, i + 1024) })
      }
    })
    send({ type: 'done', changed: batches.map(batch => batch.changed) })
  } catch (error) { send({ type: 'error', error: String(error) }) }
}
