import { dailyRisk } from './metrics'
import { generator } from './risk-paths'

export interface Settings {
  seed: number
  draws: number
  block: number
  folds: number
  embargo: number
  lookback: number
  alpha: number
  independent: number | null
}

export function validate(settings: Settings, n: number, m: number) {
  const { draws, block, folds, embargo, lookback, alpha, independent, seed } = settings
  const ranges = [[draws, 499, 20000], [block, 1, Math.floor(n / 5)], [embargo, 0, n - 1], [lookback, 0, n - 1],
    [folds, 4, 12], [seed, 0, 0xffffffff], [independent ?? m, 2, m]]
  if (ranges.some(([x, low, high]) => !Number.isInteger(x) || x < low || x > high) || folds % 2 ||
    !Number.isFinite(alpha) || alpha < 0.001 || alpha > 0.25) {
    throw new RangeError('Check settings. Need ≥5 expected blocks, even folds, embargo and lookback shorter than the series and 2 to family size independent trials.')
  }
  if (n < folds * 5) throw new RangeError('Use at least five observations per fold or reduce the number of folds.')
  if (n * m * draws > 250_000_000) throw new RangeError('Reduce draws or matrix size to at most 250 million resampled values.')
}

function average(values: number[]) {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

export function describe(values: number[], name: string) {
  const n = values.length, mean = average(values)
  let second = 0, third = 0, fourth = 0, serial = 0, high = 0, net = 0, drawdown = 0, scale = 0
  for (let i = 0; i < n; i++) {
    const x = values[i] - mean
    second += x * x
    third += x ** 3
    fourth += x ** 4
    scale = Math.max(scale, Math.abs(values[i]))
    if (i) serial += x * (values[i - 1] - mean)
    net += values[i]
    high = Math.max(high, net)
    drawdown = Math.max(drawdown, high - net)
  }
  const risk = dailyRisk(values.slice())
  const sd = Math.sqrt(second / (n - 1))
  if (!Number.isFinite(sd) || sd <= scale * 1e-12 || risk.sharpe === null) {
    throw new Error(name + ': effectively constant excess returns. Cannot studentize this family.')
  }
  return { ...risk, sharpe: risk.sharpe, mean, sd, drawdown, serial: serial / second,
    skew: third / n / (second / n) ** 1.5, kurtosis: fourth / n / (second / n) ** 2 }
}

type Description = ReturnType<typeof describe>

// Integrate the normal density via the power series of (Φ(x) − ½) / φ(x).
function normal(x: number) {
  if (Math.abs(x) >= 8) return x > 0 ? 1 : 0
  let sum = x, term = x
  for (let denominator = 3; denominator <= 301; denominator += 2) {
    term *= x * x / denominator
    if (sum + term === sum) break
    sum += term
  }
  return Math.min(1, Math.max(0, 0.5 + sum * Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)))
}

function quantile(p: number) {
  let lo = -8, hi = 8
  for (let i = 0; i < 54; i++) {
    const mid = (hi + lo) / 2
    if (normal(mid) < p) lo = mid
    else hi = mid
  }
  return (hi + lo) / 2
}

export function deflate(stats: Description[], n: number, trials: number) {
  const ratios = stats.map(s => s.sharpe), mean = average(ratios)
  const spread = Math.sqrt(ratios.reduce((sum, sr) => sum + (sr - mean) ** 2, 0) / (ratios.length - 1))
  const gamma = 0.5772156649015329
  const hurdle = spread * ((1 - gamma) * quantile(1 - 1 / trials) + gamma * quantile(1 - 1 / (trials * Math.E)))
  const winner = ratios.indexOf(Math.max(...ratios))
  const { skew, kurtosis, sharpe } = stats[winner]
  const variance = (1 - skew * sharpe + (kurtosis - 1) / 4 * sharpe ** 2) / (n - 1)
  if (spread <= 1e-12 || variance <= 1e-14) return null
  return { winner, spread, trials, hurdle, probability: normal((sharpe - hurdle) / Math.sqrt(variance)) }
}

// Exact conditional variance of √n × stationary-bootstrap mean. A lag h keeps
// its circular covariance with probability r^h, weighted by (1 − h/n).
// Update both geometric sums backwards instead of forming an n² lag table.
function longRunSD(y: Float64Array, r: number) {
  const n = y.length, tail = r ** n
  let sum = 0, weighted = 0, variance = 0
  for (let h = n - 1; h > 0; h--) {
    sum = r * (y[h - 1] + sum)
    weighted = r * (h * y[h - 1] + weighted)
  }
  for (let i = n - 1; i >= 0; i--) {
    variance += y[i] * (y[i] + 2 * (sum - weighted / n))
    if (i === 0) break
    weighted = r * (y[i] + weighted + sum) - n * tail * y[i - 1]
    sum = r * (y[i] + sum) - tail * y[i - 1]
  }
  if (!(variance > 0)) throw new RangeError('Degenerate long-run variance. Use a different block length.')
  return Math.sqrt(variance / n)
}

function adjust(p: number[], factor: number) {
  const order = p.map((_, i) => i).sort((a, b) => p[a] - p[b])
  const q: number[] = []
  let cap = 1
  for (let i = order.length - 1; i >= 0; i--) {
    const k = order[i]
    cap = Math.min(cap, factor * p.length * p[k] / (i + 1))
    q[k] = cap
  }
  return q
}

export function bootstrap(excess: number[][], stats: Description[], { block, draws, seed, alpha }: Settings) {
  const n = excess[0].length, m = excess.length, root = Math.sqrt(n), random = generator(seed)
  const y = excess.map((values, k) => Float64Array.from(values, x => x - stats[k].mean))
  const sd = y.map(values => longRunSD(values, 1 - 1 / block))
  const scaled = stats.map(s => root * s.mean), t = scaled.map((x, k) => x / sd[k])
  const white = Math.max(...scaled), spa = Math.max(0, ...t), cutoff = -Math.sqrt(2 * Math.log(Math.log(n)))
  const shifts = t.map(v => v < cutoff ? v : 0)
  const rcThreshold = white - 1e-12 * sd[scaled.indexOf(white)]
  const counts = new Uint32Array(m), sums = new Float64Array(m)
  let rcHits = 0, spaHits = 0
  for (let b = 0; b < draws; b++) {
    sums.fill(0)
    let index = Math.floor(random() * n)
    for (let i = 0; i < n; i++) {
      if (i) index = random() < 1 / block ? Math.floor(random() * n) : (index + 1) % n
      for (let k = 0; k < m; k++) sums[k] += y[k][index]
    }
    let rcMax = -Infinity, spaMax = 0
    for (let k = 0; k < m; k++) {
      const centered = sums[k] / root, standardized = centered / sd[k]
      rcMax = Math.max(rcMax, centered)
      spaMax = Math.max(spaMax, standardized + shifts[k])
      if (standardized >= t[k] - 1e-12) counts[k]++
    }
    if (rcMax >= rcThreshold) rcHits++
    if (spaMax >= spa - 1e-12) spaHits++
  }
  const pValue = (hits: number) => (hits + 1) / (draws + 1)
  const p = Array.from(counts, pValue), bh = adjust(p, 1)
  const by = adjust(p, p.reduce((sum, _, i) => sum + 1 / (i + 1), 0))
  const tests = t.map((statistic, k) => ({ statistic, sd: sd[k], inferior: shifts[k] < 0, p: p[k], bh: bh[k], by: by[k], reject: by[k] <= alpha }))
  return { white, spa, cutoff, rcP: pValue(rcHits), spaP: pValue(spaHits), tests }
}
