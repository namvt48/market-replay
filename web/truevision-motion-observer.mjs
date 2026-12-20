// Playwright init script. Observe actual embedding surfaces; never call a chart API or substitute a worker result.
export function installMotionObserver() {
  const axes = new WeakMap(), workers = new WeakMap(), latest = new Map()
  let serial = 0
  const proto = CanvasRenderingContext2D.prototype
  for (const method of ['clearRect', 'fillRect', 'fillText']) {
    const original = proto[method]
    proto[method] = function (...args) {
      const c = this.canvas
      if (method === 'fillText') {
        let labels = axes.get(c)
        if (!labels) axes.set(c, labels = new Map())
        const [text, x, y] = args, p = this.getTransform().transformPoint({ x, y })
        // LWC centers ink using yMidCorrection; fillText's Y is not the price tick coordinate.
        if (this.textBaseline==='middle' && this.textAlign==='left' && /^-?[\d,]+(?:\.\d+)?$/.test(text)) {
          const metrics=this.measureText(String(text).replace(/[2-9]/g,'0'))
          p.y-=this.getTransform().d*(metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2
        }
        labels.set(String(text), [String(text), p.x, p.y])
        if (labels.size > 400) labels.delete(labels.keys().next().value)
      } else if (args[0] <= 0 && args[1] <= 0 && args[2] >= c.width && args[3] >= c.height) {
        axes.delete(c)
      }
      return original.apply(this, args)
    }
  }
  const post = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg?.type === 'run' && msg.payload.context.symbol === 'NQTV') {
      const { script: id, context: { bars, supplemental, timeframe } } = msg.payload
      if (!workers.has(this)) {
        const pending = new Map(); workers.set(this, pending)
        this.addEventListener('message', ({ data: reply }) => {
          const q = pending.get(reply.id)
          if (!q) return
          pending.delete(reply.id)
          // A trial has one active study. Do not retain hundreds of full worker replies.
          latest.clear()
          latest.set(q.id, { ...q, serial: ++serial, result: reply.value, error: reply.error })
        })
      }
      workers.get(this).set(msg.id, { id, cutoff: supplemental?.cursorTs, timeframe, session: supplemental?.session,
        tail: bars.at(-1), seed: bars[0]?.time, n: bars.length })
    }
    return post.call(this, msg, ...rest)
  }
  const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
  const clock = () => Date.parse(document.querySelector('#replay-controls time[datetime]')?.dateTime) / 1000
  const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))
  function surface() {
    const host = document.querySelector('[data-chart-host]')
    const canvases = [...(host?.querySelectorAll('canvas') ?? [])].map(c => {
      const { x, y, width, height } = c.getBoundingClientRect()
      return { c, box: [x, y, width, height], labels: [...(axes.get(c)?.values() ?? [])] }
    }).filter(s => s.box[2] > 0 && s.box[3] > 0)
    const wide = canvases.filter(s => s.box[2] > host.clientWidth / 2)
    const base = wide.filter((s, i) => wide.findIndex(t => t.box[1] === s.box[1]) === i).sort((a, b) => a.box[1] - b.box[1])
    const time = base.at(-1), price = base[0]
    if (!time || !price) throw Error('Cannot locate chart time/price canvases')
    const axis = canvases.find(s => s.box[0] >= price.box[0] + price.box[2] - 1 && s.box[1] === price.box[1] && s.labels.length)
    return { base, layers: wide.filter(s => s.box[1] !== time.box[1]), axes: canvases.filter(s => s.box[0]>=price.box[0]+price.box[2]-1),
      x: time.labels.filter(([v]) => /^\d\d:\d\d$/.test(v)), y: axis?.labels.filter(([v]) => /^-?[\d,]+(?:\.\d+)?$/.test(v)) ?? [],
      price: price.box, boxes: base.map(s => s.box) }
  }
  // Project real worker points onto the independently painted axis labels, then sample their RGB.
  // A localized raster witness; not a pixel-perfect native screenshot comparison.
  function projected(id, base, axes, ticks) {
    const q = latest.get(id), r = q?.result
    if (!r?.plots.length) return null
    const pane = r.onMainPanel === false ? base.at(-2) : base[0]
    const axis = axes.find(a => a.box[1] === pane.box[1] && a.labels.length)
    const values = (axis?.labels ?? []).filter(([v]) => /^-?[\d,]+(?:\.\d+)?$/.test(v)).map(([v,,y])=>[Number(v.replaceAll(',','')), y])
    const slopes=[]; for(let i=0;i<values.length;i++)for(let j=0;j<i;j++){
      const [a,y]=values[i],[b,z]=values[j]; if(a!==b && (y-z)/(a-b)<0)slopes.push((y-z)/(a-b))
    }
    if (!slopes.length) return {tested:0,matched:0,reason:'no numeric axis calibration'}
    const median=a=>a.sort((x,y)=>x-y)[a.length>>1], m=median(slopes), intercept=median(values.map(([v,y])=>y-m*v))
    const min=v=>Number(v.slice(0,2))*60+Number(v.slice(3)), t=q.tail.time
    const minute=min(new Date(t*1000).toLocaleTimeString('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'}))
    // Only interpolate between two real ticks inside the same recent 1m session. A tick
    // in the right-hand future margin must not be mapped to yesterday's study value.
    const xx=new Map(ticks.map(([s,x])=>[t-60*((minute-min(s)+2160)%1440-720),x]))
    if (id==='EMA'||id==='RSI') {
      const ordered=[...xx].sort((a,b)=>a[0]-b[0])
      for(let i=1;i<ordered.length;i++) {
        const [a,x]=ordered[i-1],[b,y]=ordered[i]
        if(b<=a||b-a>3600||x<16||y>pane.c.width-16||y<=x)continue
        for(let ts=a+60;ts<b;ts+=60)xx.set(ts,x+(ts-a)*(y-x)/(b-a))
      }
    }
    const ctx=pane.c.getContext('2d'), examples=[];let tested=0,matched=0
    for(const p of r.plots){
      const x=xx.get(p.time), y=m*p.value+intercept
      if(x===undefined || x<4 || x>=pane.c.width-4 || y<4 || y>=pane.c.height-4 || !/^#[\da-f]{6}$/i.test(p.color??''))continue
      const rgb=p.color.slice(1).match(/../g).map(v=>parseInt(v,16)), px=ctx.getImageData(Math.round(x)-2,Math.round(y)-2,5,5).data
      let d=255;for(let i=0;i<px.length;i+=4)if(px[i+3]>127)d=Math.min(d,Math.max(...rgb.map((c,j)=>Math.abs(px[i+j]-c))))
      tested++;if(d<=40)matched++
      if(examples.length<4)examples.push({key:p.key,time:p.time,value:p.value,x,y,color:p.color,rgbDistance:d})
    }
    return {tested,matched,examples}
  }
  async function snapshot(pixels) {
    await frames()
    const { base, layers, axes, ...geometry } = surface()
    const hashes = pixels ? await Promise.all(layers.map(({ c }) => sha(c.getContext('2d').getImageData(0, 0, c.width, c.height).data))) : undefined
    return { ...geometry, cursor: clock(), hashes, projection: typeof pixels==='string' ? projected(pixels,base,axes,geometry.x) : undefined,
      ohlc: [...document.querySelectorAll('[aria-label="OHLC values"] b')].map(e => Number(e.textContent)),
      latest: document.querySelector('[aria-label="OHLC values"]')?.innerText.includes('latest'),
      legend: document.querySelector('[aria-label="Active indicators"]')?.innerText ?? '' }
  }
  async function runSummary(id) {
    const { result, ...q } = latest.get(id)
    if (!result) throw Error(q.error || 'Missing worker result: ' + id)
    const { draws = [], plots = [], legend, onMainPanel } = result
    const last = plots.filter(p => p.time === q.tail.time)
    return { ...q, digest: await sha(new TextEncoder().encode(JSON.stringify(result))), plots: plots.length, draws: draws.length,
      legend: legend ?? null, onMainPanel, sample: last.slice(0, 6).map(({ key, time, value }) => ({ key, time, value })),
      drawSample: draws.slice(0, 2).map(({ kind, t0, t1, y0, y1, style }) => ({ kind, t0, t1, y0, y1, styleKeys: Object.keys(style) })) }
  }
  async function pointDigest(id) {
    const points=latest.get(id).result.plots.map(({time,key,value})=>[time,key,value]).sort(([t,k],[u,l])=>t-u||(k<l?-1:k>l?1:0))
    return sha(new TextEncoder().encode(JSON.stringify(points)))
  }
  window.motionProbe = { latest, clock, frames, snapshot, runSummary, pointDigest }
}
