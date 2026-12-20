import { provider, type Entry } from './provider'
import type { Header } from './manifest'

const meta = import.meta.glob<Header>('./installed/*/meta.json', {eager:true, import:'default'})
const data = import.meta.glob<string>('./installed/*/pack.json', {query:'?raw', import:'default'})
const entries: Entry[] = Object.entries(meta).map(([path,header]) => {
  const read = data[path.replace(/meta\.json$/,'pack.json')], digest = path.split('/')[2]
  if (!read) throw Error('Missing local replay pack')
  return {header, read, digest}
})
export const { feedStatus, feedExample, loadFeed } = provider(entries)
