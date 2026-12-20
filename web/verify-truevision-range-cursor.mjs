// NQ, 2026-12-02: capture real embedded indicator-worker replies at the last 5s of 10:10 ET.
// Use ONLY an isolated server/DB. Creates a test session via the ordinary UI.
// CHROME_BIN=/path/to/brave node verify-truevision-range-cursor.mjs http://127.0.0.1:PORT fresh-output-dir
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const [origin, dir] = process.argv.slice(2)
if (!dir || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Supply an isolated loopback origin and a new output directory')
const cursor = Date.parse('2026-12-02T10:10:55-05:00') / 1000
const minute = Math.floor(cursor / 60) * 60
const ids = ['IXR_NWOG', 'IXR_TIMEWIN', 'IXR_GBT', 'IXR_CBMOR', 'IXR_GBR69', 'IXR_SDR69', 'TV_ASIA', 'TV_DTT']
await mkdir(dir)
const errors = [], requests = [], runs = {}
const browser = await chromium.launch({executablePath: process.env.CHROME_BIN, headless: true})
const page = await browser.newPage({viewport:{width:1500,height:900},timezoneId:'America/New_York',reducedMotion:'reduce'})
page.setDefaultTimeout(15000)
page.on('pageerror', e => errors.push(String(e)))
page.on('request', req => {const u=new URL(req.url()); if(u.pathname.includes('/bars')||u.pathname.includes('/chart-bars')) requests.push(u.pathname+u.search)})
// Record request + reply without changing data or invoking study code outside the app.
await page.addInitScript(({cursor,ids})=>{
  window.rangeCapture={}
  const post=Worker.prototype.postMessage, queues=new WeakMap()
  Worker.prototype.postMessage=function(msg,...args){
    const p=msg?.payload
    if(msg?.type==='run'&&ids.includes(p.script)&&p.context.timeframe==='1m'&&p.context.supplemental?.cursorTs===cursor){
      if(!queues.has(this)){
        const pending=new Map();queues.set(this,pending)
        this.addEventListener('message',({data})=>{
          const q=pending.get(data.id);if(!q)return;pending.delete(data.id)
          const range=data.value?.draws?.find(d=>d.style.tvRange)?.style.tvRange
          const {bars,inputs,dailyBars,supplemental,symbol,timeframe:tf,tickSize:tick}=q.context
          window.rangeCapture[q.script]={p:range,error:data.error,bars,inputs,dailyBars,minuteBars:supplemental.minuteBars,
            session:supplemental.session,symbol,tf,tick,cursor:supplemental.cursorTs,historyBounds:supplemental.historyBounds}
        })
      }
      queues.get(this).set(msg.id,p)
    }
    return post.call(this,msg,...args)
  }
},{cursor,ids})
const button=name=>page.getByRole('button',{name,exact:true})
const time=page.locator('#replay-controls time[datetime]')
const iso=()=>time.getAttribute('datetime')
async function timeframe(label){await button('Timeframe menu').click();await page.getByRole('menuitem',{name:label,exact:true}).click()}
try {
  await page.goto(origin); await button('Change symbol, current NQ').waitFor()
  if(await button('Show operations panel').isVisible())await button('Show operations panel').click()
  await page.getByRole('tab',{name:'Sessions'}).click();await button('New session').click()
  await page.getByLabel('Session name').fill('NQ range close verification');await page.getByLabel('Replay start').fill('2026-12-02T10:10');await button('Start replay').click()
  await time.waitFor();assert.equal(Date.parse(await iso())/1000,minute)
  await timeframe('5 seconds');await button('Replay interval').click();await page.getByRole('option',{name:'5s',exact:true}).click()
  const timeline=[await iso()]
  for(let step=1;step<=11;step++){
    await page.getByRole('button',{name:/^Next replay interval/}).click()
    const stamp=await iso();assert.equal(Date.parse(stamp)/1000,minute+step*5);timeline.push(stamp)
  }
  await timeframe('1 minute');await button('NQ 1m chart symbol and timeframe').waitFor();assert.equal(Date.parse(await iso())/1000,cursor)
  const host=page.locator('[data-chart-host]').first(), menu=page.getByRole('dialog',{name:'Indicator library'})
  const legend=page.locator('[aria-label="Active indicators"]'), remove=legend.getByRole('button',{name:/^Remove /})
  await legend.waitFor({state:'hidden'})
  await page.mouse.move(2,2);await host.screenshot({path:join(dir,'baseline.png')})
  for(const id of ids){
    await button('Indicators').click();await menu.getByRole('searchbox').fill(id)
    await menu.locator(`button[data-study-id="${id}"]`).click()
    await button('Close indicator library').click()
    await page.waitForFunction(id=>!!window.rangeCapture[id],id)
    const run=await page.evaluate(id=>window.rangeCapture[id],id)
    assert.ok(run.p,id+': '+run.error);assert.equal(run.symbol,'NQ');assert.equal(run.session,'eth');assert.equal(run.cursor,cursor)
    assert.equal(run.bars.at(-1).time,minute);assert.equal(run.p.times.at(-1),minute)
    if(run.minuteBars)assert.deepEqual(run.minuteBars.at(-1),run.bars.at(-1))
    assert.ok(run.dailyBars.every(b=>b.time+23*3600<=cursor));runs[id]=run
    await page.mouse.move(2,2);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    await host.screenshot({path:join(dir,id+'.png')});assert.equal(Date.parse(await iso())/1000,cursor)
    await legend.locator('.tv-study-row').hover()
    assert.equal(await remove.count(),1);await remove.click();await legend.waitFor({state:'hidden'})
    console.log(id,run.bars.length,run.cursor)
  }
  assert.deepEqual(errors,[])
  const raw=await fetch(`${origin}/api/v1/bars?symbol=NQ&tf=5s&from=${minute}&to=${cursor}&limit=12&fmt=json`).then(r=>r.json())
  assert.deepEqual(raw.map(b=>b.ts),timeline.map(t=>Date.parse(t)/1000))
  const closed={time:minute,openTicks:raw[0].open*4,highTicks:Math.max(...raw.map(b=>b.high))*4,lowTicks:Math.min(...raw.map(b=>b.low))*4,closeTicks:raw.at(-1).close*4,volume:raw.reduce((n,b)=>n+b.volume,0)}
  for(const run of Object.values(runs))assert.deepEqual(run.bars.at(-1),closed)
  await writeFile(join(dir,'prod-101055.json'),JSON.stringify({cursor,minute,timeline,closed,errors,requests,runs}))
  console.log('Eight embedded worker outputs; every final minute matches all 12 base bars.',JSON.stringify(closed))
}catch(e){console.error((await page.locator('body').innerText()).slice(-3400));throw e}finally{await browser.close()}
