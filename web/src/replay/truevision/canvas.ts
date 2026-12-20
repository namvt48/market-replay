import type { CameraLabels } from '../camera-labels'

/** A single chart pane in CSS pixels. Timestamps are Unix seconds and values are in series units. */
export interface TVCanvas {
  ctx: CanvasRenderingContext2D
  width: number
  light?: boolean
  backgroundColor?: string
  /** IANA zone or fixed ±HH:MM chart-axis offset. */
  chartTimezone?: string
  pointer?: { x: number; y: number }
  viewportNote?(payload: object, text: string): void
  height: number
  barSpacing: number
  /** Lề mặc định tính bằng nến, không phải khoảng trống thay đổi khi kéo. */
  rightOffset?: number
  /** Nến cuối của dữ liệu, không phải nến cuối nhìn thấy. */
  latestX?: number
  /** Tỷ lệ riêng của indicator, nhân với cỡ chữ gốc. */
  textScale?: number
  labelSlots?: CameraLabels
  visibleFrom: number
  visibleTo: number
  x(time: number): number | null
  y(value: number): number | null
  priceAtY(y: number): number | null
  /** Positive: allocate a strip and return its outer offset. Zero: total declared width, even before its owners paint. */
  reserveGutter(side: 'left' | 'right', width: number): number
}
