import { useMemo, useState } from 'react'
import { answer } from './assistant-core'
import { useReviewStore } from '../store/review-store'
import type { LabProps } from './workbench'
import { measure } from './metrics'
import { Evidence } from './risk-evidence'
import { cash, keyOf } from './ResearchTables'

const examples=['Worst drawdown','Which setup contributed most?','Compare sessions','Volatility regimes','Long vs short','Mood','Add 25 cents per side','Find notes "sweep"']
export function Assistant({rows,contexts,inspect}:LabProps){
  const docs=useReviewStore(s=>s.documents)
  const [draft,setDraft]=useState(''),[question,setQuestion]=useState('')
  const result=useMemo(()=>{
    if(!question)return
    try{
      const data=answer(question,{rows,contexts},docs)
      const groups=data.groups.filter(([,sample])=>sample.length).map(([name,sample])=>({name,sample,stats:measure(sample,data.cents)}))
      groups.sort((a,b)=>b.stats.net-a.stats.net)
      return {...data,groups,baseline:measure(rows)}
    }catch(err){return String(err)}
  },[question,rows,contexts,docs])
  if(!rows.length||rows.some(r=>r.rewoundAt))return <p>Choose active closed trades to ask a question.</p>
  return <><p>Local analysis in English or Vietnamese. Uses selected trades at recorded costs. No cloud requests or trading actions.</p>
    <details><summary>Methodology</summary><p>A Naive Bayes classifier picks one analysis, then journal calculations or BM25 note search supply the answer. Use journal filters to narrow dates and symbols.</p></details>
    <form className="lab-row" onSubmit={e=>{e.preventDefault();setQuestion(draft.trim())}}>
      <label style={{flex:'1 1 280px'}}>Ask about this selection<input value={draft} required maxLength={280} onChange={e=>setDraft(e.target.value)} placeholder="Which session performed best?"/></label><button className="primary-button">Ask</button>
    </form><div className="lab-row">{examples.map(q=><button key={q} onClick={()=>{setDraft(q);setQuestion(q)}}>{q}</button>)}</div>
    {typeof result==='string'?<p role="alert">{result}</p>:result&&<>
      <h2>Interpreted as {result.intent} · {question}</h2>
      {!result.groups.length?<p>{result.intent==='drawdown'?'No decline from a closed equity peak.':'No relevant observations in this selection.'}</p>:<>
      <p className="lab-flag">{result.intent==='notes'?result.citations.length+' matches shown by relevance (up to 12).':
        result.intent==='drawdown'?'Worst decline: '+cash(result.baseline.drawdown)+' over '+result.groups[0].sample.length+' closes from the last peak.':
        result.intent==='costs'?'Adding '+result.cents+'¢ per side per contract reduces net by '+cash(result.baseline.net-result.groups[0].stats.net)+'.':
        'Largest net contribution: '+result.groups[0].name+' · '+cash(result.groups[0].stats.net)+' across '+result.groups[0].sample.length+' closes. Not adjusted for selection or sample size.'}</p>
      <Evidence groups={result.groups.map(g=>[g.name,g.sample])} stats={result.groups.map(g=>[g.name,g.stats])} inspect={inspect}/>
      {result.citations.map(({row,quote})=><p key={keyOf(row)}><button onClick={()=>inspect(row)}>{row.symbol} · {row.id}</button> {quote}</p>)}
      <p>Descriptive only. Inspect source trades before formulating a rule; validate on untouched dates.</p></>}
    </>}
  </>
}
