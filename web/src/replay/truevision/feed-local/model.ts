import { estimate, type Estimate, type ModelRow } from '../options/estimated'
import { nyDay, type Surface } from '../options/archive'
import type { Checked } from './validate'

const clock = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'})
const frames = new WeakMap<ModelRow,Estimate>()
function frame(row: ModelRow): Estimate {
  let f = frames.get(row)
  if (!f) { f = estimate(row); frames.set(row,f) }
  return f
}

function timeline(slices: [string,Surface][], spot: [string,number][]) {
  const data = []
  let i = -1, gex = 0, dex = 0
  for (const [hm,price] of spot) {
    if (slices[i+1]?.[0] === hm) {
      gex = 0; dex = 0
      for (const row of Object.values(slices[++i][1])) {
        if (row[0]!=null) gex += row[0]
        if (row[3]!=null) dex += row[3]
      }
    }
    data.push([hm,price,gex*1e6,dex*1e6])
  }
  return {fields:['ts','spot','gex','dex'],data}
}

// Không chuyển cả path spot 5 phút vào payload: chỉ chiếu những phút đã đóng.
export function modelFeed(id: string, pack: Checked, at: number, feedNote: string): Record<string,unknown> {
  const rows = pack.rows as ModelRow[]
  const last = pack.availableAt.findLastIndex(t=>t<=at)
  const current = frame(rows[last]), t = current.time, date = nyDay(t), ts = clock.format(t*1000)
  const minute = Math.floor((at-55)/60)*60, price = rows[last][1][(minute-t)/60]
  const base = {date,ticker:'QQQ'}, result = (fields: object, projectionMinute=minute) =>
    ({options:{ticker:'QQQ',days:[{date,...fields}]},projectionMinute,feedNote})
  if (id==='TV_IVWALL') {
    const [atm,up,down,high,low] = current.iv!
    const exps = [{exp:date,dte:0,atm,walls:{1:up,'-1':down,2:high,'-2':low}}]
    return result({iv:[{...base,ts,spot:rows[last][1][0],availableAt:pack.availableAt[last],exps}]},t)
  }
  if (id==='TV_LEVELS' || id==='TV_OPTLV') {
    const {walls,mp,strikes} = current
    const levels = {call_wall:walls.cw,put_wall:walls.pw,flip:walls.flip}
    const optionPack = {...base,levels,maxpain:mp ? [[date,mp]] : []}
    const estimated = strikes.map(({key,k})=>({key,k}))
    const snapshot = {at:Math.max(minute+55,pack.availableAt[last]),spot:price,estimated,optionPack}
    return {...result({snapshots:[snapshot]}),modelFrame:current,modelSpot:price}
  }
  const slices: [string,Surface][] = [], spot: [string,number][] = []
  let first = last
  while (first>0 && rows[first][0]===rows[first-1][0]+300) first--
  for (let i=first;i<=last;i++) {
    const [time,path] = rows[i]
    slices.push([clock.format(time*1000),frame(rows[i]).surface])
    for (let j=0; j<5 && time+j*60<=minute; j++) spot.push([clock.format((time+j*60)*1000),path[j]])
  }
  if (id==='TV_NETGEX') return {...result({timeline:timeline(slices,spot)}), optionMinuteThrough:minute}
  return result({surface:{slices,spot}})
}
