// Identical fixed-axis geometry for archive callbacks and the production painter.
// Save/restore, colors, font metrics and GPU rasterization are not compared.
export function geometry(rows, id) {
  const points = [], width = 1200, height = id.includes('SMILE') ? 360 : 750
  const x = t => (t-rows[0][0])/6+5, y = p => (28000-p)*.5, unY = p => 28000-2*p
  const methods = ['fillRect','strokeRect','moveTo','lineTo','arc','rect','roundRect','fillText']
  const ctx = Object.fromEntries(methods.map(m => [m,(...a)=>points.push([m,...a.map(v=>typeof v==='number'?Math.round(v*1e8)/1e8:v)])]))
  for(const m of ['beginPath','closePath','save','restore','clip','stroke','fill','setLineDash']) ctx[m]=()=>{}
  ctx.measureText=s=>({width:s.length*5}); ctx.createLinearGradient=()=>({addColorStop(){}})
  const list=rows.map(([t,o,h,l,c,v])=>({timestamp:t*1000,open:o,high:h,low:l,close:c,volume:v}))
  const canvas={ctx,width,height,barSpacing:10,x,y,priceAtY:unY,visibleFrom:rows[0][0],visibleTo:rows.at(-1)[0],reserveGutter:()=>0}
  const plot={ctx,bounding:{width,height},kLineDataList:list,barSpace:{bar:10},xAxis:{convertToPixel:i=>x(rows[i][0])},yAxis:{convertToPixel:y,convertFromPixel:unY},visibleRange:{from:0,to:rows.length}}
  return {points,canvas,plot}
}
