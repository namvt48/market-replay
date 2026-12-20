import type { IndicatorColor } from '../../api/types'

// Rows follow the TrueVision picker: greys, hues, four tints and two shades.
export const palette = [
  '#ffffff #d1d4dc #b2b5be #9598a1 #787b86 #5d606b #434651 #2a2e39 #131722 #000000',
  '#f23645 #ff9800 #ffeb3b #4caf50 #089981 #00bcd4 #2962ff #673ab7 #9c27b0 #e91e63',
  '#fcd7da #ffeacc #fffbd8 #dbefdc #ceebe6 #ccf2f6 #d4e0ff #e1d8f1 #ebd4ef #fbd2e0',
  '#faafb5 #ffd699 #fff7b1 #b7dfb9 #9cd6cd #99e4ee #a9c0ff #c2b0e2 #d7a9df #f6a5c1',
  '#f7868f #ffc166 #fff389 #94cf96 #6bc2b3 #66d7e5 #7fa1ff #a489d4 #c47dd0 #f278a1',
  '#f55e6a #ffad33 #ffef62 #70bf73 #39ad9a #33c9dd #5481ff #8561c5 #b052c0 #ed4b82',
  '#b62934 #bf7200 #bfb02c #39833c #067361 #008d9f #1f4abf #4d2c89 #751d84 #af174a',
  '#791b23 #804c00 #80761e #265828 #044d41 #005e6a #153180 #341d5c #4e1458 #750f32',
].map(row => row.split(' '))
export const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v)
export function fromHex(hex: string, a: number): IndicatorColor {
  const v = Number.parseInt(hex.slice(1, 7), 16)
  return { r:v >> 16, g:v >> 8 & 255, b:v & 255, a }
}
export function asHex({r,g,b}: IndicatorColor) {
  return '#' + [r,g,b].map(v => Math.round(v).toString(16).padStart(2,'0')).join('')
}
interface HSV { h: number; s: number; v: number }
export function asHSV({r,g,b}: IndicatorColor): HSV {
  const max = Math.max(r,g,b), delta = max - Math.min(r,g,b)
  const sector = !delta ? 0 : max === r ? (g-b)/delta : max === g ? (b-r)/delta + 2 : (r-g)/delta + 4
  return { h:(sector * 60 + 360) % 360, s:max ? delta/max : 0, v:max/255 }
}
export function fromHSV({ h,s,v }: HSV, a: number): IndicatorColor {
  const channel = (n: number) => {
    const k = (n + h/60) % 6
    return Math.round(v * (1-s*Math.max(0,Math.min(k,4-k,1))) * 255)
  }
  return { r:channel(5), g:channel(3), b:channel(1), a }
}
