import type { TVCanvas } from '../canvas'
import type { IVSnapshot, SmileSnapshot } from './archive'
import type { OptionPayload } from './payload'
import type { Settings } from './settings'
import type { Minute } from './timelines'

interface Bounds { width: number; height: number; canvas: TVCanvas; scale: number; endX?: number }
export interface PaintInput {
  ctx: CanvasRenderingContext2D
  pointer?: { x: number; y: number }
  bounding: Bounds
  kLineDataList: OptionPayload['list']
  barSpace: { bar: number }
  xAxis: { convertToPixel(i: number): number }
  yAxis: { convertToPixel(v: number): number; convertFromPixel(y: number): number }
  visibleRange: { from: number; to: number }
}
export type Tag = (ctx: CanvasRenderingContext2D, bounds: Bounds) => void
interface SurfaceView { slices?: OptionPayload['slices']; spot?: OptionPayload['spot']; ticker: string; date: string }
interface PaintEnv {
  S: { symbol: string; tv?: OptionPayload['quote'] & { ticker: string }; last?: number; ohlc: number[][]; opt: {strikes?: OptionPayload['strikes']}; optx?: OptionPayload['pack'] }
  TOP_TAGS: Tag[]; light: boolean; replay: { on: boolean; t: number }; optsOf(id: string): Settings
  tickOf(): number; barSec(): number; gexOf(): SurfaceView; gexSlices(g: SurfaceView): OptionPayload['slices']
  etfRatio(): number | null; optTimeline(): Minute[]; gexSpotAt(g: SurfaceView, at: number): number | undefined
  ivwRatio(d: Pick<IVSnapshot, 'ticker'|'date'|'ts'|'spot'>): number | null; ivwEtf(): string
  wallLegend(d: IVSnapshot | null | undefined, expiry: number, eod: boolean): string
  ivwOf(): IVSnapshot | undefined; eodOf(ticker: string, date: string): IVSnapshot | null
  smileOf(): SmileSnapshot | undefined; smileRefOf(d: SmileSnapshot): SmileSnapshot | undefined
  dpDay(ticker: string, day: string): NonNullable<OptionPayload['dark']>[string] | undefined
  nyDay(t: number): string; nyOffset(t: number): number; stripW(): number; stripBar(): number
  noteFor(ctx: CanvasRenderingContext2D, bounds: Bounds, id: string, text?: string): void
}
export type PainterFactory = (env: PaintEnv) => Record<string, (plot: PaintInput) => void | string | boolean>
export interface SourceField {
  section?: string; k?: string; label?: string; type?: string; min?: number; max?: number; step?: number; options?: [string,string][]
}
