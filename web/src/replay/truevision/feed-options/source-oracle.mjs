// node source-oracle.mjs <verified archive> <native-capture-dir> <output.json>
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {createContext,runInContext} from 'node:vm'
import assert from 'node:assert/strict'
import {geometry} from './parity-axis.mjs'
const [, , archive, captures, out] = process.argv, j=p=>JSON.parse(readFileSync(p)), capture=n=>j(join(captures,n+'.json'))
const lock=j(new URL('../options/source-evidence.json',import.meta.url)).files
const hash=s=>createHash('sha256').update(s).digest('hex')
function src(name){const s=readFileSync(join(archive,'source',name),'utf8');assert.equal(hash(s),lock['source/'+name].sha256);return s}
const opt=capture('option'), more=capture('option-more'), walls=capture('iv'), dec4=capture('dec4-base'), vix=capture('peer-vix')
const all=capture('footprints').rows.map(([k])=>k), bars=all.filter(([t])=>t>=1796221800), tradeBars=dec4.nq.filter(([t])=>t>=1796394600&&t<=1796418000)
const S={symbol:'NQ',gex:opt.gex,tv:more.quote,ohlc:all,last:bars.at(-1)[4]}, replay={on:true,t:opt.cursor}
const ctx=createContext({S,replay,opt,more,walls,vix,reg:{},EXTRA_CATALOG:[],EXTRA_DEFAULTS:{},EXTRA_FIELDS:{},LEGEND_VAL:{},light:false,FONT:'Inter',COL:{up:'#22ab94',down:'#f23645',amber:'#f5c542',violet:'#a78bfa'},
  noteFor(){},stripW:()=>0,stripBar:()=>0,barSec:()=>60,tickOf:()=>.25,px:x=>Number(x).toFixed(2),rgba:(c)=>c,L_:()=>({}),nyOffset:()=>-18000,nyMinute:t=>({m:(t-18000)%86400/60|0}),lowerBound:(rows,t)=>{const i=rows.findIndex(r=>r[0]>=t);return i<0?rows.length:i}})
const run=s=>runInContext(s,ctx,{timeout:3000}), lines=(s,a,b)=>s.split('\n').slice(a-1,b).join('\n')
run('const klinecharts={registerIndicator:o=>reg[o.name]=o},optsOf=id=>EXTRA_DEFAULTS[id];')
run(src('gex.js'));run(src('optflow.js'));const app=src('app.js');run(lines(app,170,226)+ '\n'+lines(app,227,228)+'\n'+lines(app,233,235)+'\n'+lines(app,314,346))
const lvl={place:'last',gap:0,style:'box',colorMode:'type',labels:true,etfScale:false,alpha:1,textSize:11,lineStyle:'solid'}
ctx.lvl=lvl;run(`EXTRA_DEFAULTS.TV_LEVELS=lvl; GEXDAY.key='QQQ|2026-12-02';GEXDAY.g=S.gex;LVR.key='QQQ|2026-12-02|10:10';LVR.tv=more.quote;
IVW.busy=true;IVW.d=walls.intraday;EODQ.busy=true;EODW['QQQ|2026-12-01']={d:opt.ivEOD};SMI.busy=true;SMI.d=opt.smile;SMR.key='QQQ|2026-12-02';SMR.d=more.smileRef;
EXTRA_DEFAULTS.TV_ATRAIN.weekly=false;optF.busy=true;`)
const draws={}
for(const id of ['TV_LEVELS','TV_GEXHEAT','TV_GREEKS','TV_PXGAMMA','TV_GEXLV','TV_SMILE','TV_SMILEBOX','TV_ATRAIN','TV_IVWALL','TV_IVWALL@intraday']){
  const name=id.split('@')[0], {points,plot}=geometry(bars,id);ctx.plot=plot
  if(name!==id)run('EXTRA_DEFAULTS.TV_IVWALL.mode="live"')
  run(`reg.${name}.draw(plot);reg.TV_TOPTAGS.draw(plot)`);assert.ok(points.length,id)
  draws[id]={commands:points.length,sha256:hash(JSON.stringify(points))}
}
const v0=vix.vixCloses.at(-1).c, open=bars[0][1], span=open*v0/15.874/100, er={open,vix:v0,now:vix.vixRows.at(-1)[4],pts:span}
const list=tradeBars.map(([t])=>({timestamp:t*1000}));ctx.list=list;ctx.flows=dec4.premiumTape;S.gex=dec4.gex;run('optF.etf="QQQ";optF.flows=flows;')
const panes={};for(const id of ['TV_NETGEX','TV_PREMFLOW','TV_NETDRIFT']){const rows=run(`reg.${id}.calc(list)`);panes[id]={bars:rows.length,sha256:hash(JSON.stringify(rows))}}
const name='verification/option-snapshot.json',raw=readFileSync(join(archive,name));assert.equal(hash(raw),lock[name].sha256)
const q=JSON.parse(raw),snapshotDraws={},snapBars=tradeBars.filter(([t])=>t<=q.anchor.barEpoch)
replay.on=false;S.optx=q.optionPack;S.gex={ticker:q.etf};S.tv={spot:q.anchor.spot,spot_ts:new Date(q.anchor.spotEpoch*1000).toISOString()}
S.ohlc=[[q.anchor.barEpoch,null,null,null,q.anchor.close]];assert.equal(run('etfRatio()'),q.actualRatio)
for(const id of ['TV_OPTLV','TV_HAU','TV_PREMSTRIKE']){
  const {points,plot}=geometry(snapBars,id);ctx.plot=plot;run(`reg.${id}.draw(plot)`);assert.ok(points.length,id)
  snapshotDraws[id]={commands:points.length,sha256:hash(JSON.stringify(points))}
}
writeFileSync(out,JSON.stringify({draws,snapshotDraws,panes,er,levelInputs:lvl,bars,tradeBars},null,0)+'\n')
console.log(JSON.stringify({draws,snapshotDraws,panes,er},null,2))
