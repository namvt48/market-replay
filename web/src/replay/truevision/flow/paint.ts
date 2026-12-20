import type { TVCanvas } from '../canvas'
import type { FlowPayload } from './feed'
import { kernel } from './kernel.js'

// A result is replaced on every history/option change. Viewport-only redraws can reuse the
// parsed footprint rows and grouped-order odds for that exact, immutable result.
interface PaintKernel { draw?: (args: object) => unknown }
const cached = new WeakMap<FlowPayload, { light:boolean; impl:PaintKernel }>()

export function paintFlowOverlay(canvas: TVCanvas, data: unknown): void {
  const p = data as FlowPayload
  if (!p?.list?.length) return
  const light=canvas.light ?? false
  let entry=cached.get(p)
  if (!entry || entry.light!==light) {
    entry={light,impl:kernel({...p,feed:{...p.feed,light}})}; cached.set(p,entry)
  }
  const impl=entry.impl
  if (!impl.draw) return
  const list = p.list, last = list.length - 1
  const bound = (time: number, inclusive: boolean) => {
    let lo = 0, hi = list.length
    while (lo < hi) { const m = (lo+hi) >>> 1; const t=list[m].timestamp/1000; if (inclusive ? t <= time : t < time) lo = m+1; else hi = m }
    return lo
  }
  const from = bound(canvas.visibleFrom, false), to = bound(canvas.visibleTo, true)
  if (to <= from) return
  const x = (i:number) => {
    const anchor = Math.max(0,Math.min(i,last))
    const px=canvas.x(list[anchor].timestamp/1000)
    return px == null ? NaN : px + (i-anchor)*canvas.barSpacing
  }
  canvas.ctx.save()
  try {
    const pointer=canvas.pointer
    const hover=pointer ? {text:'',near:(x:number,y:number,r:number):boolean=>!hover?.text && (pointer.x-x)**2+(pointer.y-y)**2<=(r+2)**2} : undefined
    // KLineCharts _calcGapBarSpace: candle bodies use odd CSS-pixel widths.
    const bar=canvas.barSpacing, width=bar>3?Math.floor(0.88*bar):Math.ceil(bar)-1
    const gapBar=Math.max(1,width%2===0?width-1:width)
    impl.draw({ctx: canvas.ctx, hover, indicator:{result:p.result}, kLineDataList:list, visibleRange:{from,to},
      barSpace:{bar,gapBar}, bounding:canvas,
      xAxis:{convertToPixel:x}, yAxis:{convertToPixel:(value:number)=>canvas.y(value) ?? NaN}})
    if(hover?.text && pointer){
      const ctx=canvas.ctx, lines=hover.text.split('\n'), scale=canvas.textScale ?? 1
      ctx.font=`${11*scale}px sans-serif`
      const w=Math.max(...lines.map(t=>ctx.measureText(t).width))+12*scale,h=(lines.length*15+8)*scale
      const left=Math.max(0,Math.min(canvas.width-w,pointer.x+12)),top=Math.max(0,Math.min(canvas.height-h,pointer.y+12))
      ctx.fillStyle=light?'#fff':'#222';ctx.fillRect(left,top,w,h);ctx.fillStyle=light?'#222':'#eee';ctx.textAlign='left';ctx.textBaseline='top'
      canvas.labelSlots?.reserve(left,left+w,top,top+h)
      lines.forEach((t,i)=>ctx.fillText(t,left+6*scale,top+(4+i*15)*scale))
    }
  } finally { canvas.ctx.restore() }
}
