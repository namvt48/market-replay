import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { URL } from 'node:url'

const fixture = name => JSON.parse(gunzipSync(readFileSync(new URL(name, import.meta.url))))
/** @type {{bar:number[][],days:[number,number,number|null][]}} */
export const market = fixture('nq-1m.json.gz')
/** @type {number[][]} */
export const baseRows = fixture('nq-base-volume.json.gz')
export const days = market.days.map(([t,o,c])=>({t,eth:{o,c}}))
const sequence = n => Array.from({length:n},(_,i)=>i+1)
const R=baseRows.length,M=market.bar.length
/** @type {[string, 'base'|'market', number[], Record<string,number|string|boolean>?, boolean?][]} */
export const cases=[
  ['TV_DTT','base',sequence(R)],
  ['TV_DTT','base',[81,121,R],{strat:true,mode:'all',t29:true,ext:11}],
  ['TV_DTT','base',[R],{mode:'last',swing:3,marks:false}],
  ['IXR_SDR69','base',[179,180,181]],
  ['IXR_GBR69','base',[179,180,181]],
  ['IXR_GBR69','base',[181],{method:'atr',atrLen:9,cyanStyle:'lines',gb2Shift:1}],
  ['IXR_GBR69','base',[181],{method:'std',stdVal:0.32,preColor:false,box:true,border:true}],
  ['IXR_NWOG','market',[1,1380,M]],
  ['IXR_NWOG','market',[M],{count:1,metric:'ticks',threshold:200,custom:true,customDate:'2026-11-16T15:00:00Z'}],
  ['IXR_NWOG','market',[M],{count:2,labelOffset:80},true],
  ['IXR_TIMEWIN','market',[111,112,130,M-10,M-9,M]],
  ['IXR_TIMEWIN','market',[M],{w1:'2357-0004',on2:false,on3:false}],
  ['IXR_CBMOR','market',[359,360,361,1379,1380,1381,M-1,M]],
  ['TV_ASIA','market',[7,8,139,360,1380,1381,M]],
  ['TV_ASIA','market',[M],{rootMacro:true,t29Sess:'asia',ndogSplit:0,ndogLabels:true},true],
  ['IXR_GBT','market',[...sequence(25),M]],
  ['IXR_GBT','market',[M],{numFilter:true,numList:'29,71',fvgPreset:'OB',hippoExtend:17},true],
]
export function digestSeries(traces) {
  return createHash('sha256').update(JSON.stringify(traces)).digest('hex')
}
