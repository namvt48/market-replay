import { decodeBarFrame } from '../api/binary-frame'
import { BarSource } from './bar-source'
import { Detector, historySize, type RuleSet, type ScanSide } from './pause-detectors'

export interface WarmRequest { symbol: string; at: number; step: number; rule: RuleSet }

// Worker-local transport: never request a bar beyond the replay cursor.
export class DetectorFeed {
  readonly symbol: string
  readonly step: number
  private version?: string
  constructor(symbol: string, step: number) { this.symbol = symbol; this.step = step }

  async read(from: number, to: number): Promise<BarSource> {
    const search = new URLSearchParams({ symbol: this.symbol, tf: this.step === 5 ? '5s' : '1m',
      from: String(from), to: String(to), limit: '20000' })
    const response = await fetch('/api/v1/bars?' + search, { signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw Error('Could not read bars: ' + response.status)
    if (response.headers.get('X-Bars-Truncated') === '1') throw Error('Incomplete history page')
    const version = response.headers.get('ETag')
    if (!version || this.version && version !== this.version) throw Error('Feed changed during scan. Reload history.')
    this.version = version
    const page = new BarSource(decodeBarFrame(await response.arrayBuffer()))
    const f = page.frame
    for (let i = 0; i < page.count; i++) {
      const ts = f.ts[i]
      if (ts < from || ts > to || ts % this.step || i > 0 && ts <= f.ts[i-1] ||
          f.low[i] > Math.min(f.open[i], f.close[i]) || f.high[i] < Math.max(f.open[i], f.close[i])) {
        throw Error('Invalid OHLC or timestamp')
      }
    }
    return page
  }

  async warm(at: number, rule: RuleSet, side?: ScanSide): Promise<Detector> {
    const detector = new Detector(rule, this.step, undefined, side)
    const first = Math.max(this.step, at - (historySize(rule, this.step) - 1) * this.step)
    for (let start = first; start <= at; start += 20000 * this.step) {
      const page = await this.read(start, Math.min(at, start + 19999 * this.step))
      for (let i = 0; i < page.count; i++) detector.push(page.at(i)!, true)
    }
    return detector
  }
}
