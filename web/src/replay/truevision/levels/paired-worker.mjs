// Independent transport harness: real loopback Go API, production client history/queue,
// built production worker in a separate Node worker thread. Never open or modify a workspace.
import assert from 'node:assert/strict'
import { Worker as Thread } from 'node:worker_threads'
import { join } from 'node:path'
import { build } from 'vite'
import { sha } from './paired-source.mjs'

export async function productionWorker(web, server, endpoint) {
  const url=new URL(endpoint);assert.equal(url.origin,endpoint);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.protocol,'http:')
  const [result]=await build({configFile:false,root:web,logLevel:'error',build:{write:false,lib:{entry:join(web,'src/replay/indicator-worker.ts'),formats:['es']},rolldownOptions:{output:{codeSplitting:false}}}})
  const code=result.output.find(x=>x.type==='chunk').code, threads=new Set(), http=globalThis.fetch
  let ingress, requests=[]
  const entry='import {parentPort} from "node:worker_threads";\nglobalThis.self={addEventListener:(_type,cb)=>parentPort.on("message",data=>cb({data})),postMessage:v=>parentPort.postMessage(v)};\n'+code
  class WorkerBridge {
    constructor(){this.thread=new Thread(new URL('data:text/javascript;base64,'+Buffer.from(entry).toString('base64')));threads.add(this.thread)}
    postMessage(msg){const {script:id,context:{symbol,timeframe:tf,bars,tickSize:tick,dailyBars:daily,supplemental:s}}=msg.payload;ingress={symbol,tf,id,bars:bars.length,first:bars[0]?.time,last:bars.at(-1)?.time,tick,daily:daily.length,cursor:s.cursorTs,inputs:Object.keys(s),historyBounds:s.historyBounds,sha256:sha(JSON.stringify(bars))};this.thread.postMessage(msg)}
    addEventListener(event,cb){this.thread.on(event,event==='message'?data=>cb({data}):cb)}
    terminate(){return this.thread.terminate()}
  }
  globalThis.Worker=WorkerBridge;globalThis.window=globalThis
  globalThis.fetch=(path,init)=>{assert.equal(typeof path,'string');assert(path.startsWith('/api/v1/'));assert.equal(init?.method??'GET','GET');requests.push(path);return http(new URL(path,url),{...init,signal:init?.signal??AbortSignal.timeout(10000)})}
  const {runIndicator}=await server.ssrLoadModule('/src/api/client.ts')
  return {digest:sha(code),async run(id,time,symbol='NQTV'){requests=[];ingress=undefined;const result=await runIndicator(symbol,'1m',id,time,{},undefined,'eth');assert(ingress);return {result,ingress,requests}},async close(){globalThis.fetch=http;delete globalThis.Worker;delete globalThis.window;await Promise.all([...threads].map(t=>t.terminate()))}}
}
