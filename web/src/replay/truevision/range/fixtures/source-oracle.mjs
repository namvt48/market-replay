// Offline fixture generator only. Read ONLY digest-pinned study kernels, draw callbacks,
// literal configurations and the table/colour helpers; never run the page or fetch inputs.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createContext, runInContext } from 'node:vm'
import { camera } from './trace.mjs'

const hashes = {
  ixr: '82ac7292bf93208979c897f2c6bf71c2c07675b7a8f746251aff07b86168eef9',
  range: '23e68c86a4175a2b322e7ca2de268540f28eeb6d2dab70097cdca1d548f612de',
  qt: 'f0152e9d2bb30b3fc70f7d55ccb7d49faf28ad5ccde51601525d0fcba57c1620',
  app: '9fd22be3855255b6d35680ae25cf47318a7b3f7e62f2fb543ba2092a61b87544',
}
function lines(dir, name) {
  const b = readFileSync(join(dir, 'source', name + '.js'))
  if (createHash('sha256').update(b).digest('hex') !== hashes[name]) throw Error('Changed source: '+name)
  const s = b.toString().split('\n')
  return (a,b=a) => s.slice(a-1,b).join('\n')
}
export function sourceOracle(dir) {
  const ix=lines(dir,'ixr'), rg=lines(dir,'range'), qt=lines(dir,'qt'), app=lines(dir,'app')
  const script = [ix(10,71), ix(74,111), ix(114,186), ix(194,203), ix(228,279), ix(284,417), ix(422,431), ix(433,434),
    rg(6,29), rg(38,92), rg(98,148), rg(153,160), app(31,35), qt(345), qt(357,364)].join('\n')
  const defs={}, ids={}; let opts={}
  const env = createContext({ S:{}, EXTRA_DEFAULTS:defs, tf:1, BT:{k:'m',n:1}, tickOf:()=>0.25, light:false,
    klinecharts:{registerIndicator:o=>{ids[o.name]=o}}, optsOf:id=>({...defs[id], ...opts}), noteFor:()=>{},
    idxOf:(bars,ms)=>{let a=0,b=bars.length;while(a<b){const m=(a+b)>>>1;if(bars[m].timestamp<=ms)a=m+1;else b=m}return a-1},
  }, {codeGeneration:{strings:false,wasm:false}})
  runInContext(script,env,{timeout:1000})
  function run(id, rows, days, inputs, narrow, minutes, cursor) {
    opts=inputs;const c=camera(rows,narrow)
    env.stripW = () => narrow ? 220 : 0
    env.S={symbol:'cme|NQ',ohlc:minutes,days:days.filter(d=>d.t+23*3600<=cursor)}
    env.id=id; env.indicator=ids[id]
    env.args={ctx:c.ctx,kLineDataList:rows.map(([t,open,high,low,close])=>({timestamp:t*1000,open,high,low,close})),bounding:c,
      visibleRange:{from:c.from,to:rows.length},xAxis:{convertToPixel:c.pixel},yAxis:{convertToPixel:c.y},barSpace:{bar:c.barSpacing}}
    // Reset the client's length/tail-only memo between independent feeds, settings and projections.
    runInContext('twMemo.key=gbtMemo.key=cbmMemo.key=gbrMemo.key=sdrMemo.key=asiaMemo.key=dttMemo.key=""; indicator.draw(args)',env,{timeout:2000})
    return c.summarize()
  }
  const memo = {
    IXR_NWOG:'nwogs()', IXR_CBMOR:'cbmMemo.days', IXR_TIMEWIN:'twMemo.wins',
    IXR_GBT:'({marks:gbtMemo.marks, boxes:gbtMemo.boxes})', IXR_GBR69:'gbrMemo.r',
    IXR_SDR69:'sdrMemo.r', TV_ASIA:'asiaMemo.r', TV_DTT:'dttMemo.r',
  }
  return {ids:Object.keys(ids), hashes:{...hashes}, draw(id,rows,days,inputs={},narrow=false) {
    return run(id,rows,days,inputs,narrow,rows,rows.at(-1)[0])
  }, inspect(id,rows,minutes,days,cursor) {
    if (!Object.hasOwn(memo,id)) throw Error('Unknown pinned memo: '+id)
    const canvas=run(id,rows,days,{},false,minutes,cursor)
    return {canvas, options:structuredClone(defs[id]), raw:structuredClone(runInContext(memo[id],env,{timeout:1000}))}
  }}
}
