import { uploadJournalImage } from '../api/client'
import { withTimeout } from '../store/preference-sync'
import type { ReviewDocument } from '../store/review-store'

const raster = /^data:(image\/(?:jpeg|png|webp|gif));base64,/
const inlineRaster = /data:image\/(?:jpeg|png|webp|gif);base64,[a-zA-Z0-9+/]+=*/g
const maxBytes = 10 * 1024 * 1024

function imageFile(source: string): File {
  const header = raster.exec(source)
  if (!header || source.length - header[0].length > 4 * Math.ceil(maxBytes / 3)) {
    throw new Error('Use a PNG, JPEG, WebP or GIF up to 10 MiB.')
  }
  const binary = atob(source.slice(header[0].length))
  if (binary.length > maxBytes) throw new Error('Image exceeds 10 MiB.')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], 'review.' + header[1].slice(6), { type: header[1] })
}

export function pendingImage(document: ReviewDocument): string | undefined {
  const capture = document.screenshots.find((image) => raster.test(image.dataUrl))
  return capture?.dataUrl ?? document.note.matchAll(inlineRaster).next().value?.[0]
}

export async function uploadReviewImage(sessionId: string, source: string): Promise<string> {
  const id = await withTimeout(uploadJournalImage(sessionId, imageFile(source)), 20_000, 'Image upload timed out.')
  if (!/^[\w-]+$/.test(id)) throw new Error('Invalid journal image ID.')
  return '/api/v1/images/' + id
}

// Apply an upload receipt to the latest edit, never the stale note captured
// when the request started. A removed image stays removed.
export function linkImage(document: ReviewDocument, source: string, url: string): ReviewDocument {
  const note = document.note.replace(inlineRaster, (data) => data === source ? url : data)
  const screenshots = document.screenshots.map((image) => image.dataUrl === source ? { ...image, dataUrl: url } : image)
  return { ...document, note, screenshots }
}
