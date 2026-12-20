// Compare visible paint operations, not canvas backing-store pixels. No browser fonts or timeScale interpolation.
export function frame(rows, {spacing=10,visible=rows.length,gutter=0,gapBar={2:1,4:3,10:7}[spacing],height=40000,top=height,pixelsPerUnit=1,paneWidth,xOrigin=0,characterWidth=5}={}) {
  const from=Math.max(0,rows.length-visible), index=new Map(rows.map(([t],i)=>[t,i])), records=[]
  const width=paneWidth??spacing*(rows.length-from)+1000, pixel=i=>(i-from)*spacing+xOrigin,y=v=>(top-v)*pixelsPerUnit
  let path=[],dash=[],stack=[]
  const fields=['font','fillStyle','strokeStyle','lineWidth','textAlign','textBaseline','lineJoin']
  const ctx={lineWidth:1,save(){stack.push([fields.map(k=>ctx[k]),dash])},restore(){const [s,d]=stack.pop();fields.forEach((k,i)=>ctx[k]=s[i]);dash=d},scale(){},
    beginPath(){path=[]},closePath(){path.push(['z'])},moveTo(...p){path.push(['m',...p])},lineTo(...p){path.push(['l',...p])},
    arc(...p){path.push(['arc',...p])},roundRect(...p){path.push(['roundRect',...p])},setLineDash(d){dash=d},
    createLinearGradient(...coords){return {coords,stops:[],addColorStop(pos,color){this.stops.push([pos,color])}}},
    stroke(){records.push(['stroke',path,ctx.strokeStyle,ctx.lineWidth,dash])},fill(){records.push(['fill',path,ctx.fillStyle])},
    fillRect(...p){records.push(['fillRect',p,ctx.fillStyle])},strokeRect(...p){records.push(['strokeRect',p,ctx.strokeStyle,ctx.lineWidth,dash])},
    fillText(...p){records.push(['text',p,ctx.fillStyle,ctx.font,ctx.textAlign,ctx.textBaseline])},measureText(s){return {width:s.length*characterWidth}}}
  const barSpace={bar:spacing,gapBar}; if(gapBar==null)throw Error('Supply the native gapBar at this zoom')
  const native={ctx,bounding:{width,height},visibleRange:{from,to:rows.length},barSpace,xAxis:{convertToPixel:pixel},yAxis:{convertToPixel:y}}
  return {records,native,paint(Primitive,result){
    const p=new Primitive(),scale={options:()=>({barSpacing:spacing}),getVisibleRange:()=>({from:rows[from][0],to:rows.at(-1)[0]}),timeToCoordinate:t=>index.has(t)?pixel(index.get(t)):null,timeToIndex:t=>index.get(t)??null,logicalToCoordinate:pixel}
    p.attached({chart:{timeScale:()=>scale},series:{priceToCoordinate:y,coordinateToPrice:v=>top-v/pixelsPerUnit},requestUpdate(){}})
    const declaration={id:0,kind:'screenText',style:{tvGutter:{side:'right',width:gutter}}}
    p.setDraws(gutter?[...result.draws,declaration]:result.draws)
    for(const view of p.paneViews())view.renderer().draw({useBitmapCoordinateSpace:fn=>fn({context:ctx,bitmapSize:{width,height},horizontalPixelRatio:1,verticalPixelRatio:1})})
  }}
}
