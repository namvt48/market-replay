import { uploadJournalImage } from '../api/client'
import type { FillEngineState as Fill } from '../fill-engine/types'
import type { BarSource } from '../replay/bar-source'
import type { ActiveIndicator } from '../api/types'
import type { SerializedDrawing } from 'lightweight-charts-drawing'

export interface Frame {
  sessionId:string; source:BarSource; tf:string; drawings:SerializedDrawing[]; indicators:ActiveIndicator[]
  before:Fill; after:Fill; ts:number; review?:boolean
}
export function isEvent(before:Fill,after:Fill) {
  return before.position?.qty !== after.position?.qty || before.trades.length !== after.trades.length ||
    before.orders !== after.orders && (before.orders.length!==after.orders.length || before.orders.some((o,i)=>o!==after.orders[i]))
}

// Build the image synchronously from the event's immutable tape prefix. The
// displayed chart may still be a frame behind or already past a 5s exit.
function render(frame:Frame,at:number,stage:string,fill:Fill) {
  const {source}=frame
  const canvas=document.createElement('canvas')
  canvas.width=1120;canvas.height=440
  const ctx=canvas.getContext('2d')
  if(!ctx)throw new Error('Canvas unavailable')
  const end=source.findIndex(at),start=Math.max(0,end-89)
  const bars=[]
  for(let i=start;i<=end;i++){const b=source.at(i);if(b&&b.ts<=at)bars.push(b)}
  if(!bars.length)throw new Error('Event outside tape')
  const lo=Math.min(...bars.map(b=>b.lowTicks)),hi=Math.max(...bars.map(b=>b.highTicks))
  const y=(p:number)=>385-(p-lo)*317/Math.max(1,hi-lo)
  ctx.fillStyle='#131722';ctx.fillRect(0,0,1120,440)
  ctx.font='18px monospace';ctx.fillStyle='#e1e6f0'
  ctx.fillText(fill.config.symbol+'   '+stage+'   /   '+new Date(at*1000).toISOString()+'   /   '+(fill.position?.qty??0)+' open',20,30)
  bars.forEach((b,i)=>{
    const x=20+11*i
    ctx.strokeStyle=ctx.fillStyle=b.closeTicks>=b.openTicks?'#37b49f':'#ec7370'
    ctx.beginPath();ctx.moveTo(x,y(b.highTicks));ctx.lineTo(x,y(b.lowTicks));ctx.stroke()
    ctx.fillRect(x-4,y(Math.max(b.openTicks,b.closeTicks)),8,Math.max(1,Math.abs(y(b.openTicks)-y(b.closeTicks))))
  })
  ctx.font='14px monospace';ctx.fillStyle='#b9c3d4'
  const quote=(p:number)=>String(p*source.frame.tickNum/source.frame.tickDen)
  ctx.fillText(quote(hi),1015,68);ctx.fillText(quote(lo),1015,385)
  const orders=fill.orders.filter(o=>o.priceTicks!=null)
  ctx.fillText('Base bars · view '+frame.tf+'    '+orders.map(o=>o.role+' '+quote(o.priceTicks!)).join('   '),20,420,1080)
  for(const o of orders){const p=o.priceTicks!;if(p<lo||p>hi)continue
    ctx.fillStyle=o.role==='stopLoss'?'#ff9d6f':'#93baff';ctx.fillRect(10,y(p),995,1)}
  return canvas
}

async function store(frame:Frame,stage:string,at:number,fill:Fill,order:number) {
  const canvas=render(frame,at,stage,fill)
  const {position,orders}=fill
  const trade=frame.after.trades.length>frame.before.trades.length?frame.after.trades.at(-1):undefined
  const caption=JSON.stringify({format:'timeline/1',stage,at,order,symbol:fill.config.symbol,tf:frame.tf,
    entryTs:stage==='Entry'||stage==='Before entry'?frame.ts:trade?.entryTs??position?.entryTs,
    tradeId:stage==='Entry'&&position?undefined:trade?.id,
    position,orders,indicators:frame.indicators,drawings:frame.drawings})
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Cannot encode timeline image')),'image/png'))
  await uploadJournalImage(frame.sessionId,new File([blob],'frame.png',{type:'image/png'}),caption)
}

export function takeFrames(f:Frame,serial:number) {
  const {before,after,ts}=f
  const events:Promise<void>[]=[]
  const save=(name:string,at=ts,state=after)=>events.push(store(f,name,at,state,serial*4+events.length))
  const old=before.position?.qty??0,next=after.position?.qty??0
  const closed=after.trades.length>before.trades.length
  const entry=!old&&(!!next||closed)||old*next<0
  if(f.review)save('Post-trade')
  else {
    if(entry&&before.lastTs>0&&before.lastTs<ts)save('Before entry',before.lastTs,before)
    if(entry)save('Entry')
    if(closed)save(old*next>0?'Partial exit':'Exit')
    if(!entry&&!closed) {
      const canceled = after.orders.length < before.orders.length
      save(canceled ? 'Order canceled' : next !== old ? 'Scale in' : !old && after.orders.length > before.orders.length ? 'Order setup' : 'Order adjustment')
    }
  }
  return Promise.all(events)
}
