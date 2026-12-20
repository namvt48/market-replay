// The caller owns the market-data snapshot for this replay instant. Validate its shape
// once per immutable object, before it can enter any worker or renderer calculation.
export type PriceRow = [number, number, number]
export type TradePrint = [number, number | null, number, number | boolean]
const validated = new WeakMap<object,string>()
const finite = (n:unknown):n is number=>typeof n==='number' && Number.isFinite(n)
const quantity = (n:unknown):n is number=>finite(n) && n>=0
const side = (n:unknown)=>typeof n==='boolean'||n===0||n===1
const priceRow = (r:unknown)=>Array.isArray(r) && r.length===3 && finite(r[0]) && quantity(r[1]) && quantity(r[2])

export function footprints(data:unknown):Record<string,PriceRow[]>|undefined {
  if(data===undefined)return undefined
  if(typeof data!=='object'||data===null||Array.isArray(data))throw Error('Invalid historical footprintByTime')
  if(validated.get(data)!=='footprint'){
    for(const [key,rows] of Object.entries(data)) {
      if(!/^\d+$/.test(key)||!Number.isSafeInteger(+key)||+key%60!==0||!Array.isArray(rows)||!rows.every(priceRow))throw Error('Invalid footprint minute or [price,bid,ask] row')
    }
    validated.set(data,'footprint')
  }
  return data as Record<string,PriceRow[]>
}

interface Packets { prints:TradePrint[]; big:number[][]; heat:unknown[][]; sessionProfile:PriceRow[]; levels:[number,string][] }
export function packet<K extends keyof Packets>(key:K,data:unknown):Packets[K]|undefined {
  if(data===undefined)return undefined
  if(!Array.isArray(data))throw Error(`Invalid historical ${key}`)
  if(validated.get(data)!==key){
    let previous=-Infinity
    for(const r of data){
      if(!Array.isArray(r)||!finite(r[0]))throw Error(`Invalid ${key} row`)
      let valid:boolean
      if(key==='prints')valid=r.length>=4&&(r[1]===null||finite(r[1]))&&quantity(r[2])&&side(r[3])&&r[0]>=previous
      else if(key==='big')valid=r.length>=4&&finite(r[1])&&quantity(r[2])&&side(r[3])&&(r[4]==null||Number.isInteger(r[4])&&r[4]>0)&&(r[5]==null||quantity(r[5]))&&(r[6]==null||finite(r[6]))&&(r[7]==null||finite(r[7]))
      else if(key==='heat')valid=r.length>=3&&r[0]>=previous&&[r[1],r[2]].every(book=>Array.isArray(book)&&book.every(level=>Array.isArray(level)&&finite(level[0])&&quantity(level[1])))
      else if(key==='sessionProfile')valid=priceRow(r)
      else valid=typeof r[1]==='string'
      if(!valid)throw Error(`Invalid ${key} row or timestamp ordering`)
      previous=r[0]
    }
    validated.set(data,key)
  }
  return data as Packets[K]
}
