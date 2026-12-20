import { listJournalImages } from '../../api/client'
import { loadCatalog } from '../../research/records'
import { recordedEvents, type HistoryRequest, type HistoryResponse } from './timeline-events'

async function load(request: HistoryRequest): Promise<HistoryResponse> {
  // Re-check the persisted disclosure flag: the local session shelf can be
  // stale when a holdout was assigned from a different tab.
  const { sessions, plans } = await loadCatalog()
  const owner = sessions.find(s => s.id === request.session)
  if (!owner || owner.sealed || owner.kind !== 'replay') return { blocked: true, events: [] }
  try {
    const images = await listJournalImages(request.session)
    return { events: recordedEvents(request, images, plans) }
  } catch {
    return { events: recordedEvents(request, [], plans), warning: 'Order frames unavailable. Refresh to retry.' }
  }
}

self.onmessage = async ({ data }: MessageEvent<HistoryRequest>) => {
  try { self.postMessage(await load(data)) }
  catch { self.postMessage({ blocked: true, warning: 'Cannot verify session access. Refresh to retry.', events: [] }) }
}
