import type {TVCanvas} from '../canvas'

// [time, value, vendor colour index (−1/0/1), hollow]: native coordinates depend on live zoom.
export type Glyph=[number,number,number,boolean]
export type Figures={type:'Figures';circle:boolean;items:Glyph[]}
export function gapBar(spacing:number):number {
  let gap=Math.floor(spacing>3?.88*spacing:spacing)
  if(spacing<=3&&gap===spacing)gap--
  return Math.max(1,gap%2===0?gap-1:gap)
}
export function paintFigures(c:TVCanvas,{circle,items}:Figures){
  const {ctx}=c,half=Math.floor(gapBar(c.barSpacing)/2),base=c.y(0)
  let lo=0,hi=items.length
  while(lo<hi){const i=(lo+hi)>>>1;if(items[i][0]<c.visibleFrom)lo=i+1;else hi=i}
  for(let i=lo;i<items.length;i++){
    const [time,v,side,stroke]=items[i];if(time>c.visibleTo)break
    const x=c.x(time),y=c.y(v);if(x===null||y===null)continue
    const color=side>0?'rgba(45, 192, 142, .7)':side<0?'rgba(249, 40, 85, .7)':'#888888'
    ctx.fillStyle=color;ctx.strokeStyle=color;ctx.lineWidth=1
    if(circle){ctx.beginPath();ctx.arc(x,y,Math.max(1,half),0,Math.PI*2);ctx.fill()}
    else if(base!==null){const h=v===0?0:Math.max(1,Math.abs(base-y));if(stroke)ctx.strokeRect(x-half,Math.min(y,base),Math.max(1,2*half),h);else ctx.fillRect(x-half,Math.min(y,base),Math.max(1,2*half),h)}
  }
}
