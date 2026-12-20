import type { Settings } from './settings'
export interface TimedBar { timestamp: number }
type Rows = (number | null)[][]
export function paneCalcs(env: { optTimeline(): Rows; optsOf(id: string): Settings; uwfRows(list: TimedBar[], days: number): Rows; nyDay(t: number): string; barEnd(list: TimedBar[], i: number): number }): Record<string, (bars: TimedBar[]) => Record<string, number>[]>
