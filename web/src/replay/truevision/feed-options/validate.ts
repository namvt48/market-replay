import { z } from 'zod'
import { archiveFor, releasedArchive, nyEpoch, nyDay, type OptionArchive } from '../options/archive'
import type { Window } from './index'
import { readReference } from '../reference/vps'

// A pack is JSON data: {version:1,symbol,timeframe,options:{ticker,days,...}}.
// Use raw OptionArchive rows, NY HH:mm and Unix seconds, not example/expected outputs.
// A live snapshot also requires observedAt and sourceSha256; its coverage starts
// no earlier than observedAt and ends within the observed minute. An official
// historical row is released at minute close. IV/smile must carry availableAt.
const imports = import.meta.env.PROD
  ? import.meta.glob<string>('./packs/*-v1.json', {query:'?url',import:'default'})
  : import.meta.glob<string>('./packs/*-v1.json', {query:'?raw',import:'default'})
const envelope = z.object({version:z.literal(1),symbol:z.string(),timeframe:z.string(),
  observedAt:z.number().optional(),sourceSha256:z.string().regex(/^[a-f\d]{64}$/).optional(),options:z.unknown().optional(),
  vixRows:z.array(z.tuple([z.number().int(),z.number().positive(),z.number().positive(),z.number().positive(),z.number().positive()])).optional()})
type Pack = {symbol:string; tf:string; observedAt?:number; options?:OptionArchive; vixRows?:number[][]}
const packs = new Map<string,Promise<Pack>>()
async function readEmbedded(name: string) {
  const file = imports[`./packs/${name}-v1.json`]
  if (!file) throw Error(`Missing option pack: ${name}`)
  const data = await file()
  if (!import.meta.env.PROD) return data
  const response = await fetch(data, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('Option pack unavailable: '+name)
  return response.text()
}
async function load(name: string, vps: boolean): Promise<Pack> {
  const raw = vps ? await readReference(name + '-v1.json') : await readEmbedded(name)
  if (raw.length > 4_000_000) throw Error(`Oversized option pack: ${name}`)
  if (name.startsWith('private-')) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)))
    if (name!=='private-'+Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')) throw Error(`Private option pack digest mismatch: ${name}`)
  }
  const p = envelope.parse(JSON.parse(raw)), a = archiveFor(p.options,p.symbol)
  if (p.observedAt !== undefined && !p.sourceSha256) throw Error(`Unidentified snapshot: ${name}`)
  if ((!!a === !!p.vixRows?.length) || (a && !a.days.length)) throw Error(`Invalid option pack: ${name}`)
  if (a) {
    const c = a.conversionCloses
    if (c && (c.symbol !== p.symbol || c.rows.some(([t], i) => t%60 || (i > 0 && t <= c.rows[i-1][0])))) throw Error(`Invalid futures anchor: ${name}`)
    for (const day of a.days) {
      for (const s of [...(day.iv??[]),...(day.smiles??[])]) if (s.date !== day.date || s.ticker !== a.ticker || s.availableAt === undefined || s.availableAt < nyEpoch(day.date,s.ts)) throw Error(`Undated IV/smile: ${name}`)
      for (const s of day.snapshots??[]) if (nyDay(s.at) !== day.date || (s.optionPack && (s.optionPack.ticker !== a.ticker || s.optionPack.date !== day.date)) || (s.conversion && (s.conversion.symbol !== p.symbol || s.conversion.barAt !== Math.floor(s.at/60)*60))) throw Error(`Mismatched option snapshot: ${name}`)
    }
  } else if (p.vixRows!.some(([t,o,h,l,c],i,rows) => t%60 || (i>0 && t<=rows[i-1][0]) || h<Math.max(o,c) || l>Math.min(o,c))) throw Error(`Invalid VIX bar: ${name}`)
  return {symbol:p.symbol,tf:p.timeframe,observedAt:p.observedAt,options:a??undefined,vixRows:p.vixRows}
}
const lastView = new WeakMap<Pack,{at:number; view:OptionArchive}>()
export async function releasedFeed(w: Window, id: string, at: number, vps = false) {
  const key = (vps ? 'vps:' : 'embedded:') + w.pack
  let loaded = packs.get(key)
  if (!loaded) {
    loaded = load(w.pack, vps).catch(error => { packs.delete(key); throw error })
    packs.set(key, loaded)
  }
  const p = await loaded
  if (p.symbol!==w.symbol || p.tf!==w.tf || at<w.first || at>w.last) return undefined
  if (p.observedAt !== undefined && (at<p.observedAt || Math.floor(at/60)!==Math.floor(p.observedAt/60))) return undefined
  const closed = Math.floor((at-55)/60)*60, feedNote = w.partial ?? w.note
  if (p.vixRows) return id === 'TV_ER' ? {vixRows:p.vixRows.filter(([t]) => t<=closed),feedNote} : undefined
  let cached = lastView.get(p)
  if (cached?.at !== at) {
    cached={at,view:releasedArchive(p.options!,at,closed)}
    lastView.set(p,cached)
  }
  return {options:cached.view,optionMinuteThrough:closed,feedNote}
}
