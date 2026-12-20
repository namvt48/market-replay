import type { Settings } from './testing-inference'
import type { ReturnMatrix } from './testing-matrix'

function moments(values: number[], indices: number[]) {
  let mean = 0, m2 = 0, n = 0
  for (const index of indices) {
    const delta = values[index] - mean
    mean += delta / ++n
    m2 += delta * (values[index] - mean)
  }
  return { n, mean, m2 }
}

type Moments = ReturnType<typeof moments>

function sharpe({ n, mean, m2 }: Moments) {
  const sd = Math.sqrt(m2 / (n - 1))
  return sd > Math.abs(mean) * 1e-12 ? mean / sd : null
}

function combined(blocks: Moments[], mask: number) {
  let n = 0, mean = 0, m2 = 0
  for (let i = 0; i < blocks.length; i++) {
    if (!(mask & (1 << i))) continue
    const b = blocks[i], diff = b.mean - mean
    m2 += b.m2 + diff * diff * n * b.n / (n + b.n)
    mean += diff * b.n / (n + b.n)
    n += b.n
  }
  return sharpe({ n, mean, m2 })
}

function winners(ratios: number[]) {
  const best = Math.max(...ratios)
  return ratios.flatMap((value, i) => best - value <= 1e-12 ? [i] : [])
}

function percentile(ratios: number[], value: number) {
  let rank = 0.5
  for (const other of ratios) {
    if (other < value - 1e-12) rank++
    else if (Math.abs(other - value) <= 1e-12) rank += 0.5
  }
  return rank / (ratios.length + 1)
}

// CSCV is deliberately symmetric (not forecast validation). Split tied
// winners' mass equally; never choose a winner using its test performance.
function cscv(excess: number[][], blocks: number[][]) {
  const stats = excess.map(values => blocks.map(indices => moments(values, indices)))
  const last = (1 << blocks.length) - 1
  let splits = 0, failures = 0, ties = 0, invalid = 0
  const histogram = Array<number>(10).fill(0)
  for (let mask = 1; mask < last; mask++) {
    let count = 0
    for (let x = mask; x; x &= x - 1) count++
    if (count !== blocks.length / 2) continue
    splits++
    const train = stats.map(s => combined(s, mask)), test = stats.map(s => combined(s, last ^ mask))
    if (!train.every(x => x !== null) || !test.every(x => x !== null)) { invalid++; continue }
    const best = winners(train)
    if (best.length > 1) ties++
    for (const k of best) {
      const score = percentile(test, test[k]), weight = 1 / best.length
      histogram[Math.floor(score * 10)] += weight
      if (score <= 0.5) failures += weight
    }
  }
  return { splits, invalid, ties, histogram, probability: invalid ? null : Math.min(1, failures / splits) }
}

function validateFold(excess: number[][], train: number[], test: number[]) {
  if (train.length < 10) return null
  const ratios = excess.map(values => sharpe(moments(values, train)))
  if (!ratios.every(x => x !== null)) return null
  const selected = winners(ratios)
  const values = test.map(index => selected.reduce((sum, k) => sum + excess[k][index], 0) / selected.length)
  const result = moments(values, values.map((_, i) => i))
  return { selected, trainSR: ratios[selected[0]], testSR: sharpe(result), mean: result.mean }
}

function split(excess: number[][], dates: string[], starts: string[], test: number[], embargo: number) {
  const first = test[0], last = test[test.length - 1], through = dates[last]
  const from = test.reduce((lo, i) => starts[i] < lo ? starts[i] : lo, starts[first])
  const train: number[] = [], past: number[] = []
  let purged = 0, held = 0
  for (let i = 0; i < dates.length; i++) {
    if (first <= i && i <= last) continue
    // Closed intervals; count a doubly excluded observation only as purged.
    if (starts[i] <= through && dates[i] >= from) { purged++; continue }
    if (i > last && i <= last + embargo) { held++; continue }
    train.push(i)
    if (i < first) past.push(i)
  }
  return { first: dates[first], through, from, n: test.length, purged, held, train: train.length, past: past.length,
    purgedCV: validateFold(excess, train, test), forward: validateFold(excess, past, test) }
}

export function crossValidate({ dates, starts }: ReturnMatrix, excess: number[][], { folds, embargo, lookback }: Settings) {
  // Feature history precedes entry, not exit. Entry may lie between two
  // observed dates or predate the first row of an imported matrix.
  const spans = !lookback ? starts : starts.map((day, i) => {
    let lo = 0, hi = i
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (dates[mid] < day) lo = mid + 1
      else hi = mid
    }
    return dates[Math.max(0, lo - lookback)] < day ? dates[Math.max(0, lo - lookback)] : day
  })
  const blocks = Array.from({ length: folds }, (_, k) => {
    const first = Math.floor(k * dates.length / folds), end = Math.floor((k + 1) * dates.length / folds)
    return Array.from({ length: end - first }, (_, i) => first + i)
  })
  return { pbo: cscv(excess, blocks), cv: blocks.map(test => split(excess, dates, spans, test, embargo)) }
}
