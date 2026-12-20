import type { Assignment } from './records'

export interface ReturnMatrix {
  names: string[]
  dates: string[]
  starts: string[]
  benchmark: number[]
  returns: number[][]
}

export interface HistoryColumn {
  id: string
  name: string
  pins: Assignment[]
  windows: { sessionId: string; cursorTs: number }[]
  condition?: [string, string][]
  capital: number
  total: number
  trades: { entryTs: number; exitTs: number; realizedCents: number; ambiguous?: boolean }[]
}

export type TestingSource = { csv: string } | { columns: HistoryColumn[]; shared: boolean }
export const fileLimit = 4_000_000

function dimensions(m: number, n: number) {
  if (m < 2 || m > 64) throw new RangeError('Use 2–64 configurations plus a separate benchmark.')
  if (n < 40 || n > 10000) throw new RangeError('Need 40–10,000 aligned observations. Found ' + n + '.')
}

function date(value: string, line: number) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value) throw new RangeError('Invalid UTC date on line ' + line)
  return value
}

function fromCsv(csv: string): ReturnMatrix {
  if (csv.length > fileLimit) throw new RangeError('Reduce the CSV to 4 million characters or fewer.')
  const lines = csv.trim().split(/\r?\n/, 10002)
  const header = lines[0].split(',', 68).map(v => v.trim())
  const start = header[1] === 'start'
  const first = start ? 3 : 2
  if (header[0] !== 'date' || header[first - 1] !== 'benchmark') throw new Error('Expected date,[start,]benchmark followed by configuration names.')
  const names = header.slice(first)
  dimensions(names.length, lines.length - 1)
  if (new Set(header.map(name => name.toLowerCase())).size !== header.length ||
    names.some(name => !/^[\p{L}\p{N}][\p{L}\p{N} ._:/()-]{0,79}$/u.test(name) || name.toLowerCase() === 'start')) {
    throw new Error('Use distinct names of up to 80 characters, starting with a letter or number. No quotes or reserved headers.')
  }
  const dates: string[] = [], starts: string[] = [], benchmark: number[] = [], returns = names.map((): number[] => [])
  for (let i = 1; i < lines.length; i++) {
    const fields = lines[i].split(',', header.length + 1).map(v => v.trim())
    if (fields.length !== header.length) throw new RangeError('Incomplete or extra columns on line ' + (i + 1))
    const day = date(fields[0], i + 1), begin = start ? date(fields[1], i + 1) : day
    if (begin > day || (i > 1 && dates[i - 2] >= day)) throw new Error('Dates must increase strictly, with start ≤ date. Line ' + (i + 1))
    dates.push(day)
    starts.push(begin)
    for (let j = first - 1; j < fields.length; j++) {
      const value = Number(fields[j])
      if (fields[j].length > 64 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(fields[j]) || !Number.isFinite(value) || Math.abs(value) > 100 ||
        (value !== 0 && Math.abs(value) < 1e-14) || (value === 0 && /[1-9]/.test(fields[j].split(/e/i)[0]))) {
        throw new RangeError('Use decimal returns (zero or magnitude 1e−14 to 100). Line ' + (i + 1) + ', column ' + (j + 1))
      }
      if (j < first) benchmark.push(value)
      else returns[j - first].push(value)
    }
  }
  return { names, dates, starts, benchmark, returns }
}

function utc(ts: number) {
  if (!Number.isSafeInteger(ts) || ts < 1 || ts > 253402300799) throw new RangeError('Invalid journal timestamp.')
  return new Date(ts * 1000).toISOString().slice(0, 10)
}

function daily(column: HistoryColumn) {
  const days = new Map<string, { cents: number; start: string }>()
  if (!Number.isSafeInteger(column.capital) || column.capital <= 0) throw new RangeError('Missing starting balance.')
  let ambiguous = 0
  for (const t of column.trades) {
    const day = utc(t.exitTs), entry = utc(t.entryTs)
    const previous = days.get(day)
    const cents = (previous?.cents ?? 0) + t.realizedCents
    if (t.entryTs > t.exitTs || !Number.isSafeInteger(t.realizedCents) || !Number.isSafeInteger(cents)) {
      throw new RangeError('Invalid journal interval or net cents.')
    }
    if (t.ambiguous) ambiguous++
    days.set(day, { cents, start: previous && previous.start < entry ? previous.start : entry })
  }
  return { days, ambiguous }
}

function fromHistory(columns: HistoryColumn[], shared: boolean) {
  const series = columns.map(daily)
  const union = new Set(series.flatMap(s => [...s.days.keys()]))
  const dates = [...union].filter(d => series.every(s => s.days.has(d))).sort()
  if (!shared && dates.length !== union.size) {
    throw new Error(dates.length + ' of ' + union.size + ' UTC exit dates match. Use complete series or explicitly restrict to shared active dates.')
  }
  dimensions(columns.length, dates.length)
  const starts = dates.map(d => series.reduce((lo, s) => {
    const value = s.days.get(d)!.start
    return value < lo ? value : lo
  }, d))
  const returns = series.map((s, i) => dates.map(d => s.days.get(d)!.cents / columns[i].capital))
  const audit = columns.map(({ trades, ...metadata }, i) => ({ ...metadata,
    eligible: trades.length, ambiguous: series[i].ambiguous, excludedDays: series[i].days.size - dates.length }))
  const matrix = { names: columns.map(c => c.name), dates, starts, benchmark: dates.map(() => 0), returns }
  return { matrix, audit, excluded: union.size - dates.length }
}

export function prepareMatrix(source: TestingSource) {
  const result = 'csv' in source ? { matrix: fromCsv(source.csv), audit: null, excluded: 0 } : fromHistory(source.columns, source.shared)
  const { returns, benchmark, dates } = result.matrix
  const seen = new Set<string>()
  for (const values of returns) {
    const key = values.join(',')
    if (seen.has(key)) throw new Error('Duplicate return paths inflate the trial count. Consolidate identical configurations.')
    seen.add(key)
  }
  let gaps = 0, maxGap = 0
  const excess = returns.map(values => values.map((v, i) => v - benchmark[i]))
  for (let i = 1; i < dates.length; i++) {
    const gap = (Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 86400000 - 1
    if (gap > 0) { gaps++; maxGap = Math.max(maxGap, gap) }
  }
  return { ...result, excess, gaps, maxGap }
}
