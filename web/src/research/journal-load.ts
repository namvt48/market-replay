import type { Assignment, Batch, HistoryTrade } from './records'

export interface JournalLoad { sessions: Batch['session'][]; assignments: Assignment[] }
export type JournalPart =
  | { type: 'trades' | 'rewound'; index: number; rows: HistoryTrade[] }
  | { type: 'done'; changed: boolean[] }
  | { type: 'error'; error: string }

export async function loadJournalBatches(sessions: JournalLoad['sessions'], assignments: Assignment[], signal: AbortSignal) {
  signal.throwIfAborted()
  if (sessions.some(session => session.sealed)) throw new Error('Holdout sealed.')
  const worker = new Worker(new URL('./journal-load-worker.ts', import.meta.url), { type: 'module', name: 'journal-load' })
  const batches = sessions.map<Batch>(session => ({ session, trades: [], rewound: [], changed: false }))
  return new Promise<Batch[]>((resolve, reject) => {
    const cancel = () => fail(signal.reason)
    function close() {
      signal.removeEventListener('abort', cancel)
      worker.terminate()
    }
    function fail(error: unknown) { close(); reject(error) }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = event => fail(new Error(event.message || 'Could not start journal loader.'))
    worker.onmessageerror = () => fail(new Error('Could not read journal data.'))
    worker.onmessage = ({ data }: MessageEvent<JournalPart>) => {
      if (data.type === 'error') fail(new Error(data.error))
      else if (data.type === 'done') {
        data.changed.forEach((value, i) => { batches[i].changed = value })
        close()
        resolve(batches)
      } else batches[data.index][data.type].push(...data.rows)
    }
    try { worker.postMessage({ sessions, assignments } satisfies JournalLoad) }
    catch (error) { fail(error) }
  })
}
