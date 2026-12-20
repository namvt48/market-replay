// Observe each rendering opportunity, not just a worker reply or replay-clock transition.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { openSession, button } from './truevision-motion-actions.mjs'

const [origin,output]=process.argv.slice(2)
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/); assert.ok(output)
const frozen=await readFile(new URL('../reports/truevision-nq/nqtv-minute.json.gz',import.meta.url))
const bars=JSON.parse(gunzipSync(frozen)).bars
const oracle=new Map()
let ema=0
for(let i=0;i<bars.length;i++) {
  const [ts,o,h,l,close]=bars[i]
  if(i===20) ema=bars.slice(0,21).reduce((n,x)=>n+x[4],0)/21
  if(i>20) ema+=(close-ema)*2/22
  if(i<20) continue
  let gain=0,loss=0
  for(let j=i-13;j<=i;j++){const v=bars[j][4]-bars[j-1][4];gain+=Math.max(v,0);loss+=Math.max(-v,0)}
  oracle.set(ts,{ohlc:[o,h,l,close],ema:ema.toFixed(2),rsi:(gain+loss?100*gain/(gain+loss):0).toFixed(4)})
}
const passed=[],errors=[]
const result={inputSHA256:createHash('sha256').update(frozen).digest('hex'), sample:'Every observed rAF for replay clock, DOM OHLC, EMA(21) and RSI(14). Not a GPU presentation timestamp.',passed,errors}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/brave-browser'})
try {
  const p=await browser.newPage({viewport:{width:1500,height:900},timezoneId:'America/New_York'})
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
    window.renderFrames=[]
    function sample(ms){
      if(window.measureSpeed) {
        const time=document.querySelector('#replay-controls time[datetime]')?.dateTime
        const legend=document.querySelector('[aria-label="Active indicators"]')?.textContent||''
        const ohlc=Array.from(document.querySelectorAll('[aria-label="OHLC values"] b'),b=>Number(b.textContent))
        const entry={ts:Date.parse(time)/1000,ms,speed:window.measureSpeed,ohlc,ema:legend.match(/EMA21:\s*([\d.]+)/)?.[1],rsi:legend.match(/RSI1:\s*([\d.]+)/)?.[1]}
        window.renderFrames.push(entry)
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  await openSession(p,origin,'2026-12-02T10:10')
  await button(p,'Indicators').click();const d=p.getByRole('dialog',{name:'Indicator library'})
  for(const id of ['EMA','RSI']) {
    await d.getByRole('searchbox').fill(id);await d.locator(`button[data-study-id="${id}"]`).click()
  }
  await button(p,'Close indicator library').click()
  await p.mouse.move(2,2);await p.getByText(/RSI1:\s*20\.5314/).waitFor()
  for(const speed of [1,10,16]) {
    const slider=p.getByRole('slider',{name:'Replay speed'})
    await slider.press(speed===16?'End':'Home'); if(speed===10) for(let i=1;i<10;i++) await slider.press('ArrowRight')
    assert.equal(await slider.inputValue(),String(speed))
    await p.evaluate(speed=>window.measureSpeed=speed,speed)
    await button(p,'Play replay (Space)').click(); await p.waitForTimeout(speed===1?3200:2150)
    await button(p,'Pause replay (Space)').click()
    const end=await p.locator('#replay-controls time[datetime]').getAttribute('datetime')
    await p.waitForTimeout(1100);assert.equal(await p.locator('#replay-controls time[datetime]').getAttribute('datetime'),end)
    const frames=await p.evaluate(()=>{window.measureSpeed=0;return window.renderFrames.splice(0)})
    const cursors=new Set(frames.map(f=>f.ts));assert.ok(cursors.size>=2,'Playback did not advance')
    const misaligned=frames.filter(f=>{const o=oracle.get(f.ts);return !o||f.ema!==o.ema||f.rsi!==o.rsi||JSON.stringify(f.ohlc)!==JSON.stringify(o.ohlc)})
    passed.push({speed,frames:frames.length,distinctCursors:cursors.size,end,misaligned:misaligned.map(f=>({...f,want:oracle.get(f.ts)}))})
  }
  assert.deepEqual(errors,[]); assert.ok(passed.every(r=>!r.misaligned.length),'At least one visible frame used a stale candle/indicator')
} catch(e){result.failure=String(e);throw e} finally {await writeFile(output,JSON.stringify(result,null,2)+'\n');await browser.close()}
