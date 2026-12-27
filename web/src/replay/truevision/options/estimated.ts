import { pxgWalls } from './drawing-math.js'
import { namedStrikes, projectStrikes } from './project-levels.js'
import type { Surface } from './archive'

type Interest = [number, number | null, number | null]
export type GreekRow = [number, number | null, number | null, number | null]
export type WallIV = [number, number, number, number, number]
export interface OptionInputs { oi: Interest[]; iv: WallIV | null; greeks: GreekRow[] }
export type ModelRow = [number, number[], [number,number,number][], OptionInputs]

// Độ dốc tổng payout ngay sau K: số call <= K trừ số put > K.
// Chọn strike thấp nhất nếu đồng hạng. Thiếu một chân thì không coi OI đó bằng 0.
export function interestLevels(rows: Interest[]) {
  let maxC = 0, maxP = 0, slope = 0, complete = true
  let oic: number | null = null, oip: number | null = null, mp: number | null = null
  for (const [k,c,p] of rows) {
    if (c == null || p == null) complete = false
    if (c != null && c > maxC) { maxC = c; oic = k }
    if (p != null && p > maxP) { maxP = p; oip = k }
    if (p != null) slope -= p
  }
  if (complete && maxC && maxP) {
    for (const [k,c,p] of rows) {
      slope += c! + p!
      if (slope >= 0) { mp = k; break }
    }
  }
  return {oic,oip,mp}
}

export function exposures(gamma: ModelRow[2], greeks: GreekRow[]): Surface {
  const surface: Surface = {}
  for (const [strike,call,put] of gamma) surface[strike] = [call-put,null,null,null,call,-put]
  for (const [strike,vex,cex,dex] of greeks) {
    const row = surface[strike] ??= [null,null,null,null,null,null]
    row[1] = vex; row[2] = cex; row[3] = dex
  }
  return surface
}

export function estimate(row: ModelRow) {
  const [time,path,gamma,extra] = row
  const surface = exposures(gamma,extra.greeks)
  const walls = pxgWalls(surface,path[0])
  const interest = interestLevels(extra.oi)
  const strikes = namedStrikes({...walls,...interest})
  const gex = strikes.filter(s => ['cw','pw','gc','gp','flip'].includes(s.key))
  return {time,surface,walls,strikes,gex,mp:interest.mp,iv:extra.iv}
}
export type Estimate = ReturnType<typeof estimate>

export function projectedGex(frame: Estimate, spot: number, close: number) {
  const list = projectStrikes(frame.gex,'QQQ',spot,close).map(l=>({p:l.y,name:l.name,pts:1}))
  return {list,ratio:close/spot}
}
