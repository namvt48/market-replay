import type { TVCanvas } from '../canvas'
import { drawStudyLabel } from '../study-text'
import type { Options } from './settings'
import { FONT, paintIRWP, paintPO3, paintVOL, rgba } from './paint-kernels.js'
import {paintFigures,type Figures} from './figures'

type Labels={type:'EMA5Labels';time:number;labels:[number,string,string][]}
type Channel={type:'RegChannel';o:Options;t0:number;t1:number;start:number;end:number;band:number}
type ZigZag={type:'ZigZag';o:Options;pivots:{time:number;price:number;hi:boolean;before:number;after:number}[]}
type Payload = Labels | Figures | Channel | ZigZag | {type:'ADR';o:Options;adr:number;high:number;low:number;used:number} | {type:'IRWP'|'PO3'|'VOL'}
function paintLabels(canvas:TVCanvas,p:Labels){
  if(canvas.latestX===undefined&&p.time>canvas.visibleTo)return
  const x=canvas.x(p.time)??canvas.latestX,{ctx}=canvas;if(x==null)return
  const size=10*(canvas.textScale??1)
  ctx.font=`400 ${size}px ${FONT}`;ctx.textAlign='left';ctx.textBaseline='middle'
  for(const [value,text,color] of p.labels){
    const y=canvas.y(value);if(y===null||y<0||y>canvas.height)continue
    ctx.fillStyle=color;drawStudyLabel(canvas,text,x+6,y,size,x,y)
  }
}
function paintChannel(c:TVCanvas,p:Channel){
  const {ctx}=c,x0=c.x(p.t0),x1=c.x(p.t1);if(x0===null||x1===null)return
  const upper=[c.y(p.start+p.band),c.y(p.end+p.band)] as const,lower=[c.y(p.start-p.band),c.y(p.end-p.band)] as const
  for(const [y0,y1,mid] of [[c.y(p.start),c.y(p.end),true],[...upper,false],[...lower,false]] as const){
    if(y0===null||y1===null)return
    ctx.strokeStyle=String(mid?p.o.midColor:p.o.bandColor);ctx.lineWidth=1;ctx.setLineDash(mid?[]:[6,4]);ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke()
  }
  ctx.fillStyle=rgba(String(p.o.bandColor),.07);ctx.beginPath();ctx.moveTo(x0,upper[0]!);ctx.lineTo(x1,upper[1]!);ctx.lineTo(x1,lower[1]!);ctx.lineTo(x0,lower[0]!);ctx.closePath();ctx.fill()
}
function paintZigZag(c:TVCanvas,{pivots,o}:ZigZag){
  const {ctx}=c,size=10*(c.textScale??1)
  ctx.lineWidth=Number(o.width);ctx.font=`${size}px ${FONT}`;ctx.textAlign='center';ctx.setLineDash([])
  let lo=1,hi=pivots.length
  while(lo<hi){const mid=(lo+hi)>>>1;if(pivots[mid].after<c.visibleFrom)lo=mid+1;else hi=mid}
  for(let i=lo;i<pivots.length;i++){
    const a=pivots[i-1],b=pivots[i];if(a.before>c.visibleTo)break
    const x0=c.x(a.time),x1=c.x(b.time),y0=c.y(a.price),y1=c.y(b.price)
    if(x0===null||x1===null||y0===null||y1===null)continue
    ctx.strokeStyle=String(b.hi?o.upColor:o.downColor);ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke()
    if(o.labels){
      ctx.fillStyle=ctx.strokeStyle;ctx.textBaseline=b.hi?'bottom':'top'
      drawStudyLabel(c,b.price.toFixed(2),x1,y1+(b.hi?-3:3),size,x1,y1,2)
    }
  }
}
function paintADR(canvas:TVCanvas,p:Extract<Payload,{type:'ADR'}>){
  const {ctx,width,height}=canvas, {o,adr,high,low,used}=p
  const right=width-canvas.reserveGutter('right',0)
  const scale=canvas.textScale??1,size=10*scale,anchor=canvas.latestX??right
  for(const [side,price] of [['high',high],['low',low]] as const){
    const y=canvas.y(price);if(y===null||y<0||y>height)continue
    ctx.strokeStyle=String(side==='high'?o.upColor:o.downColor);ctx.lineWidth=1.5;ctx.setLineDash([6,4]);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.stroke();ctx.setLineDash([])
    ctx.fillStyle=ctx.strokeStyle;ctx.font=`${size}px ${FONT}`;ctx.textAlign='right';ctx.textBaseline='bottom'
    drawStudyLabel(canvas,`ADR ${o.len} ${side} ${price.toFixed(2)}`,anchor-6,y-2,size,anchor,y)
  }
  const text=`ADR ${adr.toFixed(2)} · ${used.toFixed(0)}% used`,font=Number(o.font)*scale
  ctx.font=`600 ${font}px ${FONT}`;const w=ctx.measureText(text).width+12*scale,x=o.align==='left'?8:right-w-8
  const h=font+8*scale
  canvas.labelSlots?.reserve(x,x+w,26,26+h)
  ctx.fillStyle=String(o.bg);ctx.fillRect(x,26,w,h);ctx.fillStyle=String(o.textColor);ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillText(text,x+6*scale,26+h/2)
}

export function paintTechnicalOverlay(canvas:TVCanvas,payload:unknown):void {
  if(!payload||typeof payload!=='object'||!('type' in payload))return
  const p=payload as Payload
  canvas.ctx.save()
  try {
    switch(p.type){
      case 'EMA5Labels': paintLabels(canvas,p);break
      case 'Figures': paintFigures(canvas,p);break
      case 'IRWP': paintIRWP(canvas,p);break
      case 'PO3': paintPO3(canvas,p);break
      case 'VOL': paintVOL(canvas,p);break
      case 'RegChannel': paintChannel(canvas,p);break
      case 'ZigZag': paintZigZag(canvas,p);break
      case 'ADR': paintADR(canvas,p);break
    }
  } finally { canvas.ctx.restore() }
}
