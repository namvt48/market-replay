import type { Row } from './metrics'
import type { LabProps } from './workbench'
import type { ReviewDocument } from '../store/review-store'
import { keyOf } from './ResearchTables'

// Local multinomial Naive Bayes intent model. Training phrases contain no
// account data. Trade outcomes are aggregated only after scope resolution.
const examples = {
  drawdown: 'worst drawdown peak trough largest loss decline underwater capital risk drawdowns losses portfolio losing streak|sụt giảm vốn lỗ lớn nhất chuỗi thua rủi ro drawdown từ đỉnh',
  setup: 'which setups contributed most profits returns playbook strategy entries winners setup performance pattern|setup mô hình chiến lược nào hiệu quả nhất đóng góp lợi nhuận',
  volatility: 'volatility regime high vs low how volatile compare regimes atr market conditions|biến động cao thấp theo trạng thái thị trường volatility',
  session: 'compare sessions asia london new york morning afternoon trading hours session best time|phiên nào giao dịch tốt nhất buổi sáng chiều giờ mỹ thời gian',
  side: 'compare longs against shorts long short direction buy sell side performance|so sánh lệnh mua và bán chiều long short',
  costs: 'what if higher fees costs slippage commission stress friction cents cost add cost per contract extra cents|phí giao dịch chi phí trượt giá tăng bao nhiêu cent mỗi chiều',
  notes: 'search find notes journal about thesis reason mentions containing tag review|tìm ghi chú nhật ký chứa từ khóa luận điểm lý do',
  mood: 'psychology emotions anxious frustrated calm focused mood mistakes confidence|tâm lý cảm xúc lo lắng tập trung fomo sợ hãi',
}
type Intent = keyof typeof examples
type Docs = Record<string,ReviewDocument>
const words=(s:string)=>s.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu)??[]
const vocabulary=new Set<string>()
const model=Object.entries(examples).map(([name,s])=>{
  const tokens=words(s),freq=new Map<string,number>()
  for(const token of tokens){vocabulary.add(token);freq.set(token,(freq.get(token)??0)+1)}
  return {intent:name as Intent,freq,total:tokens.length}
})
export function classify(question:string){
  const topic=question.replace(/["“][^"”]+["”]/gu,'')
  const tokens=words(topic).filter(t=>vocabulary.has(t))
  if(!tokens.length)return
  const scores=model.map(({intent,freq,total})=>({intent,score:tokens.reduce((s,t)=>s+Math.log(((freq.get(t)??0)+.1)/(total+.1*vocabulary.size)),0)}))
  scores.sort((a,b)=>b.score-a.score)
  return scores[0].score-scores[1].score>.3?scores[0].intent:undefined
}

function retrieval(rows:Row[],docs:Docs,question:string) {
  const quoted=question.match(/["“]([^"”]+)["”]/u)?.[1]
  const tokens=new Set(words(quoted??question).filter(t=>quoted||!vocabulary.has(t)))
  if(!tokens.size)throw new Error('Put the terms to search in double quotes.')
  const df=new Map<string,number>()
  let length=0
  const matches=rows.flatMap(row=>{
    const text=[row.plan?.setup,row.plan?.thesis,docs[keyOf(row)]?.note].filter(Boolean).join(' · ').replace(/data:image\/[^\s)]+/g,'')
    const terms=words(text),tf=new Map<string,number>()
    length+=terms.length
    for(const term of terms)if(tokens.has(term))tf.set(term,(tf.get(term)??0)+1)
    for(const term of tf.keys())df.set(term,(df.get(term)??0)+1)
    return tf.size?[{row,text,tf,n:terms.length}]:[]
  })
  return matches.map(({row,text,tf,n})=>{
    let score=0
    for(const [term,count] of tf){
      const support=df.get(term)!
      score+=Math.log(1+(rows.length-support+.5)/(support+.5))*count*2.2/(count+1.2*(.25+.75*n*rows.length/length))
    }
    const from=Math.max(0,text.toLowerCase().indexOf(tf.keys().next().value!)-60)
    return {row,score,quote:text.slice(from,from+200)}
  }).sort((a,b)=>b.score-a.score).slice(0,12)
}
function trough(rows:Row[]) {
  let equity=0,peak=0,dd=0,start=0,from=0,end=0
  rows.forEach((row,i)=>{
    equity+=row.realizedCents
    if(equity>=peak){start=i+1;peak=equity}
    if(peak-equity>dd){dd=peak-equity;from=start;end=i+1}
  })
  return rows.slice(from,end)
}
export function answer(question:string,{rows,contexts}:Pick<LabProps,'rows'|'contexts'>,docs:Docs){
  const intent=classify(question)
  if(!intent)throw new Error('No clear research topic. Ask about one of the examples below.')
  const groups=new Map<string,Row[]>()
  const citations=intent==='notes'?retrieval(rows,docs,question):[]
  let cents=0
  if(intent==='drawdown')groups.set('Peak to trough',trough(rows))
  else if(intent==='notes')groups.set('Relevant notes',citations.map(c=>c.row).sort((a,b)=>a.exitTs-b.exitTs))
  else if(intent==='costs'){
    const value=question.match(/(?:^|\s)(\d+)\s*(?:¢|cent)/iu)
    if(!value||Number(value[1])>1000000)throw new Error('Specify whole extra cents per side, e.g. 25 cents.')
    cents=Number(value[1]);groups.set('Stressed',rows)
  }else for(const r of rows){
    const label=intent==='side'?r.side:intent==='setup'?r.plan?.setup:intent==='mood'?r.plan?.mood:contexts.get(keyOf(r))?.labels[intent]
    const key=label||'Unavailable'
    const group=groups.get(key)
    if(group)group.push(r);else groups.set(key,[r])
  }
  return {intent,cents,groups:[...groups],citations}
}
