/** Một cửa sổ trtrade bất biến suốt vòng đời process; cache thuộc riêng worker hoặc menu. */
export interface Snapshot { observed: number; data: unknown }
export type Coverage = [symbol: string, kind: string, day: string, first: number, last: number, parts?: number]
const prefix = '/api/v1/trtrade'
const date = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/
const symbols = new Set(['NQ', 'ES', 'QQQ'])
const kinds = new Set(['big', 'ticks', 'heat', 'levels', 'smile', 'gex', 'dark', 'drift', 'spot', 'ivwalls', 'premium'])
const maxFile = 32 << 20, budget = 128 << 20
const cache = new Map<string, { pending: Promise<Snapshot[]>; bytes: number }>()
let bytes = 0
let index: Promise<Coverage[]> | undefined

async function request(path: string) {
  const response = await fetch(path, { mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (response.status === 404) return
  if (!response.ok) throw Error('trtrade: HTTP ' + response.status)
  const text = await response.text()
  if (text.length > maxFile) throw Error('Oversized trtrade archive')
  const rows: unknown = JSON.parse(text)
  return { rows, size: text.length }
}

export function readCoverage(): Promise<Coverage[]> {
  index ??= request(prefix).then(result => {
    const rows = result ? result.rows : []
    if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && (row.length === 5 ||
      (row.length === 6 && Number.isSafeInteger(row[5]) && row[5] > 0 && row[5] <= 512)) &&
      symbols.has(row[0]) && kinds.has(row[1]) && typeof row[2] === 'string' && date.test(row[2]) &&
      Number.isFinite(row[3]) && Number.isFinite(row[4]) && row[3] <= row[4])) throw Error('Invalid trtrade coverage')
    return rows
  }).catch(error => {
    index = undefined
    throw error
  })
  return index
}

// Tape có thời gian riêng từng phút; bảng theo strike chỉ có thời điểm thu thật.
export async function menuCoverage(): Promise<Coverage[]> {
  const rows = await readCoverage()
  if (!rows.some(([,kind]) => kind === 'premium')) return rows
  const report = (await request(prefix + '?coverage=1'))?.rows
  if (!report) return rows
  if (typeof report !== 'object' || !('version' in report) || report.version !== 1 ||
      !('rows' in report) || !Array.isArray(report.rows)) throw Error('Invalid trtrade report')
  const strikes: Coverage[] = []
  for (const row of report.rows) {
    if (row?.kind !== 'premstrike' || row.status === 'BLOCKED' || !symbols.has(row.symbol) ||
        !date.test(row.day) || !Number.isSafeInteger(row.first) || row.first <= 0) continue
    strikes.push([row.symbol, row.kind, row.day, row.first, row.first])
  }
  return rows.concat(strikes)
}

async function load(key: string, symbol: string, kind: string, day: string) {
  const entries = await readCoverage()
  const entry = entries.find(([s,k,d]) => s === symbol && k === kind && d === day)
  if (entries.length && !entry) return {snapshots:[], size:0}
  const parts = entry?.[5] ?? 1, snapshots: Snapshot[] = []
  let size = 0
  for (let i = 0; i < parts; i++) {
    const result = await request(i ? key + '&part=' + i : key)
    if (!result && !entry) break
    if (!result) throw Error('Missing indexed trtrade partition')
    const {rows} = result
    size += result.size
    if (size > budget) throw Error('Oversized trtrade day')
    if (!Array.isArray(rows) || (entry && !rows.length) || !rows.every(r => r && Number.isSafeInteger(r.observed) &&
        r.observed > 0 && r.data && typeof r.data === 'object')) throw Error('Invalid trtrade snapshot')
    for (const row of rows) snapshots.push(row)
  }
  return {snapshots, size}
}

// Chỉ cache lỗi 404 của ngày ngoài index. Không giữ lại ngày thiếu một phần.
export function readArchive(symbol: string, kind: string, day: string): Promise<Snapshot[]> {
  if (!symbols.has(symbol) || !kinds.has(kind) || !date.test(day)) throw Error('Invalid trtrade key')
  const key = prefix + '?symbol=' + symbol + '&kind=' + kind + '&day=' + day
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit.pending
  }
  const pending: Promise<Snapshot[]> = load(key, symbol, kind, day).then(({ snapshots, size }) => {
    const entry = cache.get(key)
    if (entry?.pending === pending) {
      entry.bytes = size
      bytes += size
      while (bytes > budget || cache.size > 48) {
        const first = cache.keys().next().value!
        bytes -= cache.get(first)!.bytes
        cache.delete(first)
      }
    }
    return snapshots
  }).catch(error => {
    if (cache.get(key)?.pending === pending) cache.delete(key)
    throw error
  })
  cache.set(key, { pending, bytes: 0 })
  return pending
}
