// Canonical timestamped records. Preserve duplicates, unrounded prices, and nominal future bar slots.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const dateNY = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const timeNY = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export const etDate = t => dateNY.format(t*1000)
export const sha = s => createHash('sha256').update(s).digest('hex')
export const stable = v => JSON.stringify(v,(_k,x)=>x && typeof x==='object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])) : x)
export const tickRow = b => [b.time,b.openTicks/4,b.highTicks/4,b.lowTicks/4,b.closeTicks/4,b.volume]
const candle = ([t,open,high,low,close]) => ({timestamp:t*1000,open,high,low,close})
export const candleFields = ({timestamp,open,high,low,close}) => ({timestamp,open,high,low,close})

// Only representation adaptation: side markers have prices in worker state, but the original draw
// reads low/high directly at the mark. Exact canvas-command comparison checks this independently.
export function fromOracle(id,raw,o,rows) {
  let state=raw, extra={}
  if (id==='IXR_CBMOR') state=raw.slice(-(o.todayOnly?1:o.days))
  if (id==='TV_ASIA') state={...raw,c7:raw.c7.map(candleFields),t29:raw.t29.map(m=>({...m,price:rows[m.i][m.up?3:2]}))}
  if (id==='TV_DTT') {
    const price=m=>({...m,price:rows[m.i][m.side>0?3:2]})
    state={...raw,marks:raw.marks.map(price),ones:raw.ones.map(price)}
  }
  if(id==='IXR_GBR69') {
    assert.equal(o.method,'range','this capture exercises the range branch only')
    extra={dev:raw.dev,candles:o.preColor?rows.flatMap((r,i)=>timeNY.format(r[0]*1000)<'09:30'?[{i,...candle(r)}]:[]):[]}
  }
  return {id,state,o,times:rows.map(r=>r[0]),...extra}
}

export function features({id,state:s,times,o,dev,candles}) {
  function at(i) {
    assert.ok(Number.isInteger(i)&&i>=0,`invalid logical index ${i}`)
    return times[i] ?? times.at(-1)+(i-times.length+1)*60
  }
  const record=(kind,t,v)=>({kind,t,...v})
  function indexed(kind,r) {
    const a=Object.fromEntries(Object.entries(r).map(([k,v])=>[k,['i','i0','i1','from'].includes(k)?at(v):v]))
    if(kind==='root') a.end=at(r.i+o.rootBars)
    if(kind==='line') a.end=at(r.i+o.ext)
    return record(kind,a.i??a.i0,a)
  }
  switch(id) {
    case 'IXR_NWOG':return s.map(g=>record('week',g.t0,g))
    case 'IXR_CBMOR':return s.map(({t,base})=>record('baseOpen',t/1000,{base}))
    case 'IXR_TIMEWIN':return s.map(w=>indexed('window',w))
    case 'IXR_GBT':return [...s.marks.map(m=>indexed('mark',m)),...s.boxes.map(b=>indexed('box',b))]
    case 'TV_ASIA':return [...(s.ndog?[indexed('ndog',s.ndog)]:[]),...s.roots.map(m=>indexed('root',m)),...s.t29.map(m=>indexed('t29',m)),...s.c7.map(k=>record('07:00',k.timestamp/1000,candleFields(k)))]
    case 'TV_DTT':return [...s.lines.map(m=>indexed('line',m)),...s.marks.map(m=>indexed('mark',m)),...s.ones.map(m=>indexed('one',m))]
    case 'IXR_GBR69':return [record('baseProfile',s.bEnd/1000,{...s,effectiveDeviation:dev}),...candles.map(k=>indexed('preopenCandle',k))]
    case 'IXR_SDR69':return [record('baseRange',s.bEnd/1000,Object.fromEntries(['rh','rl','hT','lT','bEnd','bOpen'].map(k=>[k,s[k]])))]
    default:throw Error(id)
  }
}

function difference(a,b,key) {
  const counts=new Map()
  for(const v of b){const k=key(v);counts.set(k,(counts.get(k)??0)+1)}
  return a.filter(v=>{const k=key(v),n=counts.get(k)??0;if(!n)return true;counts.set(k,n-1);return false})
    .sort((x,y)=>x.t-y.t||stable(x).localeCompare(stable(y),'en'))
}
// Only the ATR-derived price offset is subject to cent-display rounding; times, styles, counts,
// marker values and price levels must still match exactly. This is not a pixel tolerance.
const cents=v=>stable(v.kind==='window'?{...v,off:Number(v.off.toFixed(2))}:v)
export function diff(source,local) {
  const sourceOnly=difference(source,local,stable), localOnly=difference(local,source,stable)
  return {source:source.length,local:local.length,matched:source.length-sourceOnly.length,exact:!sourceOnly.length&&!localOnly.length,
    centDisplayOnlyRule:{sourceOnly:difference(sourceOnly,localOnly,cents).length,localOnly:difference(localOnly,sourceOnly,cents).length},
    sourceOnly,localOnly}
}
export function byKind(rows) {
  const out={}
  for(const r of rows) {
    const a=out[r.kind]??={count:0,first:r.t,last:r.t};a.count++;a.first=Math.min(r.t,a.first);a.last=Math.max(r.t,a.last)
  }
  return out
}

// Coverage uses feature origin, not the local index in a different chart. An in-coverage mark is
// never thrown out for missing confirmation/warmup at the boundary. Spanning extensions tracked separately.
export function inWindow(id,r,window) {
  const w=id==='IXR_NWOG'?window.days:id==='IXR_CBMOR'||r.kind==='baseRange'||r.kind==='baseProfile'?window.minutes:window.chart
  return id==='IXR_CBMOR'? etDate(r.t)>=etDate(w[0])&&etDate(r.t)<=etDate(w[1]):r.t>=w[0]&&r.t<=w[1]
}
export function overlapsBoundary(r,window) {
  return Math.min(r.t,r.from??r.t)<window.chart[0]&&Math.max(r.t,r.i1??r.end??r.t)>=window.chart[0]
}
export function levels(id,p) {
  const s=p.state
  switch(id) {
    case 'IXR_NWOG': {const g=s[0],level=f=>g.btm+(g.top-g.btm)*f;return {currentWeek:g.date,low:g.btm,q1:level(.25),mid:level(.5),q3:level(.75),high:g.top}}
    case 'IXR_CBMOR': {const {t,base}=s.at(-1);return {t:t/1000,base,...Object.fromEntries([.004375,.00875,.0175,.035,.07].flatMap((r,i)=>[[`+R${i+1}`,base*(1+r)],[`-R${i+1}`,base*(1-r)]]))}}
    case 'IXR_GBR69':return {...s,equilibrium:(s.rh+s.rl)/2,effectiveDeviation:p.dev}
    case 'IXR_SDR69':return {high:s.rh,low:s.rl,eq:(s.rh+s.rl)/2,open:s.bOpen,dev:s.rh-s.rl,
      extensions:Object.fromEntries(p.o.sdLevels.split(/[,\s]+/).filter(Boolean).map(Number).map(n=>[n,{up:s.rh+n*(s.rh-s.rl),down:s.rl-n*(s.rh-s.rl)}]))}
    case 'TV_ASIA':return {ndog:s.ndog&&{...s.ndog,i:p.times[s.ndog.i]},candle07:candleFields(s.c7[0])}
    case 'IXR_GBT':return {latestMark:features(p).filter(r=>r.kind==='mark').at(-1),latestBox:features(p).filter(r=>r.kind==='box').at(-1)}
    case 'IXR_TIMEWIN':return {lastWindow:features(p).at(-1)}
    case 'TV_DTT':return {lines:features(p).filter(r=>r.kind==='line')}
  }
}
