// Offline fixture generator: node archive-oracle.cjs /path/to/verified/archive file.json.gz
// Only hash-locked, audited chart calculations/declarations. No page initialization, live APIs or script editor.
const fs=require('node:fs'), path=require('node:path'), z=require('node:zlib'), vm=require('node:vm'), crypto=require('node:crypto'), assert=require('node:assert/strict')
const { hashes,spans }=require('./source-lock.json')
const hash=v=>crypto.createHash('sha256').update(v).digest('hex')
function digest(points){
  const norm=points.map(([t,k,v])=>[t,k,+v.toFixed(7)]).sort(([ta,ka],[tb,kb])=>ta-tb||(ka<kb?-1:ka>kb?1:0))
  return {points:norm.length,sha256:hash(JSON.stringify(norm)),last:norm.at(-1)??null}
}
function recorder(){
  const fills=[],paths=[],texts=[]; let p=[]
  const ctx={save(){},restore(){},beginPath(){p=[]},closePath(){},moveTo(x,y){p.push([x,y])},lineTo(x,y){p.push([x,y])},stroke(){paths.push(p)},fill(){},strokeRect(){},fillRect(...args){fills.push(args)},setLineDash(){},fillText(s,x,y){texts.push([s,x,y])},measureText(s){return {width:s.length*5}}}
  return {ctx,paths,fills,texts}
}
function quantize(obj){return JSON.parse(JSON.stringify(obj,(_key,v)=>typeof v==='number'?+v.toFixed(7):v))}
function shapeDigest(obj){const q=quantize(obj);return {sha256:hash(JSON.stringify(q)),count:q.length,last:q.at(-1)??null}}
function readLockedSources(dir){
  const src={};for(const [file,h] of Object.entries(hashes)){const b=fs.readFileSync(path.join(dir,'source',file));assert.equal(hash(b),h,file);src[file]=b.toString().split(/\r?\n/)}
  return src
}
function reference(dir,sample,audit){
  return referenceWithRealm(readLockedSources(dir),sample,audit,spans,seed=>{
    const env=vm.createContext(seed,{codeGeneration:{strings:false,wasm:false}})
    return {env,run:s=>vm.runInContext(s,env,{timeout:3000})}
  })
}
function referenceWithRealm(src,sample,audit,spans,makeRealm){
  const lines=(f,a,b)=>src[f].slice(a-1,b).join('\n'), app=(a,b)=>lines('app.js',a,b), deep=(a,b)=>lines('deep.js',a,b), pine=(a,b)=>lines('pine.js',a,b), atas=(a,b)=>lines('atas.js',a,b), qt=(a,b)=>lines('qt.js',a,b)
  const rows=sample.rows,cursor=rows.at(-1)[0],list=rows.map(([t,open,high,low,close,volume,delta])=>({timestamp:t*1000,open,high,low,close,volume,delta})), snap=([o,h,l,c])=>({o,h,l,c})
  const S={tick:sample.tick,ohlc:sample.minutes??rows,days:sample.days.filter(d=>d[0]+23*3600<=cursor).map(([t,v])=>({t,eth:snap(v)})),weeks:sample.weeks.filter(w=>w[0]<=cursor).map(([t,v])=>({t,...snap(v)}))}
  const opts={},regs={}, {env,run}=makeRealm({S,list,t:{IndicatorSeries:{Price:'price'}},DC_TRANSPARENT:'transparent',BT:{k:'m',n:1},sess:'eth',stripW:()=>audit?.gutter??0,replay:{on:true,t:cursor},optsOf:id=>opts[id],EXTRA_DEFAULTS:opts,klinecharts:{registerIndicator:r=>regs[r.name]=r},light:false,symNow:()=>'NQ',BT_NAME:()=>'1m'})
  // No user style override in these vendor templates. Use signed tokens for palette lookups.
  env.t.PolygonType={Stroke:'stroke',Fill:'fill'};env.j=(_override,_key,fallback)=>fallback
  const clock=audit?.clock??cursor
  run(`const WallDate=Date; Date=class extends WallDate { constructor(...args){super(...(args.length?args:[${clock*1000}]))} static now(){return ${clock*1000}} };`)
  run([app(29,35),app(79,92),app(94,98),app(224,224),atas(6,7),lines('studies.js',8,8),atas(14,51),lines('app.js.L776-818.js',1,43),deep(32,41),deep(44,63),deep(549,562),deep(674,808),deep(927,965),pine(5,99),pine(100,102),pine(108,142),pine(143,190),pine(198,205),pine(224,227),lines('ixr.js',16,18),qt(160,195)].join('\n'))
  Object.assign(opts,run('({'+atas(419,420)+qt(403,403)+deep(882,882)+deep(888,889)+'VOL:'+deep(966,966).match(/VOL: (\{.*?\})/)[1]+'})'))
  opts.DC_ZIGZAG={mode:'ticks',val:20,width:1.5,labels:false,upColor:'#22ab94',downColor:'#f23645'}
  for(const [id,values] of Object.entries(audit?.options??{})) Object.assign(opts[id],values)
  const v=lines('vendor/klinecharts.min.js',7,7);run(v.slice(v.indexOf('function mt('),v.indexOf('function _t(')))
  for(const [id,sp] of Object.entries(spans))regs[id]=run('('+v.slice(sp.first-1,sp.last)+')')
  const menu={EMA:[21],MA:[20,50,200],RSI:[14]}, figures={},geometry={},byId={}
  function summarize(id,values){const points=[];values.forEach((r,i)=>{for(const [k,v] of Object.entries(r)) if(Number.isFinite(v)&&!(id==='VOL'&&k==='d'))points.push([rows[i][0],k,v])});return audit?points:digest(points)}
  for(const [id,reg] of Object.entries(regs)){
    const params=audit?.params?.[id]??menu[id]??reg.calcParams, ind={...reg,calcParams:params,figures:reg.regenerateFigures&&(menu[id]||audit?.params?.[id])?reg.regenerateFigures(params):reg.figures}; byId[id]=ind
    const value=reg.calc(list,ind);ind.result=value
    if(audit||value.some(row=>Object.values(row).some(Number.isFinite)))figures[id]=summarize(id,value)
    if(menu[id]&&!audit)figures[id+':vendor']=summarize(id,reg.calc(list,reg))
  }
  const ema5=run('ema5(list,optsOf("TV_EMA5"))');figures.TV_EMA5=summarize('TV_EMA5',list.map((_,i)=>Object.fromEntries(ema5.flatMap((s,j)=>s?[[`ema${j+1}`,s[i]]]:[]))))
  run('const {ema}=({'+lines('scripts.js.L21-21.js',1,1)+'});'+lines('scripts.js.L10-13.js',1,4))
  for(const [id,name] of [['SCR_Delta_EMA','Delta EMA'],['SCR_EMA_ribbon','EMA ribbon']]){
    const vals=run('((close,delta)=>{'+run('SCR_EXAMPLES['+JSON.stringify(name)+']')+'})(list.map(b=>b.close), list.map(b=>b.delta??0))');figures[id]=summarize(id,list.map((_,i)=>Object.fromEntries(Object.entries(vals).map(([k,s])=>[k,s[i]]))))
  }
  if(audit)return {figures,draw(id,frame){regs[id].draw({...frame,kLineDataList:list,indicator:byId[id]})},glyphs(id){
    const ind=byId[id],f=ind.figures.find(f=>f.type==='bar'||f.type==='circle'),palette=[{upColor:1,downColor:-1,noChangeColor:0}]
    const datum=i=>({kLineData:list[i],indicatorData:ind.result[i]})
    return ind.result.flatMap((row,i)=>{if(!Number.isFinite(row[f.key]))return [];const s=f.styles({prev:datum(i-1),current:datum(i)},ind,{bars:palette,circles:palette});return [[rows[i][0],row[f.key],s.color,...(f.type==='bar'?[s.style==='stroke']:[])]]})
  }}
  for(const id of ['TV_IRWP','TV_PO3','DC_ADR','DC_REGCH','DC_ZIGZAG']){
    const {ctx,paths,fills,texts}=recorder(), ind=byId[id],height=40000,width=list.length*10+1000
    regs[id].draw({ctx,bounding:{width,height},kLineDataList:list,indicator:ind,visibleRange:{from:0,to:list.length},barSpace:{bar:10},xAxis:{convertToPixel:i=>i*10},yAxis:{convertToPixel:v=>height-v}})
    geometry[id]={paths:shapeDigest(paths)}
    if(['TV_IRWP','TV_PO3','DC_ADR'].includes(id))geometry[id].fills=shapeDigest(fills)
    if(id==='TV_PO3'||id==='DC_ADR')geometry[id].texts=shapeDigest(texts)
  }
  return {feed:sample.feed,from:rows[0][0],to:cursor,bars:rows.length,rowsSha256:hash(JSON.stringify(rows)),figures,geometry}
}
module.exports={reference,referenceWithRealm,readLockedSources,digest,recorder,shapeDigest}
if(require.main===module){const [, ,archive,input]=process.argv; console.log(JSON.stringify(reference(archive,JSON.parse(z.gunzipSync(fs.readFileSync(input)))),null,2))}
