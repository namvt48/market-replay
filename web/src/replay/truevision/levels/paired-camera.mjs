// Semantic Canvas 2D commands in local pane coordinates (panel columns start at x=0).
// Save/restore matters: opacity, font and dash are part of the comparison. DPI and text
// measurement are controlled, not a claim of equal browser pixels or native font metrics.
export function camera(rows, from, height, top, scale) {
  const width=1280, barSpacing=(width-40)/(rows.length-from), pixel=i=>(i-from)*barSpacing+3
  const index=new Map(rows.map(([t],i)=>[t,i])), events=[], stack=[]
  let state={fillStyle:'#000000',strokeStyle:'#000000',globalAlpha:1,font:'10px sans-serif',lineWidth:1,textAlign:'start',textBaseline:'alphabetic',dash:[]}, path=[]
  const ctx={save(){stack.push({...state})},restore(){state=stack.pop()},beginPath(){path=[]},closePath(){path.push(['close'])},
    moveTo(x,y){path.push(['M',x,y])},lineTo(x,y){path.push(['L',x,y])},arc(...a){path.push(['arc',...a])},rect(...a){path.push(['rect',...a])},
    setLineDash(a){state.dash=[...a]},stroke(){events.push(['stroke',path,state.strokeStyle,state.globalAlpha,state.lineWidth,state.dash])},
    fill(){events.push(['fill',path,state.fillStyle,state.globalAlpha])},fillRect(...a){events.push(['fillRect',...a,state.fillStyle,state.globalAlpha])},
    strokeRect(...a){events.push(['strokeRect',...a,state.strokeStyle,state.globalAlpha,state.lineWidth,state.dash])},
    fillText(...a){events.push(['text',...a,state.fillStyle,state.font,state.textAlign,state.textBaseline,state.globalAlpha])},
    measureText(text){return {width:String(text).length*6}},clip(){},translate(){},setTransform(){},clearRect(){}}
  for(const key of Object.keys(state)) Object.defineProperty(ctx,key,{get:()=>state[key],set:v=>{state[key]=v}})
  return {width,height,ctx,events,barSpacing,pixel,from,x:t=>index.has(t)?pixel(index.get(t)):null,y:p=>(top-p)*scale,
    priceAtY:y=>top-y/scale,visibleFrom:rows[from][0],visibleTo:rows.at(-1)[0],reserveGutter:()=>0,chartTimezone:'America/New_York',light:false}
}
