import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { TVContext } from '../contract'
import type { TVCanvas } from '../canvas'
import { studies } from './index'
import { paintProfileOverlay } from './paint'
import oracle from './fixtures/oracles.json'

type Row = [time:number, open:number, high:number, low:number, close:number, volume:number, delta:number, sessionStart?:number, levels?:[number, number, number][]]
const fixture = (name: string): Row[] => JSON.parse(gunzipSync(readFileSync(`src/replay/truevision/profiles/fixtures/${name}.json.gz`)).toString())
const rth = fixture('nq-rth'), replay = fixture('nq-dec02-1100')
function context(rows: Row[], footprint = true): TVContext {
  return { bars: rows.map(([time, o, h, l, c, volume]) => ({ time, openTicks: o*4, highTicks: h*4, lowTicks: l*4, closeTicks: c*4, volume })),
    dailyBars: [], inputs: {}, symbol: 'NQ', tickSize: 0.25, timeframe: '1m', supplemental: {
      deltaByTime: Object.fromEntries(rows.map(r => [r[0],r[6]])),
      ...(footprint ? { footprintByTime: Object.fromEntries(rows.map(r => [r[0],r[8]])) } : {}),
    } }
}
const run = (id: string, c: TVContext, inputs: TVContext['inputs'] = {}) => studies.find(s => s.id === id)!.run({ ...c, inputs })
interface P { poc: number; val: number; vah: number; tot: number; rows: Map<number,[number,number]> }
interface Group { i0: number; i1: number; dir: number; live?: boolean; P: P; profile: { P: P; delta: number; lvns: unknown[]; ledges: unknown[] } }
function prep<T>(id: string, c: TVContext, inputs: TVContext['inputs'] = {}) {
  const payload = run(id, c, inputs).draws[0].style.tvProfile as { prepared: T }
  return payload.prepared
}
const levels = (p: P) => [p.poc,p.val,p.vah,p.tot]
function paint(id: string, c: TVContext, inputs: TVContext['inputs'] = {}, backgroundColor?: string) {
  const labels: string[] = [], rects: { x: number; y: number; w: number; h: number; color: unknown }[] = [], gutters: number[] = []
  const noop = () => undefined
  const ctx = { save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, setLineDash: noop, stroke: noop, rect: noop, clip: noop, translate: noop, strokeRect: noop,
    fillStyle: '', fillRect(this: { fillStyle: string }, x: number,y: number,w: number,h: number) { rects.push({ x,y,w,h,color:this.fillStyle }) },
    fillText(label: string) { labels.push(label) }, measureText: (s: string) => ({ width:s.length*7 }) } as unknown as CanvasRenderingContext2D
  const from = c.bars[0].time, to = c.bars.at(-1)!.time
  const canvas: TVCanvas = { ctx,backgroundColor,width:1200,height:600,barSpacing:2,visibleFrom:from,visibleTo:to,
    x: t => 5 + 1185*(t-from)/(to-from), y: p => (27900-p)*0.9, priceAtY: y => 27900-y/0.9,
    reserveGutter: (_side,w) => { gutters.push(w); return 0 } }
  paintProfileOverlay(canvas,structuredClone(run(id,c,inputs).draws[0].style.tvProfile))
  return { labels,rects,gutters }
}

describe('verified TrueVision NQ profiles', () => {
  it('uses the pane background for chart mode but keeps explicit panel colours independent', () => {
    const c = context(rth)
    expect(paint('TV_PANEL_VP', c, { bgMode: 'chart' }, '#000000').rects[0].color).toBe('#000000')
    expect(paint('TV_PANEL_VP', c, { bgMode: 'custom', bgColor: '#123456' }, '#000000').rects[0].color).toBe('#123456')
  })
  it('labels measured rows, partial rows, mixed inputs and neutral OHLCV-only splits without labelling exact TPO', () => {
    const c=context(rth.slice(0,4)), missing=context(rth.slice(0,4),false)
    expect(run('TV_PANEL_DP', c).legend).toBe('bid/ask footprint')
    const incomplete={...c.supplemental?.footprintByTime as Record<string,[number,number,number][]>}
    incomplete[rth[0][0]]=incomplete[rth[0][0]].slice(1); delete incomplete[rth[1][0]]
    expect(run('TV_PANEL_DP',{...c,supplemental:{...c.supplemental,footprintByTime:incomplete}}).legend).toBe('partial bid/ask footprint + OHLCV estimate')
    expect(run('TV_PANEL_DP',{...missing,supplemental:{}}).legend).toBe('OHLCV estimate (unmeasured bid/ask split 50:50)')
    expect(run('TV_DYN',missing).legend).toContain('OHLCV estimate')
    expect(run('TV_TPO',missing).legend).toBeUndefined()
  })
  it('merges adjacent confirmed FlowEdge legs using their original start timestamps without including gaps or changing total volume', () => {
    const c=context(replay,false), original=prep<Group[]>('TV_FE_SWING',c)
    const start=original[1].i0, g=prep<Group[]>('TV_FE_SWING',c,{merges:String(c.bars[start].time)})[0]
    expect([g.i0,g.i1]).toEqual([original[0].i0,original[1].i1])
    expect(g.profile.P.tot).toBeCloseTo(original[0].profile.P.tot+original[1].profile.P.tot,6)
  })
  it('separates footprint and OHLCV dynamic levels, and does not fill missing minutes of a partially covered 5m bar', () => {
    const c = context(rth.slice(0,60)), noFp = context(rth.slice(0,60),false)
    const end = (x:TVContext) => run('TV_DYN', x, {period:'rth'}).plots.slice(-3).map(p=>p.value)
    expect(end(c)).toEqual([27430.125,27510,27405.5]); expect(end(noFp)).toEqual([27453.875,27515.75,27412.75])
    const five = c.bars.slice(0,5), first = five[0]
    const fiveCtx:TVContext = {...c,timeframe:'5m',bars:[{...first,highTicks:Math.max(...five.map(b=>b.highTicks)),lowTicks:Math.min(...five.map(b=>b.lowTicks)),closeTicks:five[4].closeTicks,volume:five.reduce((v,b)=>v+b.volume,0)}],supplemental:{...c.supplemental,cursorTs:five[4].time}}
    expect(end(fiveCtx)).toEqual([27330.125,27353.75,27317.25])
    const fp = {...c.supplemental!.footprintByTime as Record<string,unknown>}; delete fp[five[2].time]
    expect(end({...fiveCtx,supplemental:{...fiveCtx.supplemental,footprintByTime:fp}})).toEqual([27333.125,27351.75,27320.75])
  })
  it('uses a cursor-limited footprint composite, not final-session nodes during prefix replay', () => {
    const c = context(rth)
    expect(prep('TV_HVN',c)).toEqual(oracle.nodes390)
    expect(prep('TV_HVN',{...c,bars:c.bars.slice(0,60)})).toEqual(oracle.nodes60)
    expect(run('TV_HVN',context(rth,false)).draws[0].label).toContain('footprint')
  })
  it('matches 13-bracket RTH TPO at 4 ticks including bin-edge vs centre semantics', () => {
    const c=context(rth), [t]=prep<{poc:number;val:number;vah:number;rows:Map<number,Set<number>>}[]>('TV_TPO', c, {rowTicks:4})
    expect([t.poc,t.val,t.vah]).toEqual([27605,27539,27768]); expect(new Set([...t.rows.values()].flatMap(s=>[...s])).size).toBe(13)
    expect(paint('TV_TPO',c,{rowTicks:4}).labels).toContain('POC 27605.50  VA 27539.00–27769.00')
    expect(paint('TV_TPO',c).labels.some(l=>l.startsWith('POC '))).toBe(true)
  })
  it('matches FlowEdge distribution, valley/ledge cardinality, and confirmed vs developing swing legs', () => {
    const c=context(replay,false), g=prep<Group[]>('TV_FE_RANGE',c)[0].profile
    expect([...levels(g.P),g.lvns.length,g.ledges.length,g.delta]).toEqual(oracle.dec02.range)
    const s=prep<Group[]>('TV_FE_SWING',c);expect(s.map(x=>[x.i0,x.i1,x.dir,!!x.live])).toEqual(oracle.dec02.swing)
    const prefix=prep<Group[]>('TV_FE_SWING',{...c,bars:c.bars.slice(0,1070)});expect(prefix.at(-1)!.live).toBe(true);expect(prefix.at(-1)!.dir).toBe(-1)
    expect(paint('TV_FE_RANGE',c).labels).toContain('POC 27571.63'); expect(paint('TV_FE_SWING',c).labels.some(l=>l.startsWith('Vol '))).toBe(true)
  })
  it('matches the independent RTH profile, and gates the current snapshot without conflating it with chart-built sessions', () => {
    const c=context(replay,false), groups=prep<{groups:Group[]}>('TV_PROFILE2',c).groups
    expect(levels(groups.at(-1)!.P)).toEqual(oracle.dec02.session)
    expect(paint('TV_PROFILE2',c).labels.some(l=>l.startsWith('RTH POC '))).toBe(true)
    const built=paint('TV_PROFILE',c).labels
    expect(built.some(l=>l.startsWith('POC '))).toBe(true)
    expect(built.some(l=>l.includes('OHLCV estimate'))).toBe(true)
    const bar=c.bars.at(-1)!, eth={start:1796166000,profile:[[27402,15,20],[27402.25,0,10]]}
    expect(prep<{snapshot:P}>('TV_PROFILE',{...c,supplemental:{profileSnapshot:{asOf:bar.time,eth}}}).snapshot.poc).toBe(27402)
    expect(prep<{snapshot:P|null}>('TV_PROFILE',{...c,supplemental:{profileSnapshot:{asOf:bar.time+60,eth}}}).snapshot).toBeNull()
    expect(prep<{snapshot:P|null}>('TV_PROFILE',{...c,supplemental:{profileSnapshot:{asOf:bar.time-60,eth}}}).snapshot).toBeNull()
    const packet={...c,supplemental:{profileSnapshot:{asOf:bar.time,eth}}}
    expect(run('TV_PROFILE',packet,{rowTicks:8,vaPct:95}).legend).toContain('POC 27402.00 · VA 27402.00–27402.00')
  })
  it('excludes both session snapshots and price rows when comparing with candle-only replay',()=>{
    const t=rth[0][0], c=context([[t,100,103,99,103,10,0,0,[[100,5,5]]]])
    const packet={...c,supplemental:{...c.supplemental,session:'rth',profileSnapshot:{asOf:t,rth:{start:t,profile:[[100,5,5]]}}}}
    const inputs={range:'session',sessMode:'rth',rowTicks:1}
    const estimated=prep<{reconstructed:P}>('TV_PROFILE',packet,{...inputs,useFootprint:false})
    expect(estimated.reconstructed.poc).toBe(101.75)
    expect(prep<{snapshot:P}>('TV_PROFILE',packet,inputs).snapshot.poc).toBe(100)
    for(const id of ['TV_PROFILE2','TV_PANEL_VP','TV_PANEL_VP2']) {
      expect(run(id,packet,{useFootprint:false}).legend).toContain('OHLCV estimate')
    }
  })
  it('reconstructs a mixed replay session from observed footprints and tick-rounded HLC3, not a uniform candle range', () => {
    const t=rth[0][0], c=context([[t,100,101,99,100,2,0,0,[[100,0,2]]],
      [t+60,100,103,99,103,5,5,0,[]], [t+120,200,200,200,200,200,0,0,[[200,100,100]]]])
    const prefix={...c,bars:c.bars.slice(0,2),supplemental:{...c.supplemental,session:'rth',cursorTs:t+119}}
    const p=prep<{reconstructed:P}>('TV_PROFILE',prefix).reconstructed
    expect([...p.rows]).toEqual([[100,[0,2]],[101.75,[3,3]]]) // Native profile rounds the two 2.5 sides after summing.
    expect(run('TV_PROFILE',prefix).legend).toContain('POC 101.75 · VA 101.75–101.75')
    expect(paint('TV_PROFILE',prefix).labels.some(l=>l.includes('HLC3 OHLCV estimate'))).toBe(true)
  })
  it.each(['TV_PANEL_DP','TV_PANEL_DP2','TV_PANEL_VP','TV_PANEL_VP2'])('%s preserves exact day/week row sums and allocates its price-aligned column', id => {
    const c=context(replay,false), p=prep<{P:P}>(id,c).P, expected=id.endsWith('2')?oracle.dec02.panelWeek:oracle.dec02.panelDay
    expect([...levels(p),p.rows.get(p.poc)]).toEqual(expected)
    const f=paint(id,c), delta=id.includes('_DP');expect(f.gutters).toEqual([delta?112:152]);expect(f.rects.some(r=>r.color===(delta?'#7cb87c':'#d81ed8'))).toBe(true)
    expect(f.labels.some(l=>l.startsWith('VAH'))).toBe(!delta)
  })
})
