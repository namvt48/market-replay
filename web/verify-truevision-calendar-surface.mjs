// CHROME_BIN=/usr/bin/brave-browser node web/verify-truevision-calendar-surface.mjs [output-directory]
// The page uses the real adapter and source-derived studies, not an account, a database or a fake feed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const report = join(root, '../reports/truevision-nq')
const reference = JSON.parse(readFileSync(join(report, 'remaining-visual/vendor-reference.json')))
const { bars, feed } = JSON.parse(execFileSync('tar', ['xOzf', join(report, 'replay-inputs.tar.gz'), 'truevision-replay.json']))
assert.equal(feed, 'cme|NQ')
assert.deepEqual(bars.at(-1), reference.source.snapshotTail)
assert.equal(bars.length, 3729)
const server = await createServer({root, configFile:false, appType:'custom', logLevel:'error', server:{host:'127.0.0.1',port:0},
  optimizeDeps:{entries:[],include:['lightweight-charts','lightweight-charts-drawing','zod']}})
server.middlewares.use('/surface', (_req,res) => {
  res.setHeader('Content-Type','text/html')
  res.end('<body style="margin:0"><main style="position:absolute;inset:0;background:#131722"><div id="chart" style="position:absolute;inset:0;margin-top:var(--calendar-pane-height,0px)"></div></main></body>')
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true})
  const page = await browser.newPage({viewport:{width:reference.refs.calendar.studies[0].geometry.width,height:1000},deviceScaleFactor:1})
  const errors = []
  page.on('pageerror', e=>errors.push(String(e)))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/surface`)
  const render = await page.evaluateHandle(async({bars,visible}) => {
    const [{LwcAdapter},levels,flow,technical,options,provider] = await Promise.all([
      import('/src/replay/lwc-adapter.ts'),import('/src/replay/truevision/levels/index.ts'),
      import('/src/replay/truevision/flow/index.ts'),import('/src/replay/truevision/technical/index.ts'),
      import('/src/replay/truevision/options/index.ts'),import('/src/replay/truevision/feed-options/index.ts')])
    const adapter = new LwcAdapter(), host = document.querySelector('#chart')
    await adapter.init(host,{symbol:'NQ',priceDecimals:2,tickSize:.25},'1m')
    adapter.setHistory(bars.map(([time,open,high,low,close,volume])=>({time,open,high,low,close,volume})))
    const context = {symbol:'NQ',timeframe:'1m',dailyBars:[],tickSize:.25,
      bars:bars.map(([time,o,h,l,c,volume])=>({time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume})),
      supplemental:{deltaByTime:Object.fromEntries(bars.map(r=>[r[0],r[6]]))}}
    const run = (family,id,inputs={},extra={})=>({indicatorId:id,...family.studies.find(s=>s.id===id).run({...context,inputs,supplemental:{...context.supplemental,...extra}})})
    const delta = run(flow,'TV_DELTA'), rsi = run(technical,'RSI')
    const at=bars.at(-1)[0]+55, optionIds=['TV_GEXHEAT','TV_SMILE','TV_IVWALL']
    const optionResults = await Promise.all(optionIds.map(async id=>run(options,id,{},
      {...await provider.loadFeed(id,'NQ','1m',at,bars[0][0]),cursorTs:at})))
    const center = Math.floor((visible.realFrom+visible.realTo)/2), time=bars[center][0]
    adapter.setViewportSync({time:{from:time-60,to:time+60},logicalSpan:visible.realTo-visible.realFrom})
    return async (pos) => {
      const withOptions=pos==='options', qt=pos?[run(levels,'TV_QT',{plot:withOptions?'bottompane':pos})]:[]
      adapter.setIndicators([delta,...qt,rsi,...(withOptions?optionResults:[])])
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done))))
      const canvas = document.querySelector('[data-calendar-panes] canvas'), pixels=canvas?.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
      let drawn=0
      if (pixels) for(let i=3;i<pixels.length;i+=4) if(pixels[i]) drawn++
      return {priceTop:host.getBoundingClientRect().top,calendarHeight:canvas?.getBoundingClientRect().height??0,paintedPixels:drawn,
        rsiValue:rsi.plots.at(-1).value,deltaHasData:Boolean(delta.plots.length||delta.draws.length),
        ...(withOptions?{optionDraws:Object.fromEntries(optionResults.map(r=>[r.indicatorId,r.draws.filter(d=>d.style.tvOptions).length]))}:{}),
        nativeChartRows:[...host.querySelectorAll('tr')].map(r=>({top:r.offsetTop,height:r.offsetHeight})).filter(r=>r.height>4)}
    }
  },{bars,visible:reference.refs.calendar.visible})
  const outputs={}
  const directory=process.argv[2]
  if(directory) mkdirSync(directory,{recursive:true})
  for(const pos of ['bottompane','toppane','top','bottom',null,'options']) {
    outputs[pos??'removed']=await render.evaluate((render,p)=>render(p),pos)
    if(directory && ['bottompane','toppane','options'].includes(pos)) await page.screenshot({path:join(directory,`market-replay-${pos}.png`)})
  }
  assert.deepEqual(errors,[])
  const native = reference.refs.top.studies.find(s=>s.id==='TV_QT').geometry
  const price = reference.refs.top.studies.find(s=>s.pane==='candle_pane').geometry
  assert.equal(outputs.toppane.priceTop,price.top-native.top)
  assert.equal(outputs.toppane.calendarHeight,native.height)
  assert(outputs.toppane.paintedPixels>10000, 'Top pane must actually paint calendar cells, not reserve a blank row')
  const baseline=outputs.removed.nativeChartRows.length
  assert.equal(outputs.bottompane.nativeChartRows.length,baseline+1)
  for(const p of ['toppane','top','bottom'])assert.equal(outputs[p].nativeChartRows.length,baseline)
  for(const p of ['bottompane','top','bottom','removed'])assert.equal(outputs[p].priceTop,0)
  const paneHeight=id=>reference.refs.calendar.studies.find(s=>s.id===id).geometry.height
  for(const [p,ids] of [['bottompane',['TV_DELTA','TV_QT','RSI']],['toppane',['TV_DELTA','RSI']],['removed',['TV_DELTA','RSI']]]) {
    assert.deepEqual(outputs[p].nativeChartRows.slice(2,-1).map(r=>r.height),ids.map(paneHeight),`${p}: native pane heights`)
  }
  assert.deepEqual(outputs.options.optionDraws,{TV_GEXHEAT:1,TV_SMILE:1,TV_IVWALL:1})
  assert.equal(outputs.options.nativeChartRows.at(-2).height,reference.refs.option.studies.find(s=>s.id==='TV_SMILE').geometry.height)
  assert.equal(outputs.toppane.rsiValue.toFixed(4),'20.5314')
  assert(outputs.toppane.deltaHasData)
  console.log(JSON.stringify({scope:'Real closed NQ minute reference; actual browser canvas placement and RSI readout, not cross-application pixel equality.',cursor:reference.source.cursor,bars:bars.length,
    nativePngSha256:createHash('sha256').update(readFileSync(join(report,'remaining-visual/calendar-above-price.png'))).digest('hex'),native,price,outputs,errors},null,2))
} finally {try{await browser?.close()}finally{await server.close()}}
