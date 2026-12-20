import { useEffect, useState } from 'react'
import { z } from 'zod'
import { listJournalImages } from '../api/client'
import type { LabProps } from './workbench'
import { useReviewLock } from './review-scope'
import type { Entry } from './process-data'

const header = z.object({format:z.literal('timeline/1'), at:z.number().int().positive(), order:z.number().int(),
  stage:z.string(),symbol:z.string(),tf:z.string(),tradeId:z.string().optional(),entryTs:z.number().int().positive().optional()})
type Shot={at:number;order:number;stage:string;url:string;caption:string;symbol:string;tradeId?:string}

export function Timeline(props:LabProps){
  const [index,setIndex]=useState(0)
  const session=props.batches[index]?.session
  const lock=useReviewLock(props)
  if(lock)return <p>{lock}</p>
  if(!session)return <p>Select a replay session.</p>
  return <><label>Replay timeline<select value={index} onChange={e=>setIndex(Number(e.target.value))}>
    {props.batches.map(({session:s},i)=><option key={s.id} value={i}>{s.name||s.id} · {s.symbol}</option>)}</select></label>
    <Sequence key={session.id+':'+session.cursorTs} {...props} index={index}/></>
}

export function PositionTimeline({lab,entry}:{lab:LabProps;entry:Entry}){
  const index=lab.batches.findIndex(b=>b.session.id===entry.row.sessionId)
  const lock=useReviewLock(lab)
  if(lock||index<0)return <p>{lock}</p>
  return <Sequence key={entry.row.id+':'+lab.batches[index].session.cursorTs} {...lab} index={index} entry={entry}/>
}

function Sequence({batches,plans,index,all,inspect,entry}:LabProps & {index:number;entry?:Entry}){
  const {session}=batches[index]
  const [items,setItems]=useState<Shot[]>(),[error,setError]=useState('')
  const [current,setCurrent]=useState(0),[left,setLeft]=useState(0),[width,setWidth]=useState(0)
  useEffect(()=>{
    let live=true
    void listJournalImages(session.id).then(images=>{
      if(!live)return
      const shots:Shot[]=[]
      for(const plan of plans)if(plan.sessionId===session.id&&plan.captured&&plan.cursorTs<=session.cursorTs&&(!entry||plan.id===entry.row.plan?.id)){
        shots.push({at:plan.cursorTs,order:-1,stage:'Decision',symbol:plan.symbol,url:plan.captured,caption:plan.setup+' · '+plan.thesis})
      }
      for(const image of images){
        if(image.sessionId!==session.id||!image.caption.startsWith('{')||!/^[-\w]+$/.test(image.id))continue
        let metadata:unknown
        try{metadata=JSON.parse(image.caption)}catch{continue}
        const result=header.safeParse(metadata)
        if(!result.success||result.data.at>session.cursorTs||result.data.at>0xffffffff)continue
        if(entry){
          const {symbol,entryTs,at,tradeId,stage}=result.data
          const row=entry.row
          if(symbol!==row.symbol||at>row.exitTs||entryTs!==row.entryTs||
            (at<row.entryTs&&stage!=='Before entry')||
            (tradeId&&!entry.fills.some(r=>r.id===tradeId)))continue
        }
        shots.push({...result.data,caption:JSON.stringify(metadata,null,2),url:'/api/v1/images/'+encodeURIComponent(image.id)})
      }
      const sorted=shots.sort((a,b)=>a.at-b.at||a.order-b.order)
      setItems(sorted);setCurrent(Math.max(0,sorted.length-1))
      const lastEntry=sorted.findLastIndex(s=>s.stage==='Before entry'&&s.symbol===sorted.at(-1)?.symbol)
      setLeft(Math.max(0,lastEntry))
    }).catch(err=>{if(live)setError(String(err))})
    return ()=>{live=false}
  },[session,plans,entry])
  if(error)return <p role="alert">{error}</p>
  if(!items)return <p>Loading screenshots…</p>
  const shot=items[current]
  if(!shot)return <p>No screenshots at this cursor. New named replays save event frames automatically.</p>
  const before=items[left]??items[0]
  const trade=all.find(r=>r.sessionId===session.id&&r.symbol===shot.symbol&&r.id===shot.tradeId&&r.exitTs===shot.at&&!r.rewoundAt)
  return <><p>Session history, including previous attempts. Decisions show the workspace. Execution frames show the last 90 source bars through the event, not later candles. View settings and drawings are stored separately below.</p>
    <div className="lab-row">{(['Before','After'] as const).map((name,i)=><label key={name}>{name}<select value={i?current:left} onChange={e=>(i?setCurrent:setLeft)(Number(e.target.value))}>
      {items.map((s,n)=><option key={s.url} value={n}>{n+1} · {s.symbol} · {s.stage} · {new Date(s.at*1000).toISOString().slice(0,19)} UTC</option>)}</select></label>)}
      {trade&&<><button onClick={()=>inspect(trade)}>Inspect exit</button>
        {!entry&&<a href={'/research?'+new URLSearchParams({tool:'Trade filmstrip',session:session.id,film:trade.id})}>Trade filmstrip</a>}</>}</div>
    <label>Reveal before · {width}%<input type="range" min="0" max="100" value={width} onChange={e=>setWidth(Number(e.target.value))}/></label>
    <div className="timeline-frame"><img src={shot.url} alt={'After: '+shot.stage}/><img src={before.url} alt={'Before: '+before.stage} style={{clipPath:'inset(0 '+(100-width)+'% 0 0)'}}/></div>
    <details><summary>After · annotations and order state</summary><pre style={{overflow:'auto',maxHeight:300}}>{shot.caption}</pre></details></>
}
