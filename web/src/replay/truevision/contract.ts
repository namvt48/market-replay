import type { ChartBarTicks, IndicatorInputDescriptor, IndicatorInputValue, IndicatorRunResult, Timeframe } from '../../api/types'

export interface TVContext {
  bars: ChartBarTicks[]
  dailyBars: ChartBarTicks[]
  tickSize: number
  timeframe: Timeframe
  symbol: string
  inputs: Record<string, IndicatorInputValue>
  supplemental?: Record<string, unknown>
}

export interface TVStudy {
  id: string
  onMainPanel: boolean
  paneHeight?: number
  inputs?: IndicatorInputDescriptor[]
  /** Unavailable historical feed; never substitute zeros or current snapshots. */
  requires?: string
  /** A local 1m instrument can satisfy this otherwise missing feed. */
  requiredSymbol?: string
  run(context: TVContext): IndicatorRunResult
}
