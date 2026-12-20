// Compare rendered HTML and real pane bounds with the recorded native NQ replay.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { openSession } from './truevision-motion-actions.mjs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [origin, output] = process.argv.slice(2)
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(output, 'A fresh output directory is required')
const ref = JSON.parse(await readFile(new URL('../reports/truevision-nq/motion-audit/native/native-summary.json', import.meta.url)))
const native = ref.hover.hover
const vendor = JSON.parse(await readFile(new URL('../reports/truevision-nq/remaining-visual/vendor-reference.json',import.meta.url))).refs.top.legend.split('\n')
const evidence = { binary: createHash('sha256').update(await readFile(new URL('../bin/replay-server', import.meta.url))).digest('hex'), steps: [], errors: [] }
const archive = fileURLToPath(new URL('../reports/truevision-nq/remaining-visual/market-inputs.tar.gz',import.meta.url))
const market = JSON.parse(execFileSync('tar',['-xOzf',archive,'option-more.json'],{encoding:'utf8'}))
assert.equal(market.cursor, market.quote.at); assert.equal(market.snapshotTail[0], market.cursor)
evidence.quoteComparison = {nativeDOM:vendor[vendor.indexOf('TrueVision Levels')+1], cursor:market.cursor, nativePacket:market.quote.spot, policy:'Use the cursor-stamped TrueVision quote, not the conflicting chart legend.'}
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/brave-browser' })
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, timezoneId: 'America/New_York', reducedMotion: 'reduce' })
  page.on('pageerror', e => evidence.errors.push(e.message))
  await page.addInitScript(() => {
    const text = CanvasRenderingContext2D.prototype.fillText
    const labels = new WeakMap()
    let frame = 0
    function tick() { frame++; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
    CanvasRenderingContext2D.prototype.fillText = function (value, x, ...rest) {
      const result = text.call(this, value, x, ...rest)
      if (typeof value === 'string' && /^\d\d:\d\d$/.test(value)) {
        let row = labels.get(this.canvas)
        if (!row || row.frame !== frame) labels.set(this.canvas, row = { frame, values: [] })
        const m = this.getTransform()
        row.values.push([value, (x * m.a + m.e) * this.canvas.clientWidth / this.canvas.width])
      }
      return result
    }
    window.chartFacts = () => {
      const large = Array.from(document.querySelectorAll('[data-chart-host] canvas,[data-calendar-panes] canvas')).filter(c => c.clientWidth > 600)
      const panes = Array.from(new Map(large.map(c => { const r = c.getBoundingClientRect(); return [r.y, [r.x, r.y, r.width, r.height]] })).values()).sort((a,b) => a[1]-b[1])
      const axis = large.find(c => (labels.get(c)?.values.length ?? 0) >= 2)
      return { panes, axis: axis && { x: axis.getBoundingClientRect().x, labels: labels.get(axis).values },
        legend: document.querySelector('[aria-label="Active indicators"]')?.innerText,
        ohlc: document.querySelector('[aria-label="OHLC values"]')?.innerText,
        clock: document.querySelector('#replay-controls time[datetime]')?.dateTime }
    }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const library = page.getByRole('dialog', { name: 'Indicator library' })
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))))
  const capture = async stage => { await settle(); const value = await page.evaluate(() => window.chartFacts()); evidence.steps.push({stage, ...value}); return value }
  await openSession(page,origin,'2026-12-02T10:10')
  const addStudy = async id => {
    await button('Indicators').click(); await library.getByRole('searchbox').fill(id)
    await library.locator(`button[data-study-id="${id}"]`).click()
    await button('Close indicator library').click()
  }
  for (const id of ['IXR_GBR69','EMA','RSI','TV_QT']) await addStudy(id)
  await page.mouse.move(2,2)
  const values = page.locator('[aria-label="Active indicators"]')
  await values.getByText(/RSI1:\s*20\.53/).waitFor()
  await page.waitForFunction(() => window.chartFacts().panes.length >= 5)
  const before = await capture('before')
  const step = async (forward, target, label) => {
    await page.getByRole('button',{name: forward ? /^Next replay interval/ : /^Previous replay interval/}).click()
    await page.waitForFunction(t => Date.parse(window.chartFacts().clock)/1000 === t,target)
    await values.getByText(label).waitFor(); return capture(forward?'forward':'rewind')
  }
  const at = Date.parse(before.clock)/1000
  const next = await step(true, at+60, /RSI1:/)
  const back = await step(false, at, /RSI1:\s*20\.53/)
  for (const stage of [next,back]) assert.deepEqual(stage.panes.map(p=>[p[1],p[3]]),before.panes.map(p=>[p[1],p[3]]), 'Pane origins/heights changed at a replay step')
  for(let i=1;i<=3;i++) await step(true,at+60*i,/RSI1:/)
  const tailEMA = 'EMA21: '+native.tailEMA.ema1.toFixed(2), tailRSI='RSI1: '+native.tailRSI.rsi1.toFixed(4)
  await values.getByText(tailEMA,{exact:true}).waitFor(); await values.getByText(tailRSI,{exact:true}).waitFor()
  const paused = await capture('paused')
  assert.equal(Date.parse(paused.clock)/1000,native.cursor)
  const marks = paused.axis.labels.map(([stamp,x])=>{const [h,m]=stamp.split(':').map(Number);return [h*60+m,x]}).sort((a,b)=>a[0]-b[0])
  const lo=marks.filter(([m])=>m<=600).at(-1), hi=marks.find(([m])=>m>=600)
  assert.ok(lo && hi,'10:00 must be inside the labelled visible time axis')
  const x=paused.axis.x+lo[1]+(lo[0]===hi[0]?0:(600-lo[0])*(hi[1]-lo[1])/(hi[0]-lo[0]))
  const targetPane=paused.panes.find(p=>p[3]===110); assert.ok(targetPane,'Missing native-height RSI pane')
  await page.mouse.move(x,targetPane[1]+targetPane[3]*.48)
  await values.getByText(native.legendEMA,{exact:true}).waitFor(); await values.getByText(native.legendRSI,{exact:true}).waitFor()
  const hovered=await capture('hover-10:00')
  assert.equal(hovered.clock,paused.clock)
  for(const [prefix,key] of [['O','open'],['H','high'],['L','low'],['C','close']]) assert.ok(hovered.ohlc.includes(`${prefix} ${native.historical[key].toFixed(2)}`))
  await page.screenshot({path:join(output,'hover-1000.png')})
  await page.mouse.move(2,2); await values.getByText(tailEMA,{exact:true}).waitFor(); await values.getByText(tailRSI,{exact:true}).waitFor(); await capture('leave')
  for(let i=2;i>=0;i--) await step(false, at+60*i, /RSI1:/)
  const remove=values.getByRole('button',{name:/^Remove /})
  while(await remove.count()) { await values.locator('.tv-study-row').first().hover(); await remove.first().click() }
  const options={TV_LEVELS:'TrueVision Levels', TV_SMILE:'Smile (0DTE IV)', TV_IVWALL:'IV Walls (±1σ / ±2σ)', TV_ATRAIN:'ATrain IV Walls (zones)', TV_SMILEBOX:'Smile panel (0DTE)'}
  for(const [id,name] of Object.entries(options)) {
    const i=vendor.indexOf(name); assert.notEqual(i,-1,name)
    const expected=id==='TV_LEVELS' ? 'QQQ spot '+market.quote.spot.toFixed(2) : vendor[i+1]
    await addStudy(id); await capture(id+'-selected'); await values.getByText(expected,{exact:false}).waitFor(); await capture(id)
    if (id === 'TV_IVWALL') await page.screenshot({path:join(output,'iv-walls.png')})
    await values.locator('.tv-study-row').hover()
    await remove.click(); await values.waitFor({state:'hidden'})
  }
  assert.deepEqual(evidence.errors,[]); evidence.passed=true
} catch (err) { evidence.failure=String(err); throw err } finally {
  await writeFile(join(output,'native-hover-layout.json'),JSON.stringify(evidence,null,2)+'\n'); await browser.close()
}
