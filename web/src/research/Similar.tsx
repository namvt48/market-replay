import { useMemo, useState } from 'react'
import { keyOf, EvidenceTable, cash } from './ResearchTables'
import { featureLabel } from './research-format'
import { measure, type Row } from './metrics'
import type { LabProps, MarketContext } from './workbench'

const axes = ['session','trendH1','trendM15','trendM5','volatility','opening','auction','liquidity','macro','intermarket','vwap','sweep','volume','vix']
const date = (ts:number)=>new Date(ts*1000).toISOString().slice(0,16).replace('T',' ')
const rowLabel = (row:Row)=>date(row.entryTs)+' · '+row.symbol+' '+row.side+' · '+row.id.slice(-7)
function pathOf(point:MarketContext | undefined,n:number) {
  if (!point || point.gaps || point.path.length<n || !(point.values.atrTicks>0)) return
  const anchor=point.path.at(-1)!
  return point.path.slice(-n).map(x=>(x-anchor)/point.values.atrTicks)
}

// Banded DTW. Only a pair of adjacent rows is needed, regardless of history size.
function distance(a:number[],b:number[]) {
  const n=a.length, width=Math.ceil(n/10)
  let prev=new Float64Array(n+1).fill(Infinity), curr=new Float64Array(n+1)
  prev[0]=0
  for(let i=1;i<=n;i++){
    const start=Math.max(1,i-width), end=Math.min(n,i+width)
    curr[start-1]=Infinity
    for(let j=start;j<=end;j++) curr[j]=Math.abs(a[i-1]-b[j-1])+Math.min(prev[j-1],prev[j],curr[j-1])
    if(end<n) curr[end+1]=Infinity
    const swap=prev;prev=curr;curr=swap
  }
  return prev[n]/n
}
function pathScore(a:MarketContext,b:MarketContext,shape:number[],other:number[]) {
  const known=axes.filter(k=>a.labels[k] && a.labels[k]!=='Unavailable' && b.labels[k] && b.labels[k]!=='Unavailable')
  const aligned=known.filter(k=>a.labels[k]===b.labels[k])
  const numeric=['vwapDistanceATR','relativeVolume'].filter(k=>Number.isFinite(a.values[k])&&Number.isFinite(b.values[k]))
  const penalty=numeric.reduce((sum,k)=>sum+Math.min(1,Math.abs(a.values[k]-b.values[k])/2),0)
  const context=(known.length-aligned.length+penalty)/Math.max(1,known.length+numeric.length)
  return {score:100/(1+distance(shape,other)+context),aligned,known:known.length}
}
function Trace({path}:{path:number[]}) {
  const min=Math.min(...path),range=Math.max(.01,Math.max(...path)-min)
  return <svg width="190" height="56" role="img" aria-label="Pre-entry closes in ATR units" viewBox="0 0 190 56">
    <polyline stroke="var(--color-active-bright)" strokeWidth="1.6" fill="none" points={path.map((x,i)=>[3+i*184/(path.length-1),52-48*(x-min)/range].join(',')).join(' ')} />
  </svg>
}
export function Similarity({all,contexts,inspect}:LabProps) {
  const [ref,setRef]=useState(''), [n,setN]=useState(40), [reveal,setReveal]=useState(false)
  const base=all.find(r=>keyOf(r)===ref)??all.at(-1)
  const point=base && contexts.get(keyOf(base))
  const shape=useMemo(()=>pathOf(point,n),[point,n])
  const matches=useMemo(()=>{
    if(!base||!shape||!point)return []
    const seen=new Set<number>()
    return all.flatMap(row=>{
      if(row.symbol!==base.symbol||row.side!==base.side||row.entryTs>=base.entryTs||row.exitTs>=point.at||seen.has(row.entryTs))return []
      const p=contexts.get(keyOf(row)),path=pathOf(p,n)
      if(!p||!path||p.at>=point.at)return []
      seen.add(row.entryTs)
      return [{row,path,...pathScore(point,p,shape,path)}]
    }).sort((a,b)=>b.score-a.score).slice(0,20)
  },[all,base,n,contexts,point,shape])
  if(!base)return <p>Choose a sample with closed trades.</p>
  return <><div className="lab-row"><label>Reference · UTC<select value={keyOf(base)} onChange={e=>{setRef(e.target.value);setReveal(false)}}>{all.map(r=><option key={keyOf(r)} value={keyOf(r)}>{rowLabel(r)}</option>)}</select></label>
    <label>Minutes<select value={n} onChange={e=>{setN(Number(e.target.value));setReveal(false)}}>{[20,40,60,100].map(x=><option key={x}>{x}</option>)}</select></label>{shape&&<Trace path={shape}/>}</div>
    <p>Same market and direction, earlier closed entries only. One representative per entry. Rank = 100 / (1 + ATR-normalized path distance + context mismatch). No P&L input. Scores are not probabilities.</p>
    {!shape?<p>Reference needs gap-free closes and positive ATR.</p>:!matches.length?<p>No eligible earlier paths in this phase.</p>:<>
      <button aria-pressed={reveal} onClick={()=>setReveal(!reveal)}>{reveal?'Hide outcomes':'Reveal historical outcomes'}</button>
      <div className="lab-table"><table aria-label="Similar paths"><thead><tr><th>Reference matches</th><th>Before entry</th><th>Score</th><th>Matching context</th><th>Net / R</th></tr></thead><tbody>
      {matches.map(({row,path,score,aligned,known})=><tr key={keyOf(row)}><td>{reveal?<button onClick={()=>inspect(row)}>{rowLabel(row)}</button>:rowLabel(row)}</td><td><Trace path={path}/></td><td>{score.toFixed(1)}</td><td>{aligned.length}/{known} · {aligned.map(featureLabel).join(', ')}</td><td>{reveal?cash(row.realizedCents)+' / '+(row.rMultiple?.toFixed(2)??'—'):'Hidden'}</td></tr>)}
      </tbody></table></div>{reveal&&<EvidenceTable samples={[["Nearest entries",measure(matches.map(x=>x.row).sort((a,b)=>a.exitTs-b.exitTs))]]}/>}</>}
  </>
}

export function Regimes({rows,contexts,inspect}:LabProps) {
  const [axis,setAxis]=useState('volatility'),[split,setSplit]=useState('side'),[focus,setFocus]=useState('')
  const groups=useMemo(()=>{
    const result=new Map<string,Row[]>()
    for(const row of rows){
      const context=contexts.get(keyOf(row))
      const label=context?.labels[axis]??'Unavailable'
      const group=split==='setup'?row.plan?.setup??'No plan':split==='side'?row.side:split==='symbol'?row.symbol:'All'
      const name=group+' · '+label
      if(!result.has(name))result.set(name,[])
      result.get(name)!.push(row)
    }
    return Array.from(result,([label,sample])=>({label,sample,stats:measure(sample)}))
  },[axis,contexts,rows,split])
  const sample=groups.find(g=>g.label===focus)?.sample
  return <><p>Ex ante only · NY clock, trailing bodies for trend, relative volume and range as liquidity proxies, distance from VWAP for auction. No end-of-day labels. Unknowns remain separate.</p>
    <div className="lab-row"><label>Regime<select value={axis} onChange={e=>{setAxis(e.target.value);setFocus('')}}>{axes.map(k=><option key={k} value={k}>{featureLabel(k)}</option>)}</select></label><label>Group by<select value={split} onChange={e=>{setSplit(e.target.value);setFocus('')}}>{['side','setup','symbol','all'].map(k=><option key={k} value={k}>{featureLabel(k)}</option>)}</select></label></div>
    <EvidenceTable samples={groups.map(g=>[g.label,g.stats])} active={focus} onSelect={setFocus}/>
    {sample && <p>Matching trades · {focus} · {sample.length}</p>}
    {sample&&<TradeLinks rows={sample} inspect={inspect}/>}
  </>
}
export function TradeLinks({rows,inspect}:Pick<LabProps,'rows'|'inspect'>) {
  const [limit,setLimit]=useState(12)
  return <div className="lab-row">{rows.slice(-limit).map(r=><button key={keyOf(r)} disabled={!!r.rewoundAt} onClick={()=>inspect(r)}>{rowLabel(r)} · {cash(r.realizedCents)}</button>)}
    {limit<rows.length&&<button onClick={()=>setLimit(limit+24)}>More matches</button>}</div>
}
